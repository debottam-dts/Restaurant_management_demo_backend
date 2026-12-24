const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const compression = require('compression');
const { rateLimit } = require('express-rate-limit');
const sequelize = require('./config/db');

const app = express();
// Set TRUST_PROXY=1 (number of proxy hops) when running behind nginx / a load balancer,
// otherwise rate limiting would see every visitor as the proxy's IP.
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);
app.use(helmet());
app.use(compression());
app.use(cors({ origin: process.env.FRONTEND_URL || 'http://localhost:3000' }));
app.use(express.json({ limit: '1mb' }));
if (process.env.NODE_ENV !== 'test') app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));

// Liveness + readiness: reports 503 when the database cannot be reached.
app.get('/api/health', async (_req, res) => {
  try {
    await sequelize.query('SELECT 1');
    res.json({ status: 'ok', db: 'up' });
  } catch {
    res.status(503).json({ status: 'degraded', db: 'down' });
  }
});

// API responses are per-user: never let a browser or proxy cache them.
app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
// Generous overall cap per IP; the auth routes add their own, stricter limits.
app.use('/api', rateLimit({ windowMs: 15 * 60 * 1000, limit: 1500, standardHeaders: true, legacyHeaders: false, message: { message: 'Too many requests. Slow down and try again shortly.' } }));

app.use('/api/auth', require('./routes/auth.routes'));
const auth = require('./middleware/auth');
app.use('/api/staff', auth, require('./routes/staff.routes'));
app.use('/api/customers', auth, require('./routes/customers.routes'));
app.use('/api/tables', auth, require('./routes/tables.routes'));
app.use('/api/menu', auth, require('./routes/menu.routes'));
app.use('/api/orders', auth, require('./routes/orders.routes'));
app.use('/api/dashboard', auth, require('./routes/dashboard.routes'));

app.use((_req, res) => res.status(404).json({ message: 'Route not found.' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  // Two requests raced past the app-level duplicate check and hit the database's unique key.
  if (err.name === 'SequelizeUniqueConstraintError') {
    const path = err.errors?.[0]?.path;
    const field = /phone/i.test(path) ? 'phone' : /email/i.test(path) ? 'email' : /^[A-Za-z]+$/.test(path || '') ? path : null;
    return res.status(409).json({ message: 'Please fix the highlighted fields.', ...(field && { errors: { [field]: `This ${field} is already in use.` } }) });
  }
  if (err.type === 'entity.parse.failed') return res.status(400).json({ message: 'Malformed JSON in the request body.' });
  if (err.type === 'entity.too.large') return res.status(413).json({ message: 'Request body is too large.' });
  console.error(`${req.method} ${req.originalUrl}`, err);
  res.status(500).json({ message: 'Something went wrong on our side.' });
});

module.exports = app;
