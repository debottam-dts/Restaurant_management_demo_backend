require('dotenv').config();
require('./config/env')(); // refuse to start on missing / unsafe configuration
const sequelize = require('./config/db');
require('./models'); // registers all models + associations
const app = require('./app');

(async () => {
  try {
    await sequelize.ensureDatabase();
    await sequelize.sync(); // creates missing tables only
    await require('./config/migrate')(sequelize); // versioned changes to existing tables
  } catch (err) {
    console.error('\nCould not prepare MySQL:', err.message);
    console.error('   Check DB_HOST / DB_PORT / DB_USER / DB_PASS in backend/.env\n');
    process.exit(1);
  }
  const port = process.env.PORT || 5000;
  const server = app.listen(port, () => console.log(`API running on http://localhost:${port}`));

  // Graceful shutdown: stop taking connections, let in-flight requests finish, close the DB pool.
  let closing = false;
  const shutdown = (signal) => {
    if (closing) return;
    closing = true;
    console.log(`${signal} received, shutting down...`);
    const force = setTimeout(() => process.exit(1), 10000);
    force.unref();
    server.close(async () => {
      await sequelize.close().catch(() => {});
      process.exit(0);
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
})();
