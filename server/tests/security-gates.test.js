const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const dotenv = require('dotenv');

for (const envPath of [
  path.resolve(__dirname, '../../.env'),
  path.resolve(__dirname, '../.env')
]) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
  }
}

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'trustvault-security-gates-test-secret';

const request = require('supertest');
const pool = require('../db/pool');
const app = require('../app');

async function run() {
  const tag = `tv_gates_${Date.now()}`;
  const ownerEmail = `${tag}_owner@example.com`;
  const viewerEmail = `${tag}_viewer@example.com`;
  const downloaderEmail = `${tag}_downloader@example.com`;
  const outsiderEmail = `${tag}_outsider@example.com`;
  const password = 'StrongPassphrase#2026!LongCheck';

  const ownerAgent = request.agent(app);
  const viewerAgent = request.agent(app);
  const downloaderAgent = request.agent(app);
  const outsiderAgent = request.agent(app);

  let createdDocId = null;
  let gifDocumentId = null;
  const auxiliaryDocumentIds = [];

  try {
    assert.equal((await request(app).get('/api/audit/verify')).status, 401);

    // 1. Signup users & verify session auth (/api/auth/me)
    for (const [agent, email] of [
      [ownerAgent, ownerEmail],
      [viewerAgent, viewerEmail],
      [downloaderAgent, downloaderEmail],
      [outsiderAgent, outsiderEmail]
    ]) {
      const signupRes = await agent
        .post('/api/auth/signup')
        .send({ email, password });
      assert.equal(signupRes.status, 201, `Signup failed for ${email}: ${JSON.stringify(signupRes.body)}`);

      const meRes = await agent.get('/api/auth/me');
      assert.equal(meRes.status, 200);
      assert.equal(meRes.body.user.email, email);
    }

    // 2. Owner uploads a document (private by default)
    const uploadRes = await ownerAgent
      .post('/api/documents')
      .field('title', `Vault Spec ${tag}`)
      .attach('file', Buffer.from('Confidential TrustVault payload v1'), {
        filename: 'vault-spec.txt',
        contentType: 'text/plain'
      });
    assert.equal(uploadRes.status, 201, `Upload failed: ${JSON.stringify(uploadRes.body)}`);
    createdDocId = uploadRes.body.document.id;
    assert.equal(Object.prototype.hasOwnProperty.call(uploadRes.body.document, 'storage_path'), false);
    assert.match(uploadRes.body.document.contentSha256, /^[a-f0-9]{64}$/);

    for (const [filename, contentType, bytes] of [
      ['valid.pdf', 'application/octet-stream', Buffer.from('%PDF-1.7\nTrustVault test fixture')],
      ['valid.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00])],
      ['valid.gif', 'image/gif', Buffer.from('R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=', 'base64')]
    ]) {
      const formatUpload = await ownerAgent.post('/api/documents')
        .field('title', `Format check ${filename}`)
        .attach('file', bytes, { filename, contentType });
      assert.equal(formatUpload.status, 201, `${filename} upload failed: ${JSON.stringify(formatUpload.body)}`);
      auxiliaryDocumentIds.push(formatUpload.body.document.id);
      if (filename === 'valid.gif') gifDocumentId = formatUpload.body.document.id;
    }

    const gifPreview = await ownerAgent.get(`/api/documents/${gifDocumentId}/view`);
    assert.equal(gifPreview.status, 200);
    assert.match(gifPreview.headers['content-type'], /^image\/gif/);
    assert.ok(Buffer.isBuffer(gifPreview.body));
    assert.equal(gifPreview.body.toString('ascii', 0, 6), 'GIF89a');

    const invalidPdf = await ownerAgent.post('/api/documents')
      .field('title', 'Rejected invalid PDF')
      .attach('file', Buffer.from('not a PDF'), {
        filename: 'invalid.pdf',
        contentType: 'application/octet-stream'
      });
    assert.equal(invalidPdf.status, 400);

    // Malformed UUID & non-existent UUID checks
    const badIdRes = await ownerAgent.get('/api/documents/not-a-valid-uuid/view');
    assert.ok([400, 404].includes(badIdRes.status), `Unexpected status for malformed UUID: ${badIdRes.status}`);

    const missingIdRes = await ownerAgent.get('/api/documents/00000000-0000-4000-8000-000000000000/view');
    assert.equal(missingIdRes.status, 404);

    // G1: Unshared users & outsider cannot view or download
    assert.equal((await outsiderAgent.get(`/api/documents/${createdDocId}/view`)).status, 403);
    assert.equal((await outsiderAgent.get(`/api/documents/${createdDocId}/download`)).status, 403);
    assert.equal((await viewerAgent.get(`/api/documents/${createdDocId}/view`)).status, 403);

    // G4: Non-owner cannot share, revoke, or delete
    assert.equal(
      (await viewerAgent.post(`/api/documents/${createdDocId}/share`).send({ email: outsiderEmail, permission: 'view' })).status,
      403
    );
    assert.equal(
      (await viewerAgent.post(`/api/documents/${createdDocId}/revoke`).send({ targetUserId: outsiderEmail })).status,
      403
    );
    assert.equal(
      (await ownerAgent.post(`/api/documents/${createdDocId}/revoke`).send({ targetUserId: 'not-a-uuid' })).status,
      400
    );
    assert.equal(
      (await ownerAgent.post(`/api/documents/${createdDocId}/share`)
        .send({ email: outsiderEmail, permission: 'view', expiresAt: new Date(Date.now() - 1000).toISOString() })).status,
      400
    );
    assert.equal((await viewerAgent.delete(`/api/documents/${createdDocId}`)).status, 403);

    // Share with viewer ('view') and downloader ('download')
    const shareViewRes = await ownerAgent
      .post(`/api/documents/${createdDocId}/share`)
      .send({ email: viewerEmail, permission: 'view' });
    assert.equal(shareViewRes.status, 201);
    const viewerUserId = shareViewRes.body.share.grantee_user_id;

    const shareDlRes = await ownerAgent
      .post(`/api/documents/${createdDocId}/share`)
      .send({
        email: downloaderEmail,
        permission: 'download',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString()
      });
    assert.equal(shareDlRes.status, 201);
    const downloaderUserId = shareDlRes.body.share.grantee_user_id;
    assert.ok(shareDlRes.body.share.expires_at);

    // My Documents check (owned vs sharedWithMe)
    const ownerMine = await ownerAgent.get('/api/documents/mine');
    assert.equal(ownerMine.status, 200);
    assert.ok(ownerMine.body.owned.some((d) => d.id === createdDocId));

    const viewerMine = await viewerAgent.get('/api/documents/mine');
    assert.equal(viewerMine.status, 200);
    assert.ok(viewerMine.body.sharedWithMe.some((d) => d.id === createdDocId && d.permission === 'view'));
    assert.equal(
      viewerMine.body.sharedWithMe.find((d) => d.id === createdDocId).content_sha256,
      uploadRes.body.document.contentSha256
    );

    // G3: Viewer can view (200) but CANNOT download (403); downloader can download (200)
    assert.equal((await viewerAgent.get(`/api/documents/${createdDocId}/view`)).status, 200);
    assert.equal((await viewerAgent.get(`/api/documents/${createdDocId}/download`)).status, 403);
    assert.equal((await downloaderAgent.get(`/api/documents/${createdDocId}/download`)).status, 200);

    // G2: Immediate revocation stops viewer access immediately
    const revokeRes = await ownerAgent
      .post(`/api/documents/${createdDocId}/revoke`)
      .send({ targetUserId: viewerUserId });
    assert.equal(revokeRes.status, 200);
    assert.equal(revokeRes.body.revokedCount, 1);
    assert.equal((await viewerAgent.get(`/api/documents/${createdDocId}/view`)).status, 403);

    // Expired grants disappear from listings and are denied on both resource paths.
    const outsiderShare = await ownerAgent.post(`/api/documents/${createdDocId}/share`)
      .send({
        email: outsiderEmail,
        permission: 'view',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString()
      });
    assert.equal(outsiderShare.status, 201);
    const outsiderUserId = outsiderShare.body.share.grantee_user_id;
    assert.ok((await outsiderAgent.get('/api/documents/mine')).body.sharedWithMe.some((d) => d.id === createdDocId));
    await pool.query(
      `UPDATE document_shares SET expires_at = NOW() - INTERVAL '1 second'
        WHERE document_id = $1 AND grantee_user_id = $2 AND revoked_at IS NULL`,
      [createdDocId, outsiderUserId]
    );
    assert.ok(!(await outsiderAgent.get('/api/documents/mine')).body.sharedWithMe.some((d) => d.id === createdDocId));
    assert.equal((await outsiderAgent.get(`/api/documents/${createdDocId}/view`)).status, 403);
    assert.equal((await outsiderAgent.get(`/api/documents/${createdDocId}/download`)).status, 403);

    await pool.query(
      `UPDATE document_shares SET expires_at = NOW() - INTERVAL '1 second'
        WHERE document_id = $1 AND grantee_user_id = $2 AND revoked_at IS NULL`,
      [createdDocId, downloaderUserId]
    );
    assert.equal((await downloaderAgent.get(`/api/documents/${createdDocId}/view`)).status, 403);
    assert.equal((await downloaderAgent.get(`/api/documents/${createdDocId}/download`)).status, 403);

    // G2 + Soft Delete: Deleting document revokes remaining active access immediately
    const deleteRes = await ownerAgent.delete(`/api/documents/${createdDocId}`);
    assert.equal(deleteRes.status, 200);
    assert.equal((await downloaderAgent.get(`/api/documents/${createdDocId}/view`)).status, 404);
    assert.equal((await downloaderAgent.get(`/api/documents/${createdDocId}/download`)).status, 404);

    // G5: Audit log entries exist for this document and are append-only at DB level
    const auditRes = await ownerAgent.get('/api/audit');
    assert.equal(auditRes.status, 200);
    assert.ok(Array.isArray(auditRes.body.auditLogs));
    const docActions = auditRes.body.auditLogs
      .filter((entry) => entry.document_id === createdDocId)
      .map((entry) => entry.action);

    for (const expectedAction of ['UPLOAD', 'SHARE', 'VIEW', 'DOWNLOAD', 'REVOKE', 'DELETE', 'ACCESS_DENIED']) {
      assert.ok(docActions.includes(expectedAction), `Missing audit action ${expectedAction} in [${docActions.join(', ')}]`);
    }
    const integrityRes = await ownerAgent.get('/api/audit/verify');
    assert.equal(integrityRes.status, 200);
    assert.equal(integrityRes.body.verified, true);
    assert.ok(integrityRes.body.entryCount > 0);

    let unchainedInsertBlocked = false;
    try {
      await pool.query(`INSERT INTO audit_logs (action, metadata) VALUES ('UPLOAD', '{}'::jsonb)`);
    } catch {
      unchainedInsertBlocked = true;
    }
    assert.equal(unchainedInsertBlocked, true, 'Audit entries without a matching hash must be rejected');

    let updateBlocked = false;
    try {
      await pool.query(`UPDATE audit_logs SET action = 'TAMPERED' WHERE document_id = $1`, [createdDocId]);
    } catch {
      updateBlocked = true;
    }
    assert.equal(updateBlocked, true, 'PostgreSQL trigger must block UPDATE on audit_logs');

    let deleteBlocked = false;
    try {
      await pool.query(`DELETE FROM audit_logs WHERE document_id = $1`, [createdDocId]);
    } catch {
      deleteBlocked = true;
    }
    assert.equal(deleteBlocked, true, 'PostgreSQL trigger must block DELETE on audit_logs');

    let integrityUpdateBlocked = false;
    try {
      await pool.query(`UPDATE audit_log_integrity SET entry_hash = 'tampered' WHERE audit_log_id = (SELECT MIN(id) FROM audit_logs)`);
    } catch {
      integrityUpdateBlocked = true;
    }
    assert.equal(integrityUpdateBlocked, true, 'PostgreSQL trigger must block UPDATE on audit_log_integrity');

    for (const table of ['audit_logs', 'audit_log_integrity']) {
      const truncateClient = await pool.connect();
      let truncateBlocked = false;
      try {
        await truncateClient.query('BEGIN');
        try {
          await truncateClient.query(`TRUNCATE TABLE ${table}`);
        } catch {
          truncateBlocked = true;
        }
      } finally {
        await truncateClient.query('ROLLBACK').catch(() => {});
        truncateClient.release();
      }
      assert.equal(truncateBlocked, true, `PostgreSQL trigger must block TRUNCATE on ${table}`);
    }

    console.log('ALL G1-G5 LIVE SECURITY GATE CHECKS PASSED. Recorded doc actions:', [...new Set(docActions)].join(', '));
  } finally {
    for (const documentId of [createdDocId, ...auxiliaryDocumentIds].filter(Boolean)) {
      const docRow = await pool.query('SELECT storage_path FROM documents WHERE id = $1', [documentId]);
      const storageName = docRow.rows[0]?.storage_path;
      if (storageName) {
        const filePath = path.resolve(__dirname, '../uploads', path.basename(storageName));
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      }
      await pool.query('DELETE FROM audit_logs WHERE document_id = $1', [documentId]).catch(() => {});
      await pool.query('DELETE FROM document_shares WHERE document_id = $1', [documentId]).catch(() => {});
      await pool.query('DELETE FROM documents WHERE id = $1', [documentId]).catch(() => {});
    }
    await pool.query(
      `DELETE FROM audit_logs WHERE actor_user_id IN (SELECT id FROM users WHERE email = ANY($1::text[]))`,
      [[ownerEmail, viewerEmail, downloaderEmail, outsiderEmail]]
    ).catch(() => {});
    await pool.query(
      'DELETE FROM users WHERE email = ANY($1::text[])',
      [[ownerEmail, viewerEmail, downloaderEmail, outsiderEmail]]
    ).catch(() => {});
    await pool.end();
  }
}

run().catch((err) => {
  console.error('SECURITY GATES TEST FAILED:', err);
  process.exit(1);
});
