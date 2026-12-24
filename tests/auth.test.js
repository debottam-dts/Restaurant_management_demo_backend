const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const H = require('./helpers');
const { api, newUser, lastMail, mailCount, rnd, phone, ip, email, PASSWORD } = H;

before(H.start);
after(H.stop);

const reg = (over = {}, o = {}) => api('POST', '/api/auth/register', { body: { name: 'Jane Doe', email: email('reg'), phone: phone(), password: PASSWORD, ...over }, ...o });
const track = (e) => H.models.User.destroy({ where: { email: e } }); // remove stray users made directly

describe('Registration', () => {
  test('AUTH-R01 valid registration returns 201, sends a verification mail, never returns the password', async () => {
    const e = email('reg');
    const r = await reg({ email: e });
    assert.equal(r.status, 201);
    assert.equal(r.body.email, e);
    assert.ok(!('password' in r.body));
    assert.equal(mailCount(e, 'verify'), 1);
    await track(e);
  });

  test('AUTH-R02 password is stored hashed (bcrypt), not in plain text', async () => {
    const e = email('reg');
    await reg({ email: e });
    const u = await H.models.User.findOne({ where: { email: e } });
    assert.notEqual(u.password, PASSWORD);
    assert.match(u.password, /^\$2[aby]\$/);
    assert.equal(u.isVerified, false);
    await track(e);
  });

  test('AUTH-R03 all fields missing -> 422 listing every field', async () => {
    const r = await api('POST', '/api/auth/register', { body: {} });
    assert.equal(r.status, 422);
    for (const f of ['name', 'email', 'phone', 'password']) assert.ok(r.body.errors[f], `missing error for ${f}`);
  });

  for (const [label, name] of [['too short', 'A'], ['digits', 'John123'], ['symbols', 'Jo@hn'], ['too long', 'A'.repeat(81)], ['starts with space/dot', '.John']])
    test(`AUTH-R04 invalid name (${label}) -> 422`, async () => {
      const r = await reg({ name });
      assert.equal(r.status, 422);
      assert.ok(r.body.errors.name);
    });

  for (const [label, n] of [['hyphen', "Mary-Ann O'Neil Jr."], ['unicode letters', 'Zoë Müller'], ['Indian name', 'Debottam Mukherjee']])
    test(`AUTH-R05 valid name (${label}) accepted`, async () => {
      const e = email('reg');
      assert.equal((await reg({ name: n, email: e })).status, 201);
      await track(e);
    });

  for (const bad of ['plainaddress', 'a@', '@b.com', 'a b@c.com', 'a@b', '', `${'x'.repeat(170)}@test.dev`])
    test(`AUTH-R06 invalid email "${bad.slice(0, 20)}" -> 422`, async () => {
      const r = await reg({ email: bad });
      assert.equal(r.status, 422);
      assert.ok(r.body.errors.email);
    });

  for (const bad of ['', '12345', '123456789', '12345678901', 'abcdefghij', '12345 6789', '+911234567890', '98765-4321'])
    test(`AUTH-R07 invalid phone "${bad}" -> 422`, async () => {
      const r = await reg({ phone: bad });
      assert.equal(r.status, 422);
      assert.ok(r.body.errors.phone);
    });

  for (const [label, pw] of [['too short', 'Aa1!aaa'], ['no uppercase', 'str0ng!pass'], ['no lowercase', 'STR0NG!PASS'], ['no digit', 'Strong!Pass'], ['no special', 'Str0ngPass1'], ['over 72 chars', 'Aa1!' + 'a'.repeat(70)], ['empty', '']])
    test(`AUTH-R08 weak password (${label}) -> 422`, async () => {
      const r = await reg({ password: pw });
      assert.equal(r.status, 422);
      assert.ok(r.body.errors.password);
    });

  test('AUTH-R09 duplicate email -> 409 on email', async () => {
    const u = await newUser();
    const r = await reg({ email: u.email });
    assert.equal(r.status, 409);
    assert.ok(r.body.errors.email);
  });

  test('AUTH-R10 duplicate email with different letter case -> 409', async () => {
    const u = await newUser();
    const r = await reg({ email: u.email.toUpperCase() });
    assert.equal(r.status, 409);
  });

  test('AUTH-R11 duplicate phone -> 409 on phone', async () => {
    const u = await newUser();
    const r = await reg({ phone: u.phone });
    assert.equal(r.status, 409);
    assert.ok(r.body.errors.phone);
  });

  test('AUTH-R12 SQL-injection style input never causes a server error', async () => {
    const r = await reg({ name: "Robert'); DROP TABLE users;--", email: "a'--@x.com" });
    assert.ok(r.status < 500);
  });
});

describe('Email verification', () => {
  test('AUTH-V01 unverified user cannot log in (403 EMAIL_NOT_VERIFIED)', async () => {
    const e = email('v'), p = PASSWORD;
    await reg({ email: e, password: p });
    const r = await api('POST', '/api/auth/login', { body: { email: e, password: p } });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'EMAIL_NOT_VERIFIED');
    await track(e);
  });

  test('AUTH-V02 valid token verifies the account, then login works', async () => {
    const e = email('v');
    await reg({ email: e });
    const v = await api('POST', '/api/auth/verify-email', { body: { token: lastMail(e, 'verify').token } });
    assert.equal(v.status, 200);
    assert.equal((await api('POST', '/api/auth/login', { body: { email: e, password: PASSWORD } })).status, 200);
    await track(e);
  });

  test('AUTH-V03 a verification token cannot be used twice', async () => {
    const e = email('v');
    await reg({ email: e });
    const t = lastMail(e, 'verify').token;
    await api('POST', '/api/auth/verify-email', { body: { token: t } });
    assert.equal((await api('POST', '/api/auth/verify-email', { body: { token: t } })).status, 400);
    await track(e);
  });

  test('AUTH-V04 garbage token -> 400, missing token -> 422', async () => {
    assert.equal((await api('POST', '/api/auth/verify-email', { body: { token: 'nope' } })).status, 400);
    assert.equal((await api('POST', '/api/auth/verify-email', { body: {} })).status, 422);
  });

  test('AUTH-V05 expired token -> 400', async () => {
    const e = email('v');
    await reg({ email: e });
    await H.models.User.update({ verifyTokenExpires: new Date(Date.now() - 1000) }, { where: { email: e } });
    assert.equal((await api('POST', '/api/auth/verify-email', { body: { token: lastMail(e, 'verify').token } })).status, 400);
    await track(e);
  });

  test('AUTH-V06 verification token is stored only as a hash', async () => {
    const e = email('v');
    await reg({ email: e });
    const u = await H.models.User.findOne({ where: { email: e } });
    assert.notEqual(u.verifyTokenHash, lastMail(e, 'verify').token);
    assert.equal(u.verifyTokenHash.length, 64);
    await track(e);
  });

  test('AUTH-V07 resend: unverified -> new mail and the old link stops working', async () => {
    const e = email('v');
    await reg({ email: e });
    const old = lastMail(e, 'verify').token;
    const r = await api('POST', '/api/auth/resend-verification', { body: { email: e } });
    assert.equal(r.status, 200);
    assert.equal(mailCount(e, 'verify'), 2);
    assert.equal((await api('POST', '/api/auth/verify-email', { body: { token: old } })).status, 400);
    assert.equal((await api('POST', '/api/auth/verify-email', { body: { token: lastMail(e, 'verify').token } })).status, 200);
    await track(e);
  });

  test('AUTH-V08 resend for unknown or already-verified email gives the same 200 and sends nothing', async () => {
    const u = await newUser();
    const before = mailCount(u.email);
    const a = await api('POST', '/api/auth/resend-verification', { body: { email: u.email } });
    const unknown = email('ghost');
    const b = await api('POST', '/api/auth/resend-verification', { body: { email: unknown } });
    assert.equal(a.status, 200); assert.equal(b.status, 200);
    assert.equal(a.body.message, b.body.message);
    assert.equal(mailCount(u.email), before);
    assert.equal(mailCount(unknown), 0);
  });
});

describe('Login', () => {
  test('AUTH-L01 success returns token + safe user (no password / token hashes)', async () => {
    const u = await newUser();
    const r = await api('POST', '/api/auth/login', { body: { email: u.email, password: u.password } });
    assert.equal(r.status, 200);
    assert.ok(r.body.token);
    assert.equal(r.body.user.email, u.email);
    for (const f of ['password', 'verifyTokenHash', 'resetTokenHash', 'tokenVersion']) assert.ok(!(f in r.body.user), f);
  });

  test('AUTH-L02 email is case-insensitive', async () => {
    const u = await newUser();
    assert.equal((await api('POST', '/api/auth/login', { body: { email: u.email.toUpperCase(), password: u.password } })).status, 200);
  });

  test('AUTH-L03 wrong password and unknown email give the identical 401 message', async () => {
    const u = await newUser();
    const a = await api('POST', '/api/auth/login', { body: { email: u.email, password: 'Wrong!Pass1' } });
    const b = await api('POST', '/api/auth/login', { body: { email: email('ghost'), password: 'Wrong!Pass1' } });
    assert.equal(a.status, 401); assert.equal(b.status, 401);
    assert.equal(a.body.message, b.body.message);
  });

  test('AUTH-L04 missing / invalid fields -> 422', async () => {
    assert.equal((await api('POST', '/api/auth/login', { body: { email: 'x@y.com' } })).status, 422);
    assert.equal((await api('POST', '/api/auth/login', { body: { email: 'bad', password: 'x' } })).status, 422);
    assert.equal((await api('POST', '/api/auth/login', { body: {} })).status, 422);
  });

  test('AUTH-L05 NoSQL/SQL-style payloads are rejected cleanly', async () => {
    const r = await api('POST', '/api/auth/login', { body: { email: { $gt: '' }, password: { $gt: '' } } });
    assert.ok(r.status === 422 || r.status === 401);
    const s = await api('POST', '/api/auth/login', { body: { email: "' OR 1=1 --", password: "' OR 1=1 --" } });
    assert.ok(s.status === 422 || s.status === 401);
  });

  test('AUTH-L06 brute force: the 11th failed attempt from one IP for one email is blocked (429)', async () => {
    const u = await newUser(); const myIp = ip();
    let last;
    for (let i = 0; i < 11; i++) last = await api('POST', '/api/auth/login', { body: { email: u.email, password: 'Wrong!Pass1' }, ip: myIp });
    assert.equal(last.status, 429);
    // a different IP is not affected
    assert.equal((await api('POST', '/api/auth/login', { body: { email: u.email, password: u.password }, ip: ip() })).status, 200);
  });

  test('AUTH-L07 successful logins do not count toward the limit', async () => {
    const u = await newUser(); const myIp = ip();
    for (let i = 0; i < 12; i++) assert.equal((await api('POST', '/api/auth/login', { body: { email: u.email, password: u.password }, ip: myIp })).status, 200);
  });
});

describe('Session / token', () => {
  test('AUTH-S01 GET /me with a valid token returns the user', async () => {
    const u = await newUser();
    const r = await u.get('/api/auth/me');
    assert.equal(r.status, 200);
    assert.equal(r.body.user.email, u.email);
  });

  test('AUTH-S02 no token / malformed header -> 401', async () => {
    assert.equal((await api('GET', '/api/auth/me')).status, 401);
    assert.equal((await api('GET', '/api/auth/me', { headers: { Authorization: 'Token abc' } })).status, 401);
    assert.equal((await api('GET', '/api/auth/me', { token: 'garbage' })).status, 401);
  });

  test('AUTH-S03 token signed with a different secret -> 401', async () => {
    const u = await newUser();
    const bad = jwt.sign({ sub: u.id, tv: 0 }, 'some-other-secret-some-other-secret-123', { algorithm: 'HS256' });
    assert.equal((await api('GET', '/api/auth/me', { token: bad })).status, 401);
  });

  test('AUTH-S04 "alg: none" and HS512 tokens are refused', async () => {
    const u = await newUser();
    const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: u.id, tv: 0 })).toString('base64url')}.`;
    assert.equal((await api('GET', '/api/auth/me', { token: none })).status, 401);
    const hs512 = jwt.sign({ sub: u.id, tv: 0 }, process.env.JWT_SECRET, { algorithm: 'HS512' });
    assert.equal((await api('GET', '/api/auth/me', { token: hs512 })).status, 401);
  });

  test('AUTH-S05 expired token -> 401', async () => {
    const u = await newUser();
    const old = jwt.sign({ sub: u.id, tv: 0 }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: -10 });
    assert.equal((await api('GET', '/api/auth/me', { token: old })).status, 401);
  });

  test('AUTH-S06 token of a user that no longer exists -> 401', async () => {
    const e = email('gone');
    await reg({ email: e });
    const u = await H.models.User.findOne({ where: { email: e } });
    const t = jwt.sign({ sub: u.id, tv: 0 }, process.env.JWT_SECRET, { algorithm: 'HS256' });
    await track(e);
    assert.equal((await api('GET', '/api/auth/me', { token: t })).status, 401);
  });

  test('AUTH-S07 every protected route rejects anonymous requests', async () => {
    const routes = [['GET', '/api/auth/me'], ['PUT', '/api/auth/profile'], ['PUT', '/api/auth/password'], ['DELETE', '/api/auth/account'],
      ['GET', '/api/staff'], ['POST', '/api/staff'], ['PUT', '/api/staff/1'], ['DELETE', '/api/staff/1'],
      ['GET', '/api/customers'], ['POST', '/api/customers'], ['PUT', '/api/customers/1'], ['DELETE', '/api/customers/1'],
      ['GET', '/api/tables'], ['POST', '/api/tables'], ['PUT', '/api/tables/1'], ['DELETE', '/api/tables/1'],
      ['GET', '/api/menu'], ['POST', '/api/menu'], ['PUT', '/api/menu/1'], ['DELETE', '/api/menu/1'],
      ['GET', '/api/orders'], ['POST', '/api/orders'], ['PATCH', '/api/orders/1/status'], ['GET', '/api/dashboard/stats']];
    for (const [m, p] of routes) assert.equal((await api(m, p)).status, 401, `${m} ${p}`);
  });
});

describe('Forgot / reset password', () => {
  test('AUTH-P01 forgot-password answers identically for known and unknown emails (no enumeration)', async () => {
    const u = await newUser();
    const a = await api('POST', '/api/auth/forgot-password', { body: { email: u.email } });
    const b = await api('POST', '/api/auth/forgot-password', { body: { email: email('ghost') } });
    assert.equal(a.status, 200); assert.equal(b.status, 200);
    assert.equal(a.body.message, b.body.message);
    assert.ok(lastMail(u.email, 'reset'));
  });

  test('AUTH-P02 invalid email -> 422', async () => {
    assert.equal((await api('POST', '/api/auth/forgot-password', { body: { email: 'nope' } })).status, 422);
  });

  test('AUTH-P03 reset with a valid token changes the password; old password and old sessions die', async () => {
    const u = await newUser();
    await api('POST', '/api/auth/forgot-password', { body: { email: u.email } });
    const t = lastMail(u.email, 'reset').token;
    const NEW = 'Brand!New9pass';
    assert.equal((await api('POST', '/api/auth/reset-password', { body: { token: t, password: NEW } })).status, 200);
    assert.equal((await api('POST', '/api/auth/login', { body: { email: u.email, password: u.password } })).status, 401);
    assert.equal((await api('POST', '/api/auth/login', { body: { email: u.email, password: NEW } })).status, 200);
    assert.equal((await u.get('/api/auth/me')).status, 401); // token issued before the reset
  });

  test('AUTH-P04 a reset token works only once', async () => {
    const u = await newUser();
    await api('POST', '/api/auth/forgot-password', { body: { email: u.email } });
    const t = lastMail(u.email, 'reset').token;
    await api('POST', '/api/auth/reset-password', { body: { token: t, password: 'Brand!New9pass' } });
    assert.equal((await api('POST', '/api/auth/reset-password', { body: { token: t, password: 'Another!New9pass' } })).status, 400);
  });

  test('AUTH-P05 expired / garbage reset token -> 400', async () => {
    const u = await newUser();
    await api('POST', '/api/auth/forgot-password', { body: { email: u.email } });
    await H.models.User.update({ resetTokenExpires: new Date(Date.now() - 1000) }, { where: { id: u.id } });
    assert.equal((await api('POST', '/api/auth/reset-password', { body: { token: lastMail(u.email, 'reset').token, password: 'Brand!New9pass' } })).status, 400);
    assert.equal((await api('POST', '/api/auth/reset-password', { body: { token: 'garbage', password: 'Brand!New9pass' } })).status, 400);
  });

  test('AUTH-P06 weak new password on reset -> 422 and the token stays usable', async () => {
    const u = await newUser();
    await api('POST', '/api/auth/forgot-password', { body: { email: u.email } });
    const t = lastMail(u.email, 'reset').token;
    assert.equal((await api('POST', '/api/auth/reset-password', { body: { token: t, password: 'weak' } })).status, 422);
    assert.equal((await api('POST', '/api/auth/reset-password', { body: { token: t, password: 'Brand!New9pass' } })).status, 200);
  });

  test('AUTH-P07 forgot-password is limited to 3 per hour per email (4th -> 429), other emails unaffected', async () => {
    const u = await newUser(), other = await newUser();
    let r;
    for (let i = 0; i < 4; i++) r = await api('POST', '/api/auth/forgot-password', { body: { email: u.email } });
    assert.equal(r.status, 429);
    assert.equal((await api('POST', '/api/auth/forgot-password', { body: { email: other.email } })).status, 200);
  });

  test('AUTH-P08 registration is limited to 10 per hour per IP (11th -> 429)', async () => {
    const myIp = ip(); let r;
    for (let i = 0; i < 11; i++) r = await api('POST', '/api/auth/register', { body: {}, ip: myIp });
    assert.equal(r.status, 429);
  });
});

describe('Profile', () => {
  test('AUTH-U01 update name and phone', async () => {
    const u = await newUser(); const p = phone();
    const r = await u.put('/api/auth/profile', { name: 'New Name', phone: p });
    assert.equal(r.status, 200);
    assert.equal(r.body.user.name, 'New Name');
    assert.equal(r.body.user.phone, p);
    assert.equal((await u.get('/api/auth/me')).body.user.name, 'New Name');
  });

  test('AUTH-U02 keeping your own phone number is allowed', async () => {
    const u = await newUser();
    assert.equal((await u.put('/api/auth/profile', { name: 'Same Phone', phone: u.phone })).status, 200);
  });

  test('AUTH-U03 invalid name / phone -> 422, both required', async () => {
    const u = await newUser();
    assert.equal((await u.put('/api/auth/profile', { name: 'X', phone: u.phone })).status, 422);
    assert.equal((await u.put('/api/auth/profile', { name: 'Okay Name', phone: '123' })).status, 422);
    assert.equal((await u.put('/api/auth/profile', {})).status, 422);
  });

  test('AUTH-U04 phone of another login account / own staff / own customer -> 409', async () => {
    const a = await newUser(), b = await newUser();
    const staff = await a.makeStaff(), cust = await a.makeCustomer();
    for (const p of [b.phone, staff.phone, cust.phone]) {
      const r = await a.put('/api/auth/profile', { name: 'Okay Name', phone: p });
      assert.equal(r.status, 409, p);
      assert.ok(r.body.errors.phone);
    }
  });

  test('AUTH-U05 e-mail cannot be changed through the profile endpoint', async () => {
    const u = await newUser();
    await u.put('/api/auth/profile', { name: 'Okay Name', phone: u.phone, email: 'hacker@evil.test' });
    assert.equal((await u.get('/api/auth/me')).body.user.email, u.email);
  });
});

describe('Change password', () => {
  const NEW = 'Changed!Pass7';
  test('AUTH-C01 success returns a fresh token; old token dies; new password logs in', async () => {
    const u = await newUser();
    const r = await u.put('/api/auth/password', { currentPassword: u.password, newPassword: NEW });
    assert.equal(r.status, 200);
    assert.ok(r.body.token);
    assert.equal((await u.get('/api/auth/me')).status, 401);
    assert.equal((await api('GET', '/api/auth/me', { token: r.body.token })).status, 200);
    assert.equal((await api('POST', '/api/auth/login', { body: { email: u.email, password: u.password } })).status, 401);
    assert.equal((await api('POST', '/api/auth/login', { body: { email: u.email, password: NEW } })).status, 200);
  });

  test('AUTH-C02 wrong current password -> 400 on currentPassword', async () => {
    const u = await newUser();
    const r = await u.put('/api/auth/password', { currentPassword: 'Nope!Nope1', newPassword: NEW });
    assert.equal(r.status, 400);
    assert.ok(r.body.errors.currentPassword);
  });

  test('AUTH-C03 new password equal to the current one -> 422', async () => {
    const u = await newUser();
    assert.equal((await u.put('/api/auth/password', { currentPassword: u.password, newPassword: u.password })).status, 422);
  });

  test('AUTH-C04 weak new password / missing fields -> 422', async () => {
    const u = await newUser();
    assert.equal((await u.put('/api/auth/password', { currentPassword: u.password, newPassword: 'weak' })).status, 422);
    assert.equal((await u.put('/api/auth/password', {})).status, 422);
  });

  test('AUTH-C05 limited to 10 attempts per 15 minutes (11th -> 429)', async () => {
    const u = await newUser(); let r;
    for (let i = 0; i < 11; i++) r = await u.put('/api/auth/password', { currentPassword: 'Nope!Nope1', newPassword: NEW });
    assert.equal(r.status, 429);
  });
});

describe('Delete account', () => {
  test('AUTH-D01 password required (422) and must be correct (400)', async () => {
    const u = await newUser();
    assert.equal((await u.del('/api/auth/account', {})).status, 422);
    const r = await u.del('/api/auth/account', { password: 'Nope!Nope1' });
    assert.equal(r.status, 400);
    assert.ok(r.body.errors.password);
    assert.equal((await u.get('/api/auth/me')).status, 200);
  });

  test('AUTH-D02 success removes the account and ALL its data; token and login stop working', async () => {
    const u = await newUser();
    const menu = await u.makeMenu(); const table = await u.makeTable();
    await u.makeStaff(); await u.makeCustomer();
    await u.makeOrder({ type: 'dine_in', tableId: table.id, items: [{ menuItemId: menu.id, quantity: 2 }] });
    const r = await u.del('/api/auth/account', { password: u.password });
    assert.equal(r.status, 200);
    assert.equal((await u.get('/api/auth/me')).status, 401);
    assert.equal((await api('POST', '/api/auth/login', { body: { email: u.email, password: u.password } })).status, 401);
    for (const M of ['Staff', 'Customer', 'RestaurantTable', 'MenuItem', 'Order'])
      assert.equal(await H.models[M].count({ where: { userId: u.id } }), 0, M);
  });

  test('AUTH-D03 deleting one account does not affect another', async () => {
    const a = await newUser(), b = await newUser();
    await b.makeStaff();
    await a.del('/api/auth/account', { password: a.password });
    assert.equal((await b.get('/api/staff')).body.total, 1);
  });

  test('AUTH-D04 the phone number can be re-registered after the account is deleted', async () => {
    const u = await newUser();
    await u.del('/api/auth/account', { password: u.password });
    const e = email('again');
    assert.equal((await reg({ email: e, phone: u.phone })).status, 201);
    await track(e);
  });
});
