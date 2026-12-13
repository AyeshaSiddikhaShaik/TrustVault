const pool = require('./db/pool');

const connectPgSimple = require('connect-pg-simple');
const cors = require('cors');
const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const session = require('express-session');
const helmet = require('helmet');
const multer = require('multer');

const app = express();
const sessionSecret = process.env.SESSION_SECRET;
const clientDist = path.resolve(__dirname, '..', 'client', 'dist');

if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

if (!sessionSecret) {
  throw new Error('SESSION_SECRET must be configured');
}

const PgSessionStore = connectPgSimple(session);
const sessionStore = new PgSessionStore({
  pool,
  tableName: 'session'
});

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      'font-src': ["'self'", 'https://fonts.gstatic.com'],
      'frame-src': ["'self'", 'blob:']
    }
  }
}));
app.use(cors({
  origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  credentials: true
}));
app.use(express.json({ limit: '1mb' }));
app.use(session({
  store: sessionStore,
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 86400000
  }
}));

app.get('/api/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});
app.use('/api/auth', require('./routes/auth'));
app.use('/api/documents', require('./routes/documents'));
app.use('/api/audit', require('./routes/audit'));
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found' });
});

if (fs.existsSync(path.join(clientDist, 'index.html'))) {
  app.use(express.static(clientDist, { index: false }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) {
      next();
      return;
    }
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

app.use((error, req, res, next) => {
  if (res.headersSent) {
    return next(error);
  }

  if (error.code === 'UNSUPPORTED_FILE_TYPE') {
    return res.status(400).json({ error: 'Unsupported file type' });
  }

  if (error instanceof multer.MulterError) {
    const message = error.code === 'LIMIT_FILE_SIZE'
      ? 'File exceeds the 10 MiB limit (10,485,760 bytes)'
      : 'Invalid file upload';
    return res.status(400).json({ error: message });
  }

  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }

  if (error.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body too large' });
  }

  console.error('Unhandled request error:', error);
  return res.status(500).json({ error: 'Internal server error' });
});

module.exports = app;
