const pool = require('../db/pool');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_FOUND = { allowed: false, status: 404, reason: 'Document not found' };

async function authorizeDocumentAccess({
  userId,
  userRole,
  documentId,
  requiredAction
}) {
  if (typeof documentId !== 'string' || !UUID_PATTERN.test(documentId)) {
    return { ...NOT_FOUND };
  }

  if (!['view', 'download', 'manage'].includes(requiredAction)) {
    throw new TypeError('requiredAction must be view, download, or manage');
  }

  const documentResult = await pool.query(
    `SELECT id, owner_id, title, original_filename, storage_path, mime_type,
            size_bytes, deleted_at, created_at
       FROM documents
      WHERE id = $1 AND deleted_at IS NULL`,
    [documentId]
  );
  const document = documentResult.rows[0];

  if (!document) {
    return { ...NOT_FOUND };
  }

  if (document.owner_id === userId || userRole === 'admin') {
    return { allowed: true, document, accessType: 'owner_or_admin' };
  }

  if (requiredAction === 'manage') {
    return {
      allowed: false,
      status: 403,
      reason: 'Only the document owner can manage permissions or delete this file'
    };
  }

  const shareResult = await pool.query(
    `SELECT permission
       FROM document_shares
      WHERE document_id = $1
        AND grantee_user_id = $2
        AND revoked_at IS NULL
        AND (expires_at IS NULL OR expires_at > NOW())
      ORDER BY created_at DESC
      LIMIT 1`,
    [documentId, userId]
  );
  const share = shareResult.rows[0];

  if (!share) {
    return {
      allowed: false,
      status: 403,
      reason: 'Access denied: no active share found'
    };
  }

  if (requiredAction === 'download' && share.permission !== 'download') {
    return {
      allowed: false,
      status: 403,
      reason: 'Access denied: permission is view-only'
    };
  }

  return { allowed: true, document, accessType: share.permission };
}

module.exports = { authorizeDocumentAccess };
