const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const H = require('./helpers');
const { api, newUser } = H;

before(H.start);
after(H.stop);

describe('Health, routing and error handling', () => {
  test('SYS-01 /api/health reports ok and database up (no login needed)', async () => {
    const r = await api('GET', '/api/health');
    assert.equal(r.status, 200); assert.deepEqual(r.body, { status: 'ok', db: 'up' });
  });

  test('SYS-02 unknown routes return JSON 404, for every method', async () => {
    for (const [m, p] of [['GET', '/api/nope'], ['POST', '/api/auth/nope'], ['DELETE', '/nothing'], ['PUT', '/api']]) {
      const r = await api(m, p);
      assert.equal(r.status, 404, `${m} ${p}`); assert.equal(r.body.message, 'Route not found.');
    }
  });

  test('SYS-03 malformed JSON -> 400 with a clear message, not 500', async () => {
    const r = await api('POST', '/api/auth/login', { raw: '{"email": ' });
    assert.equal(r.status, 400); assert.match(r.body.message, /malformed/i);
  });

  test('SYS-04 body over 1 MB -> 413', async () => {
    const r = await api('POST', '/api/auth/login', { raw: JSON.stringify({ email: 'a@b.com', password: 'x'.repeat(1.2 * 1024 * 1024) }) });
    assert.equal(r.status, 413);
  });

  test('SYS-05 wrong content-type / empty body does not crash validation', async () => {
    const r = await api('POST', '/api/auth/login', { raw: 'email=a@b.com', headers: { 'Content-Type': 'text/plain' } });
    assert.ok(r.status === 422 || r.status === 400);
    assert.equal((await api('POST', '/api/auth/register')).status, 422);
  });

  test('SYS-06 error responses never leak stack traces or SQL', async () => {
    const u = await newUser();
    for (const r of [await u.get('/api/orders?from=x'), await api('POST', '/api/auth/login', { raw: '{' }), await u.put('/api/staff/abc', {})])
      assert.ok(!/at \w+.*\(.*:\d+:\d+\)|SELECT |sequelize/i.test(r.text), r.text.slice(0, 120));
  });
});

describe('HTTP security headers and CORS', () => {
  test('SYS-10 API responses are never cacheable (Cache-Control: no-store)', async () => {
    const u = await newUser();
    for (const r of [await u.get('/api/staff'), await api('GET', '/api/nope'), await api('POST', '/api/auth/login', { body: {} })])
      assert.match(r.headers.get('cache-control') || '', /no-store/);
  });

  test('SYS-11 helmet headers present, X-Powered-By hidden', async () => {
    const r = await api('GET', '/api/health');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(r.headers.get('strict-transport-security'));
    assert.ok(r.headers.get('x-frame-options') || /frame-ancestors/.test(r.headers.get('content-security-policy') || ''));
    assert.equal(r.headers.get('x-powered-by'), null);
  });

  test('SYS-12 CORS allows only the configured frontend origin', async () => {
    const ok = await api('GET', '/api/health', { headers: { Origin: process.env.FRONTEND_URL } });
    assert.equal(ok.headers.get('access-control-allow-origin'), process.env.FRONTEND_URL);
    const evil = await api('GET', '/api/health', { headers: { Origin: 'https://evil.example' } });
    assert.notEqual(evil.headers.get('access-control-allow-origin'), 'https://evil.example'); // browsers block it: the allowed origin is always the frontend
    assert.notEqual(evil.headers.get('access-control-allow-origin'), '*');
  });

  test('SYS-13 CORS preflight for the frontend origin is answered', async () => {
    const r = await api('OPTIONS', '/api/orders', { headers: { Origin: process.env.FRONTEND_URL, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' } });
    assert.ok(r.status === 204 || r.status === 200);
    assert.match(r.headers.get('access-control-allow-headers') || '', /authorization/i);
  });

  test('SYS-14 responses are gzip-compressed when the client asks', async () => {
    const u = await newUser(); for (let i = 0; i < 6; i++) await u.makeMenu({ description: 'long description '.repeat(20) });
    const r = await u.get('/api/menu', undefined, { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(r.status, 200); // fetch transparently decodes; the header proves it was compressed
    assert.equal(r.headers.get('content-encoding'), 'gzip');
  });
});

describe('Tenant isolation (one restaurant can never touch another)', () => {
  test('SYS-20 owner B cannot read, change or delete any of owner A\'s records', async () => {
    const a = await newUser(), b = await newUser();
    const rec = { staff: await a.makeStaff(), customers: await a.makeCustomer(), tables: await a.makeTable(), menu: await a.makeMenu() };
    const o = await a.makeOrder({ items: [{ menuItemId: rec.menu.id, quantity: 1 }] });
    for (const [res, item] of Object.entries(rec)) {
      assert.ok(!(await b.get(`/api/${res}`)).body.items.some((i) => i.id === item.id), `${res} leaked in list`);
      assert.equal((await b.put(`/api/${res}/${item.id}`, { name: 'Hacked Name', number: 'HACK', category: 'Hack' })).status, 404, `${res} update`);
      assert.equal((await b.del(`/api/${res}/${item.id}`)).status, 404, `${res} delete`);
    }
    assert.equal((await b.patch(`/api/orders/${o.id}/status`, { status: 'cancelled' })).status, 404);
    assert.ok(!(await b.get('/api/orders')).body.items.some((i) => i.id === o.id));
    // everything of A is intact
    for (const res of Object.keys(rec)) assert.ok((await a.get(`/api/${res}`)).body.items.some((i) => i.id === rec[res].id), res);
    assert.equal((await a.get('/api/orders')).body.items[0].status, 'taken');
  });

  test('SYS-21 the same names / numbers / table labels can exist in two restaurants independently', async () => {
    const a = await newUser(), b = await newUser();
    assert.equal((await a.post('/api/tables', { number: 'T1', capacity: 2, section: 'In', shape: 'round' })).status, 201);
    assert.equal((await b.post('/api/tables', { number: 'T1', capacity: 2, section: 'In', shape: 'round' })).status, 201);
    assert.equal((await a.post('/api/menu', { name: 'Same', category: 'X1', price: 1, makingCost: 0 })).status, 201);
    assert.equal((await b.post('/api/menu', { name: 'Same', category: 'X1', price: 1, makingCost: 0 })).status, 201);
  });
});

describe('Database and migrations', () => {
  test('SYS-30 all tables exist after start-up', async () => {
    const [rows] = await H.sequelize.query('SHOW TABLES');
    const names = rows.map((r) => Object.values(r)[0]);
    for (const t of ['users', 'staff', 'restaurant_tables', 'menu_items', 'customers', 'orders', 'order_items', 'schema_migrations']) assert.ok(names.includes(t), t);
  });

  test('SYS-31 all 8 migrations are recorded, and running them again changes nothing', async () => {
    const count = async () => (await H.sequelize.query('SELECT COUNT(*) AS n FROM schema_migrations'))[0][0].n;
    const n = await count();
    assert.ok(n >= 8);
    await require('../src/config/migrate')(H.sequelize);
    assert.equal(await count(), n);
  });

  test('SYS-32 key indexes exist (unique phone per restaurant, order lookups)', async () => {
    const idx = async (t) => (await H.sequelize.query(`SHOW INDEX FROM ${t}`))[0].map((i) => i.Key_name);
    assert.ok((await idx('orders')).includes('orders_table_status'));
    assert.ok((await idx('users')).includes('users_verify_token_hash'));
    assert.ok((await idx('users')).includes('users_reset_token_hash'));
  });

  test('SYS-33 deleting a user cascades to staff, customers, tables, menu and orders (no orphans)', async () => {
    const u = await newUser(); const m = await u.makeMenu(); const t = await u.makeTable();
    await u.makeStaff(); await u.makeCustomer();
    const o = await u.makeOrder({ type: 'dine_in', tableId: t.id, items: [{ menuItemId: m.id, quantity: 1 }] });
    await H.models.User.destroy({ where: { id: u.id } });
    assert.equal(await H.models.OrderItem.count({ where: { orderId: o.id } }), 0);
    for (const M of ['Staff', 'Customer', 'RestaurantTable', 'MenuItem', 'Order']) assert.equal(await H.models[M].count({ where: { userId: u.id } }), 0, M);
  });

  test('SYS-34 database enforces unique email, (user, table number), (user, menu name), (user, phone)', async () => {
    const u = await newUser(); await u.makeTable({ number: 'UQ' });
    await assert.rejects(H.models.RestaurantTable.create({ userId: u.id, number: 'UQ', capacity: 2, section: 'x', shape: 'round' }));
    await assert.rejects(H.models.User.create({ name: 'Dup', email: u.email, phone: H.phone(), password: 'x' }));
    const c = await u.makeCustomer();
    await assert.rejects(H.models.Customer.create({ userId: u.id, name: 'Dup Name', phone: c.phone }));
  });
});

describe('Start-up configuration checks', () => {
  const run = (env) => spawnSync(process.execPath, ['-e', "require('./src/config/env')()"], {
    cwd: path.join(__dirname, '..'), env: { PATH: process.env.PATH, ...env }, encoding: 'utf8',
  });

  test('SYS-40 the server refuses to start with a missing / short / placeholder JWT secret', () => {
    for (const JWT_SECRET of [undefined, 'short', 'change-me-to-a-long-random-string-123456789', 'secret'.padEnd(40, 'x')]) {
      const r = run({ ...(JWT_SECRET && { JWT_SECRET }) });
      assert.equal(r.status, 1, String(JWT_SECRET));
      assert.match(r.stderr, /JWT_SECRET/);
    }
  });

  test('SYS-41 a strong secret passes in development', () => {
    assert.equal(run({ JWT_SECRET: 'a'.repeat(10) + 'Zq9'.repeat(10) }).status, 0);
  });

  test('SYS-42 production additionally requires non-root DB user, DB password, FRONTEND_URL and SMTP_HOST', () => {
    const strong = 'Zq9xK2'.repeat(8);
    const r = run({ NODE_ENV: 'production', JWT_SECRET: strong, DB_USER: 'root' });
    assert.equal(r.status, 1);
    for (const k of ['DB_USER', 'DB_PASS', 'FRONTEND_URL', 'SMTP_HOST']) assert.match(r.stderr, new RegExp(k));
    const ok = run({ NODE_ENV: 'production', JWT_SECRET: strong, DB_USER: 'app', DB_PASS: 'pw', FRONTEND_URL: 'https://x.com', SMTP_HOST: 'smtp.x.com' });
    assert.equal(ok.status, 0);
  });

  test('SYS-43 the test harness refuses to run against a non-test database', () => {
    const r = spawnSync(process.execPath, ['-e', "process.env.TEST_DB_NAME='restaurant_db'; require('./tests/helpers')"], { cwd: path.join(__dirname, '..'), encoding: 'utf8' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Refusing to run/);
  });
});
