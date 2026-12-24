// API server for the browser (Playwright) tests in ../frontend/e2e.
//   - uses the TEST database (restaurant_test), never your real one
//   - sends no real e-mails; instead it exposes the latest verification / reset token of an address
//     at GET /__test/mail?email=...&kind=verify|reset  (this endpoint exists only in this launcher)
//   - listens on E2E_API_PORT (default 5100) and allows the frontend on E2E_FRONTEND_URL (default http://localhost:3100)
const H = require('./helpers'); // sets NODE_ENV=test, the test DB name and the in-memory mail outbox
process.env.FRONTEND_URL = process.env.E2E_FRONTEND_URL || 'http://localhost:3100';

const express = require('express');

(async () => {
  await H.prepare();
  const app = require('../src/app');
  const outer = express();
  outer.get('/__test/mail', (req, res) => {
    const m = H.lastMail(String(req.query.email || '').toLowerCase(), req.query.kind);
    if (!m) return res.status(404).json({ message: 'no mail' });
    res.json({ token: m.token });
  });
  outer.use(app);
  const port = Number(process.env.E2E_API_PORT || 5100);
  const server = outer.listen(port, () => console.log(`E2E API running on http://localhost:${port} (db: ${process.env.DB_NAME})`));
  const stop = async () => { server.close(); await H.sequelize.close().catch(() => {}); process.exit(0); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
})().catch((e) => { console.error(e); process.exit(1); });
