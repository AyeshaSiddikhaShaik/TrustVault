const crypto = require('node:crypto');
const pool = require('../db/pool');

const ZERO_HASH = '0'.repeat(64);
const AUDIT_CHAIN_LOCK_KEY = 731904028;

function hashAuditEntry(row, previousHash) {
  const canonicalEntry = JSON.stringify({
    id: String(row.id),
    actor_user_id: row.actor_user_id,
    action: row.action,
    document_id: row.document_id,
    target_user_id: row.target_user_id,
    metadata: row.metadata,
    created_at: new Date(row.created_at).toISOString()
  });

  return crypto.createHash('sha256')
    .update(previousHash, 'utf8')
    .update('\n', 'utf8')
    .update(canonicalEntry, 'utf8')
    .digest('hex');
}

async function backfillUnchainedTail(client) {
  const stateResult = await client.query(
    `SELECT
       (SELECT id FROM audit_logs ORDER BY id DESC LIMIT 1) AS audit_head_id,
       (SELECT audit_log_id FROM audit_log_integrity ORDER BY audit_log_id DESC LIMIT 1) AS integrity_head_id,
       (SELECT entry_hash FROM audit_log_integrity ORDER BY audit_log_id DESC LIMIT 1) AS integrity_head_hash`
  );
  const state = stateResult.rows[0];
  if (state.audit_head_id === state.integrity_head_id) {
    return state.integrity_head_hash || ZERO_HASH;
  }

  const lastId = state.integrity_head_id === null ? null : BigInt(state.integrity_head_id);
  if (lastId !== null && (state.audit_head_id === null || BigInt(state.audit_head_id) < lastId)) {
    throw new Error('Audit integrity ledger contains an entry beyond the audit log');
  }
  let previousHash = state.integrity_head_hash || ZERO_HASH;
  const missingResult = await client.query(
    `SELECT a.id, a.actor_user_id, a.action, a.document_id, a.target_user_id, a.metadata, a.created_at
       FROM audit_logs a
       LEFT JOIN audit_log_integrity i ON i.audit_log_id = a.id
      WHERE i.audit_log_id IS NULL
        AND ($1::bigint IS NULL OR a.id > $1)
      ORDER BY a.id ASC`,
    [state.integrity_head_id]
  );

  for (const row of missingResult.rows) {
    if (lastId !== null && BigInt(row.id) <= lastId) {
      throw new Error('Audit chain has a missing entry before its current head');
    }
    const entryHash = hashAuditEntry(row, previousHash);
    await client.query(
      `INSERT INTO audit_log_integrity (audit_log_id, previous_hash, entry_hash)
       VALUES ($1, $2, $3)`,
      [row.id, previousHash, entryHash]
    );
    previousHash = entryHash;
  }

  return previousHash;
}

async function appendAuditEntry({
  actorUserId = null,
  action,
  documentId = null,
  targetUserId = null,
  metadata = {},
  ipAddress = null,
  userAgent = null
}, client) {
  await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [AUDIT_CHAIN_LOCK_KEY]);
  const previousHash = await backfillUnchainedTail(client);

  const enrichedMetadata = {
    ...metadata,
    ip: ipAddress,
    userAgent,
    recordedAtIso: new Date().toISOString()
  };
  const result = await client.query(
    `INSERT INTO audit_logs
      (actor_user_id, action, document_id, target_user_id, metadata)
     VALUES ($1, $2, $3, $4, $5::jsonb)
     RETURNING id, actor_user_id, action, document_id, target_user_id, metadata, created_at`,
    [
      actorUserId,
      action,
      documentId,
      targetUserId,
      JSON.stringify(enrichedMetadata)
    ]
  );
  const entry = result.rows[0];
  const entryHash = hashAuditEntry(entry, previousHash);

  await client.query(
    `INSERT INTO audit_log_integrity (audit_log_id, previous_hash, entry_hash)
     VALUES ($1, $2, $3)`,
    [entry.id, previousHash, entryHash]
  );

  return { id: entry.id, created_at: entry.created_at };
}

async function logAudit(input, client = pool) {
  try {
    if (client !== pool) {
      return await appendAuditEntry(input, client);
    }

    const transactionClient = await pool.connect();
    try {
      await transactionClient.query('BEGIN');
      const result = await appendAuditEntry(input, transactionClient);
      await transactionClient.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await transactionClient.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Audit transaction rollback failed:', rollbackError);
      }
      throw error;
    } finally {
      transactionClient.release();
    }
  } catch (cause) {
    const error = new Error('Failed to write audit log');
    error.name = 'AuditLogError';
    error.code = 'AUDIT_LOG_FAILED';
    error.cause = cause;
    throw error;
  }
}

async function verifyAuditChainRows(client) {
  const result = await client.query(
    `SELECT a.id, a.actor_user_id, a.action, a.document_id, a.target_user_id,
            a.metadata, a.created_at, i.audit_log_id AS integrity_id,
            i.previous_hash, i.entry_hash
       FROM audit_logs a
       LEFT JOIN audit_log_integrity i ON i.audit_log_id = a.id
      ORDER BY a.id ASC`
  );

  let previousHash = ZERO_HASH;
  let verified = true;
  let headId = null;
  for (const row of result.rows) {
    headId = String(row.id);
    const expectedHash = hashAuditEntry(row, previousHash);
    if (
      row.integrity_id === null ||
      row.previous_hash !== previousHash ||
      row.entry_hash !== expectedHash
    ) {
      verified = false;
      break;
    }
    previousHash = row.entry_hash;
  }

  const counts = await client.query(
    `SELECT
       (SELECT COUNT(*) FROM audit_logs) AS audit_count,
       (SELECT COUNT(*) FROM audit_log_integrity) AS integrity_count`
  );
  const countsMatch = counts.rows[0].audit_count === counts.rows[0].integrity_count;

  return {
    verified: verified && countsMatch,
    entryCount: Number(counts.rows[0].audit_count),
    headId,
    status: verified && countsMatch ? 'verified' : 'mismatch'
  };
}

async function verifyAuditChain(client = pool) {
  if (client !== pool) {
    return verifyAuditChainRows(client);
  }

  const readClient = await pool.connect();
  try {
    await readClient.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const result = await verifyAuditChainRows(readClient);
    await readClient.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await readClient.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Audit verification rollback failed:', rollbackError);
    }
    throw error;
  } finally {
    readClient.release();
  }
}

async function backfillAuditChain(client) {
  await backfillUnchainedTail(client);
  const verification = await verifyAuditChain(client);
  if (!verification.verified) {
    throw new Error('Audit chain migration could not verify the integrity ledger');
  }
}

module.exports = {
  backfillAuditChain,
  hashAuditEntry,
  logAudit,
  verifyAuditChain,
  AUDIT_CHAIN_LOCK_KEY,
  ZERO_HASH
};
