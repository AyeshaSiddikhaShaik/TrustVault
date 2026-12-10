const { createHash, randomUUID } = require('node:crypto');

const bcrypt = require('bcrypt');
const express = require('express');
const pool = require('../db/pool');
const { logAudit } = require('../services/auditLogger');
const { requireAuth } = require('../middleware/requireAuth');

const router = express.Router();
const BCRYPT_COST = 12;
const DUMMY_PASSWORD_HASH = '$2b$12$F8nl2qW77lWa2XlQcYQ4BOiMhdRw2I0Ad24rHYmSHJc732JuYl3lm';
const EMAIL_PATTERN = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

function normalizeEmail(value) {
  if (typeof value !== 'string') {
    return null;
  }

  const email = value.trim().toLowerCase();
  const separator = email.lastIndexOf('@');
  const localPart = email.slice(0, separator);
  if (
    email.length > 254 ||
    separator < 1 ||
    separator > 64 ||
    email.includes('..') ||
    localPart.startsWith('.') ||
    localPart.endsWith('.') ||
    !EMAIL_PATTERN.test(email)
  ) {
    return null;
  }

  return email;
}

function isValidPassword(value) {
  if (typeof value !== 'string') {
    return false;
  }

  const length = Array.from(value).length;
  return length >= 8 && length <= 128;
}

function normalizeName(value) {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  if (typeof value !== 'string') {
    return false;
  }

  const name = value.trim().replace(/\s+/g, ' ');
  const length = Array.from(name).length;
  if (length < 1 || length > 100) {
    return false;
  }

  return name;
}

function bcryptInput(password) {
  // Hash first to prevent bcrypt's 72-byte input limit from truncating passwords.
  return createHash('sha256')
    .update('TrustVault password v1\0', 'utf8')
    .update(password, 'utf8')
    .digest('hex');
}

function asyncHandler(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function regenerateSession(req) {
  return new Promise((resolve, reject) => {
    if (!req.session || typeof req.session.regenerate !== 'function') {
      reject(new Error('Express session middleware is required'));
      return;
    }

    req.session.regenerate((error) => {
      if (error) {
        reject(error);
        return;
      }

      resolve();
    });
  });
}

function saveSession(req) {
  return new Promise((resolve, reject) => {
    req.session.save((error) => {
      if (error) {
        reject(error);
        return;
      }

      resolve();
    });
  });
}

async function establishSession(req, user) {
  await regenerateSession(req);
  req.session.userId = user.id;
  req.session.email = user.email;
  req.session.name = user.name || null;
  req.session.role = user.role;
  await saveSession(req);
}

function requestAuditDetails(req) {
  return {
    ipAddress: req.ip || null,
    userAgent: req.get('user-agent') || null
  };
}

router.post('/signup', asyncHandler(async (req, res) => {
  const email = normalizeEmail(req.body && req.body.email);
  const password = req.body && req.body.password;
  const name = normalizeName(req.body && req.body.name);

  if (!email) {
    return res.status(400).json({ error: 'A valid email address is required' });
  }
  if (!isValidPassword(password)) {
    return res.status(400).json({ error: 'Password must be between 8 and 128 characters' });
  }
  if (name === false) {
    return res.status(400).json({ error: 'Name must be between 1 and 100 characters' });
  }

  const passwordHash = await bcrypt.hash(bcryptInput(password), BCRYPT_COST);
  const client = await pool.connect();
  let user;

  try {
    await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO users (id, name, email, password_hash)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, email, role`,
      [randomUUID(), name, email, passwordHash]
    );
    user = result.rows[0];

    await logAudit({
      actorUserId: user.id,
      action: 'SIGNUP',
      ...requestAuditDetails(req)
    }, client);
    await client.query('COMMIT');
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Signup transaction rollback failed:', rollbackError);
    }

    if (error.code === '23505') {
      return res.status(409).json({ error: 'An account with that email already exists' });
    }

    throw error;
  } finally {
    client.release();
  }

  await establishSession(req, user);
  return res.status(201).json({
    user: { id: user.id, name: user.name, email: user.email, role: user.role }
  });
}));

router.post('/login', asyncHandler(async (req, res) => {
  const email = normalizeEmail(req.body && req.body.email);
  const password = req.body && req.body.password;

  if (!email || !isValidPassword(password)) {
    return res.status(400).json({ error: 'A valid email and password are required' });
  }

  const result = await pool.query(
    'SELECT id, name, email, role, password_hash FROM users WHERE email = $1',
    [email]
  );
  const user = result.rows[0];
  const passwordCandidate = bcryptInput(password);

  if (!user) {
    await bcrypt.compare(passwordCandidate, DUMMY_PASSWORD_HASH);
    await logAudit({
      action: 'LOGIN_FAILED',
      ...requestAuditDetails(req)
    });
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  const passwordMatches = await bcrypt.compare(passwordCandidate, user.password_hash);
  if (!passwordMatches) {
    await logAudit({
      actorUserId: user.id,
      action: 'LOGIN_FAILED',
      ...requestAuditDetails(req)
    });
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  await logAudit({
    actorUserId: user.id,
    action: 'LOGIN',
    ...requestAuditDetails(req)
  });
  await establishSession(req, user);

  return res.status(200).json({
    user: { id: user.id, name: user.name, email: user.email, role: user.role }
  });
}));

router.post('/logout', (req, res, next) => {
  if (!req.session || typeof req.session.destroy !== 'function') {
    res.clearCookie('connect.sid');
    return res.status(200).json({ message: 'Logged out' });
  }

  req.session.destroy((error) => {
    if (error) {
      return next(error);
    }

    res.clearCookie('connect.sid');
    return res.status(200).json({ message: 'Logged out' });
  });
});

router.get('/me', requireAuth, (req, res) => {
  res.status(200).json({ user: req.user });
});

module.exports = router;
