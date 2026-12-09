const pool = require('../db/pool');

async function logAudit({
  actorUserId = null,
  action,
  documentId = null,
  targetUserId = null,
  metadata = {},
  ipAddress = null,
  userAgent = null
}, client = pool) {
  const enrichedMetadata = {
    ...metadata,
    ip: ipAddress,
    userAgent,
    recordedAtIso: new Date().toISOString()
  };

  try {
    const result = await client.query(
      `INSERT INTO audit_logs
        (actor_user_id, action, document_id, target_user_id, metadata)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       RETURNING id, created_at`,
      [
        actorUserId,
        action,
        documentId,
        targetUserId,
        JSON.stringify(enrichedMetadata)
      ]
    );

    return result.rows[0];
  } catch (cause) {
    const error = new Error('Failed to write audit log');
    error.name = 'AuditLogError';
    error.code = 'AUDIT_LOG_FAILED';
    error.cause = cause;
    throw error;
  }
}

module.exports = { logAudit };
