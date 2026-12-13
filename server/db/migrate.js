const fs = require('node:fs/promises');
const path = require('node:path');
const pool = require('./pool');
const { AUDIT_CHAIN_LOCK_KEY, backfillAuditChain } = require('../services/auditLogger');

async function migrate() {
  let client;

  try {
    const schema = await fs.readFile(path.join(__dirname, 'schema.sql'), 'utf8');
    client = await pool.connect();

    await client.query('BEGIN');
    try {
      await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [AUDIT_CHAIN_LOCK_KEY]);
      await client.query(schema);
      await backfillAuditChain(client);
      await client.query('COMMIT');
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Migration rollback failed:', rollbackError);
      }
      throw error;
    }
  } finally {
    if (client) {
      client.release();
    }
    await pool.end();
  }
}

migrate()
  .then(() => {
    console.log('Database migration completed successfully.');
  })
  .catch((error) => {
    console.error('Database migration failed:', error);
    process.exitCode = 1;
  });
