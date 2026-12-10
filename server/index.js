const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const app = require('./app');
const pool = require('./db/pool');

const port = Number(process.env.PORT || 4000);
const server = app.listen(port, () => {
  console.log(`TrustVault server listening on port ${port}.`);
});

let shuttingDown = false;

function shutdown(signal) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  console.log(`Received ${signal}; shutting down TrustVault server.`);

  server.close((serverError) => {
    if (serverError) {
      console.error('HTTP server shutdown failed:', serverError);
      process.exitCode = 1;
    }

    pool.end()
      .then(() => {
        console.log('TrustVault database pool closed.');
      })
      .catch((error) => {
        console.error('Database pool shutdown failed:', error);
        process.exitCode = 1;
      });
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

server.on('error', (error) => {
  console.error('TrustVault HTTP server error:', error);
  process.exitCode = 1;
});
