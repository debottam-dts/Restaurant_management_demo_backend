// Shared test harness. Tests run against a SEPARATE database (default: restaurant_test) and never
// touch your real data. Real e-mails are never sent: the mailer is replaced by an in-memory outbox.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true }); // works from any folder
process.env.NODE_ENV = 'test';
process.env.DB_NAME = process.env.TEST_DB_NAME || 'restaurant_test';
process.env.TRUST_PROXY = '1'; // lets each test actor use its own fake client IP (X-Forwarded-For)
process.env.FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:3000';
process.env.JWT_SECRET = process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 32 ? process.env.JWT_SECRET : 'test-only-secret-test-only-secret-1234567890';

if (!/test/i.test(process.env.DB_NAME)) throw new Error(`Refusing to run: database "${process.env.DB_NAME}" does not look like a test database.`);

const sequelize = require('../src/config/db');
const models = require('../src/models');
const mailer = require('../src/utils/mailer');

// ---- mail outbox ---------------------------------------------------------------------------
const outbox = []; // { kind: 'verify' | 'reset', email, token }
mailer.sendVerificationEmail = async (user, token) => { outbox.push({ kind: 'verify', email: user.email, token }); };
mailer.sendPasswordResetEmail = async (user, token) => { outbox.push({ kind: 'reset', email: user.email, token }); };
const lastMail = (email, kind) => [...outbox].reverse().find((m) => m.email === email && (!kind || m.kind === kind));
const mailCount = (email, kind) => outbox.filter((m) => m.email === email && (!kind || m.kind === kind)).length;

// ---- unique data generators ----------------------------------------------------------------
const rnd = () => Math.random().toString(36).slice(2, 10);
let phoneSeq = 6000000000 + Math.floor(Math.random() * 2000000000);
const phone = () => String(phoneSeq++);
const ip = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;
const email = (tag = 'u') => `${tag}.${rnd()}@test.dev`;
const PASSWORD = 'Str0ng!Pass';

// ---- server + http client ------------------------------------------------------------------
let server, base;
const createdEmails = [];

async function prepare() {
  await sequelize.ensureDatabase();
  await sequelize.sync();
  await require('../src/config/migrate')(sequelize);
}

async function start() {
  await prepare();
  const app = require('../src/app');
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  return base;
}

async function stop() {
  if (createdEmails.length) await models.User.destroy({ where: { email: createdEmails } }); // cascades to all their data
  await new Promise((r) => (server ? server.close(r) : r()));
  await sequelize.close();
}

async function api(method, path, { token, body, raw, ip: clientIp, headers = {} } = {}) {
  const h = { 'X-Forwarded-For': clientIp || ip(), ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  let payload;
  if (raw !== undefined) { payload = raw; h['Content-Type'] = 'application/json'; }
  else if (body !== undefined) { payload = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
  const res = await fetch(base + path, { method, headers: h, body: payload });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  return { status: res.status, body: json, text, headers: res.headers };
}

// ---- actors ---------------------------------------------------------------------------------
// A fully registered, verified, logged-in restaurant owner with convenience helpers.
async function newUser(opts = {}) {
  const u = { name: opts.name || 'Test Owner', email: email(opts.tag || 'owner'), phone: phone(), password: PASSWORD, ip: ip() };
  createdEmails.push(u.email);
  const reg = await api('POST', '/api/auth/register', { body: { name: u.name, email: u.email, phone: u.phone, password: u.password }, ip: u.ip });
  if (reg.status !== 201) throw new Error(`register failed: ${reg.status} ${reg.text}`);
  const v = await api('POST', '/api/auth/verify-email', { body: { token: lastMail(u.email, 'verify').token }, ip: u.ip });
  if (v.status !== 200) throw new Error(`verify failed: ${v.status} ${v.text}`);
  const login = await api('POST', '/api/auth/login', { body: { email: u.email, password: u.password }, ip: u.ip });
  if (login.status !== 200) throw new Error(`login failed: ${login.status} ${login.text}`);
  u.token = login.body.token;
  u.id = login.body.user.id;
  const call = (m) => (path, body, extra = {}) => api(m, path, { token: u.token, body, ip: u.ip, ...extra });
  u.get = call('GET'); u.post = call('POST'); u.put = call('PUT'); u.patch = call('PATCH'); u.del = call('DELETE');

  // quick creators that fail loudly
  const must = async (res, what) => { if (res.status >= 300) throw new Error(`${what} failed: ${res.status} ${res.text}`); return res.body.item; };
  u.makeMenu = (o = {}) => u.post('/api/menu', { name: `Dish ${rnd()}`, category: 'Mains', price: 100, makingCost: 40, ...o }).then((r) => must(r, 'menu'));
  u.makeTable = (o = {}) => u.post('/api/tables', { number: `T${rnd()}`, capacity: 4, section: 'Indoor', shape: 'square', ...o }).then((r) => must(r, 'table'));
  u.makeStaff = (o = {}) => u.post('/api/staff', { name: 'Staff Member', email: email('staff'), phone: phone(), role: 'Waiter', dutyStatus: 'on_duty', ...o }).then((r) => must(r, 'staff'));
  u.makeCustomer = (o = {}) => u.post('/api/customers', { name: 'Some Customer', phone: phone(), ...o }).then((r) => must(r, 'customer'));
  u.makeOrder = (o = {}) => u.post('/api/orders', { type: 'takeaway', items: [], ...o }).then((r) => must(r, 'order'));
  return u;
}

module.exports = { sequelize, models, prepare, start, stop, api, newUser, outbox, lastMail, mailCount, rnd, phone, ip, email, PASSWORD };
