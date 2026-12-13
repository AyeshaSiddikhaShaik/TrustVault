const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const express = require('express');
const multer = require('multer');
const pool = require('../db/pool');
const { requireAuth } = require('../middleware/requireAuth');
const { authorizeDocumentAccess } = require('../services/accessControl');
const { logAudit } = require('../services/auditLogger');

const router = express.Router();
const uploadsDir = path.resolve(__dirname, '../uploads');
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/x-pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'text/plain',
  'application/json',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
]);
const MIME_FALLBACKS_BY_EXTENSION = new Map([
  ['.pdf', new Set(['application/octet-stream'])],
  ['.xlsx', new Set(['application/zip', 'application/x-zip-compressed', 'application/vnd.ms-excel', 'application/octet-stream'])],
  ['.png', new Set(['application/octet-stream'])],
  ['.jpg', new Set(['application/octet-stream'])],
  ['.jpeg', new Set(['application/octet-stream'])],
  ['.webp', new Set(['application/octet-stream'])],
  ['.gif', new Set(['application/octet-stream'])]
]);
const MIME_TO_SIGNATURE_FORMAT = new Map([
  ['application/pdf', 'pdf'],
  ['application/x-pdf', 'pdf'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx'],
  ['image/png', 'png'],
  ['image/jpeg', 'jpeg'],
  ['image/jpg', 'jpeg'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif']
]);
const EXTENSION_TO_SIGNATURE_FORMAT = new Map([
  ['.pdf', 'pdf'],
  ['.xlsx', 'xlsx'],
  ['.png', 'png'],
  ['.jpg', 'jpeg'],
  ['.jpeg', 'jpeg'],
  ['.webp', 'webp'],
  ['.gif', 'gif']
]);
const EMAIL_PATTERN = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

fs.mkdirSync(uploadsDir, { recursive: true });

const storage = multer.diskStorage({
  destination: uploadsDir,
  filename: (req, file, callback) => callback(null, crypto.randomUUID())
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE, files: 1 },
  fileFilter: (req, file, callback) => {
    const mimeType = (file.mimetype || '').toLowerCase();
    const extension = path.extname(file.originalname || '').toLowerCase();
    const extensionFallbacks = MIME_FALLBACKS_BY_EXTENSION.get(extension);
    if (!ALLOWED_MIME_TYPES.has(mimeType) && !extensionFallbacks?.has(mimeType)) {
      const error = new Error('Unsupported file type');
      error.name = 'UnsupportedFileTypeError';
      error.code = 'UNSUPPORTED_FILE_TYPE';
      callback(error);
      return;
    }

    callback(null, true);
  }
});

function asyncHandler(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function resolveSafeStoragePath(storagePath) {
  if (
    typeof storagePath !== 'string' ||
    storagePath.length === 0 ||
    storagePath.includes('..') ||
    /[\\/]/.test(storagePath)
  ) {
    throw new Error('Invalid document storage path');
  }

  const resolved = path.resolve(uploadsDir, path.basename(storagePath));
  if (!resolved.startsWith(uploadsDir + path.sep)) {
    throw new Error('Invalid document storage path');
  }

  return resolved;
}

async function isRegularFile(filePath) {
  try {
    const fileStat = await fs.promises.lstat(filePath);
    return fileStat.isFile() && !fileStat.isSymbolicLink();
  } catch (error) {
    if (error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

async function hasValidUploadSignature(file) {
  const extension = path.extname(file.originalname || '').toLowerCase();
  const format = EXTENSION_TO_SIGNATURE_FORMAT.get(extension)
    || MIME_TO_SIGNATURE_FORMAT.get((file.mimetype || '').toLowerCase());
  if (!format) return true;

  const handle = await fs.promises.open(file.path, 'r');
  try {
    const prefix = Buffer.alloc(format === 'pdf' ? 1024 : 12);
    const { bytesRead } = await handle.read(prefix, 0, prefix.length, 0);
    const bytes = prefix.subarray(0, bytesRead);
    if (format === 'pdf') return bytes.includes(Buffer.from('%PDF-'));
    if (format === 'xlsx') return bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    if (format === 'png') return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    if (format === 'jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    if (format === 'webp') return bytes.toString('ascii', 0, 4) === 'RIFF'
      && bytes.toString('ascii', 8, 12) === 'WEBP';
    if (format === 'gif') return ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6));
    return true;
  } finally {
    await handle.close();
  }
}

async function hashFile(filePath) {
  const hash = crypto.createHash('sha256');
  const stream = fs.createReadStream(filePath);

  try {
    for await (const chunk of stream) {
      hash.update(chunk);
    }
    return hash.digest('hex');
  } catch (error) {
    stream.destroy();
    throw error;
  }
}

async function removeUploadedFile(filename) {
  try {
    await fs.promises.unlink(resolveSafeStoragePath(filename));
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('Failed to remove an uncommitted upload:', error);
    }
  }
}

async function withTransaction(work) {
  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query('BEGIN');
    transactionStarted = true;
    const result = await work(client);
    await client.query('COMMIT');
    transactionStarted = false;
    return result;
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Document transaction rollback failed:', rollbackError);
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

function requestAuditDetails(req) {
  return {
    ipAddress: req.ip || null,
    userAgent: req.get('user-agent') || null
  };
}

async function logAccessDenied(req, documentId, requiredAction, reason) {
  await logAudit({
    actorUserId: req.user.id,
    action: 'ACCESS_DENIED',
    documentId: UUID_PATTERN.test(documentId) ? documentId : null,
    metadata: { reason, requiredAction },
    ...requestAuditDetails(req)
  });
}

async function authorize(req, res, requiredAction) {
  const access = await authorizeDocumentAccess({
    userId: req.user.id,
    userRole: req.user.role,
    documentId: req.params.id,
    requiredAction
  });

  if (!access.allowed) {
    await logAccessDenied(req, req.params.id, requiredAction, access.reason);
    res.status(access.status).json({ error: access.reason });
    return null;
  }

  return access.document;
}

async function findShareTarget(email) {
  const result = await pool.query(
    'SELECT id, email FROM users WHERE email = $1',
    [email]
  );
  return result.rows[0] || null;
}

async function lockActiveDocument(client, documentId) {
  const result = await client.query(
    `SELECT id
       FROM documents
      WHERE id = $1 AND deleted_at IS NULL
      FOR UPDATE`,
    [documentId]
  );
  return result.rows.length > 0;
}

router.post('/', requireAuth, upload.single('file'), asyncHandler(async (req, res) => {
  const file = req.file;
  if (!file) {
    return res.status(400).json({ error: 'A file is required' });
  }

  let committed = false;
  try {
    const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
    const titleLength = Array.from(title).length;
    if (titleLength === 0 || titleLength > 200) {
      await removeUploadedFile(file.filename);
      return res.status(400).json({ error: 'Title must be between 1 and 200 characters' });
    }

    const storagePath = resolveSafeStoragePath(file.filename);
    if (!(await isRegularFile(storagePath))) {
      throw new Error('Uploaded file was not found on disk');
    }

    const fileStat = await fs.promises.stat(storagePath);
    if (!(await hasValidUploadSignature(file))) {
      await removeUploadedFile(file.filename);
      return res.status(400).json({ error: 'File contents do not match the supported file format.' });
    }
    const contentSha256 = await hashFile(storagePath);
    const document = await withTransaction(async (client) => {
      const result = await client.query(
        `INSERT INTO documents
          (id, owner_id, title, original_filename, storage_path, mime_type, size_bytes)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, owner_id, title, original_filename, mime_type, size_bytes,
                   deleted_at, created_at`,
        [
          crypto.randomUUID(),
          req.user.id,
          title,
          file.originalname,
          file.filename,
          file.mimetype,
          fileStat.size
        ]
      );
      const insertedDocument = result.rows[0];

      await logAudit({
        actorUserId: req.user.id,
        action: 'UPLOAD',
        documentId: insertedDocument.id,
        metadata: {
          contentSha256,
          mimeType: file.mimetype,
          sizeBytes: fileStat.size,
          originalFilename: file.originalname
        },
        ...requestAuditDetails(req)
      }, client);

      return insertedDocument;
    });

    committed = true;
    return res.status(201).json({
      document: {
        ...document,
        contentSha256
      }
    });
  } catch (error) {
    if (!committed) {
      await removeUploadedFile(file.filename);
    }
    throw error;
  }
}));

router.get('/mine', requireAuth, asyncHandler(async (req, res) => {
  const ownedResult = await pool.query(
    `SELECT d.id, d.owner_id, d.title, d.original_filename, d.mime_type,
            d.size_bytes, d.created_at,
            (SELECT a.metadata->>'contentSha256'
               FROM audit_logs a
              WHERE a.document_id = d.id AND a.action = 'UPLOAD'
              ORDER BY a.id ASC
              LIMIT 1) AS content_sha256,
            COALESCE(
              json_agg(
                json_build_object(
                  'id', s.id,
                  'granteeUserId', s.grantee_user_id,
                  'granteeEmail', grantee.email,
                  'permission', s.permission,
                  'createdAt', s.created_at,
                  'expiresAt', s.expires_at
                )
                ORDER BY s.created_at DESC
              ) FILTER (WHERE s.id IS NOT NULL),
              '[]'::json
            ) AS "activeShares"
       FROM documents d
       LEFT JOIN document_shares s
         ON s.document_id = d.id
        AND s.revoked_at IS NULL
        AND (s.expires_at IS NULL OR s.expires_at > NOW())
       LEFT JOIN users grantee ON grantee.id = s.grantee_user_id
      WHERE d.owner_id = $1 AND d.deleted_at IS NULL
      GROUP BY d.id
      ORDER BY d.created_at DESC`,
    [req.user.id]
  );

  const sharedResult = await pool.query(
    `SELECT d.id, d.owner_id, d.title, d.original_filename, d.mime_type,
            d.size_bytes, d.created_at, s.id AS share_id, s.permission,
            s.expires_at, s.created_at AS shared_at, owner.email AS owner_email,
            (SELECT a.metadata->>'contentSha256'
               FROM audit_logs a
              WHERE a.document_id = d.id AND a.action = 'UPLOAD'
              ORDER BY a.id ASC
              LIMIT 1) AS content_sha256
       FROM document_shares s
       JOIN documents d ON d.id = s.document_id
       JOIN users owner ON owner.id = d.owner_id
      WHERE s.grantee_user_id = $1
        AND s.revoked_at IS NULL
        AND (s.expires_at IS NULL OR s.expires_at > NOW())
        AND d.deleted_at IS NULL
      ORDER BY s.created_at DESC`,
    [req.user.id]
  );

  return res.status(200).json({
    owned: ownedResult.rows,
    sharedWithMe: sharedResult.rows
  });
}));

router.get('/:id/view', requireAuth, asyncHandler(async (req, res, next) => {
  const document = await authorize(req, res, 'view');
  if (!document) {
    return;
  }

  const safePath = resolveSafeStoragePath(document.storage_path);
  if (!(await isRegularFile(safePath))) {
    return res.status(404).json({ error: 'Document file not found' });
  }

  await logAudit({
    actorUserId: req.user.id,
    action: 'VIEW',
    documentId: document.id,
    ...requestAuditDetails(req)
  });

  res.setHeader('Content-Type', document.mime_type);
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");

  const stream = fs.createReadStream(safePath);
  stream.on('error', (error) => {
    if (res.headersSent) {
      res.destroy(error);
      return;
    }
    next(error);
  });
  stream.pipe(res);
}));

router.get('/:id/download', requireAuth, asyncHandler(async (req, res) => {
  const document = await authorize(req, res, 'download');
  if (!document) {
    return;
  }

  const safePath = resolveSafeStoragePath(document.storage_path);
  if (!(await isRegularFile(safePath))) {
    return res.status(404).json({ error: 'Document file not found' });
  }

  await logAudit({
    actorUserId: req.user.id,
    action: 'DOWNLOAD',
    documentId: document.id,
    ...requestAuditDetails(req)
  });

  res.setHeader('Content-Type', document.mime_type);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  return res.download(safePath, document.original_filename);
}));

router.post('/:id/share', requireAuth, asyncHandler(async (req, res) => {
  const document = await authorize(req, res, 'manage');
  if (!document) {
    return;
  }

  const rawEmail = req.body && req.body.email;
  const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  const localPart = email.slice(0, email.lastIndexOf('@'));
  const permission = req.body && req.body.permission;
  const rawExpiresAt = req.body && req.body.expiresAt;
  let expiresAt = null;
  if (rawExpiresAt !== undefined && rawExpiresAt !== null && rawExpiresAt !== '') {
    const parsedExpiresAt = typeof rawExpiresAt === 'string' ? new Date(rawExpiresAt) : null;
    if (!parsedExpiresAt || Number.isNaN(parsedExpiresAt.getTime()) || parsedExpiresAt.getTime() <= Date.now()) {
      return res.status(400).json({ error: 'Expiration must be a valid future date and time' });
    }
    expiresAt = parsedExpiresAt.toISOString();
  }
  if (
    email.length > 254 ||
    localPart.length === 0 ||
    localPart.length > 64 ||
    localPart.startsWith('.') ||
    localPart.endsWith('.') ||
    email.includes('..') ||
    !EMAIL_PATTERN.test(email) ||
    !['view', 'download'].includes(permission)
  ) {
    return res.status(400).json({ error: 'A valid email and permission are required' });
  }

  const target = await findShareTarget(email);
  if (!target) {
    return res.status(404).json({ error: 'User not found' });
  }
  if (target.id === req.user.id) {
    return res.status(400).json({ error: 'You cannot share a document with yourself' });
  }

  const share = await withTransaction(async (client) => {
    if (!(await lockActiveDocument(client, document.id))) {
      return null;
    }

    await client.query(
      `UPDATE document_shares
          SET revoked_at = NOW()
        WHERE document_id = $1
          AND grantee_user_id = $2
          AND revoked_at IS NULL`,
      [document.id, target.id]
    );

    const result = await client.query(
      `INSERT INTO document_shares
        (id, document_id, grantee_user_id, permission, granted_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, document_id, grantee_user_id, permission, granted_by, expires_at, created_at`,
      [crypto.randomUUID(), document.id, target.id, permission, req.user.id, expiresAt]
    );

    await logAudit({
      actorUserId: req.user.id,
      action: 'SHARE',
      documentId: document.id,
      targetUserId: target.id,
      metadata: { permission, expiresAt: result.rows[0].expires_at },
      ...requestAuditDetails(req)
    }, client);

    return result.rows[0];
  });

  if (!share) {
    return res.status(404).json({ error: 'Document not found' });
  }

  return res.status(201).json({ share });
}));

router.post('/:id/revoke', requireAuth, asyncHandler(async (req, res) => {
  const document = await authorize(req, res, 'manage');
  if (!document) {
    return;
  }

  const targetUserId = req.body && req.body.targetUserId;
  if (typeof targetUserId !== 'string' || !UUID_PATTERN.test(targetUserId)) {
    return res.status(400).json({ error: 'A valid targetUserId is required' });
  }

  const result = await withTransaction(async (client) => {
    if (!(await lockActiveDocument(client, document.id))) {
      return null;
    }

    const revoked = await client.query(
      `UPDATE document_shares
          SET revoked_at = NOW()
        WHERE document_id = $1
          AND grantee_user_id = $2
          AND revoked_at IS NULL
        RETURNING id`,
      [document.id, targetUserId]
    );

    await logAudit({
      actorUserId: req.user.id,
      action: 'REVOKE',
      documentId: document.id,
      targetUserId,
      metadata: { revokedCount: revoked.rowCount },
      ...requestAuditDetails(req)
    }, client);

    return revoked.rowCount;
  });

  if (result === null) {
    return res.status(404).json({ error: 'Document not found' });
  }

  return res.status(200).json({ revokedCount: result });
}));

router.delete('/:id', requireAuth, asyncHandler(async (req, res) => {
  const document = await authorize(req, res, 'manage');
  if (!document) {
    return;
  }

  const deleted = await withTransaction(async (client) => {
    const result = await client.query(
      `UPDATE documents
          SET deleted_at = NOW()
        WHERE id = $1 AND deleted_at IS NULL
        RETURNING id`,
      [document.id]
    );
    if (result.rowCount === 0) {
      return false;
    }

    await client.query(
      `UPDATE document_shares
          SET revoked_at = NOW()
        WHERE document_id = $1 AND revoked_at IS NULL`,
      [document.id]
    );

    await logAudit({
      actorUserId: req.user.id,
      action: 'DELETE',
      documentId: document.id,
      ...requestAuditDetails(req)
    }, client);

    return true;
  });

  if (!deleted) {
    return res.status(404).json({ error: 'Document not found' });
  }

  return res.status(200).json({ message: 'Document deleted' });
}));

module.exports = router;
