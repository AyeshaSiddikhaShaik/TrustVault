const express = require('express');
const pool = require('../db/pool');
const { requireAuth } = require('../middleware/requireAuth');
const { verifyAuditChain } = require('../services/auditLogger');

const router = express.Router();

router.get('/verify', requireAuth, async (req, res, next) => {
  try {
    const verification = await verifyAuditChain();
    return res.status(200).json({
      ...verification,
      checkedAt: new Date().toISOString()
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/', requireAuth, async (req, res, next) => {
  try {
    const result = req.user.role === 'admin'
      ? await pool.query(
        `SELECT a.id, a.actor_user_id, actor.email AS actor_email,
                a.action, a.document_id, a.target_user_id,
                target.email AS target_email, a.metadata, a.created_at
           FROM audit_logs a
           LEFT JOIN users actor ON actor.id = a.actor_user_id
           LEFT JOIN users target ON target.id = a.target_user_id
          ORDER BY a.created_at DESC, a.id DESC
          LIMIT 200`
      )
      : await pool.query(
        `SELECT a.id, a.actor_user_id, actor.email AS actor_email,
                a.action, a.document_id, a.target_user_id,
                target.email AS target_email, a.metadata, a.created_at
           FROM audit_logs a
           LEFT JOIN users actor ON actor.id = a.actor_user_id
           LEFT JOIN users target ON target.id = a.target_user_id
          WHERE a.document_id IN (
                  SELECT id FROM documents WHERE owner_id = $1
                )
             OR a.actor_user_id = $1
          ORDER BY a.created_at DESC, a.id DESC
          LIMIT 200`,
        [req.user.id]
      );

    return res.status(200).json({ auditLogs: result.rows });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
