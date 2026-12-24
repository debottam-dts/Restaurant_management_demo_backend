const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const { newUser, rnd, phone, email } = H;

let a, b; // two independent restaurants
before(async () => { await H.start(); a = await newUser({ tag: 'a' }); b = await newUser({ tag: 'b' }); });
after(H.stop);

const errs = (r) => Object.keys(r.body.errors || {});

// Behaviour shared by every list/CRUD resource.
function commonSuite(name, path, make, patch) {
  describe(`${name}: common behaviour`, () => {
    test(`${name}-C01 list returns { items, total } for the owner only`, async () => {
      const x = await newUser(); await make(x); await make(x);
      const r = await x.get(path);
      assert.equal(r.status, 200);
      assert.equal(r.body.items.length, 2);
      assert.equal(r.body.total, 2);
      assert.equal((await b.get(path)).body.items.every((i) => i.userId === b.id), true);
    });

    test(`${name}-C02 a new account sees an empty list`, async () => {
      const x = await newUser();
      const r = await x.get(path);
      assert.deepEqual([r.body.items.length, r.body.total], [0, 0]);
    });

    test(`${name}-C03 pagination: limit/offset slice the result, total stays the full count`, async () => {
      const x = await newUser(); for (let i = 0; i < 5; i++) await make(x);
      const p1 = await x.get(`${path}?limit=2&offset=0`), p2 = await x.get(`${path}?limit=2&offset=4`);
      assert.equal(p1.body.items.length, 2); assert.equal(p1.body.total, 5);
      assert.equal(p2.body.items.length, 1);
      const weird = await x.get(`${path}?limit=abc&offset=abc`); // not numbers -> defaults
      assert.equal(weird.status, 200);
      assert.equal(weird.body.items.length, 5);
      assert.equal((await x.get(`${path}?limit=-5`)).body.items.length, 1); // clamped to the minimum of 1
      assert.equal((await x.get(`${path}?limit=99999`)).status, 200);
    });

    test(`${name}-C04 another account cannot update or delete my record (404) and cannot see it`, async () => {
      const item = await make(a);
      assert.equal((await b.put(`${path}/${item.id}`, patch())).status, 404);
      assert.equal((await b.del(`${path}/${item.id}`)).status, 404);
      assert.ok((await a.get(path)).body.items.some((i) => i.id === item.id));
      assert.ok(!(await b.get(path)).body.items.some((i) => i.id === item.id));
    });

    test(`${name}-C05 unknown id -> 404 on update and delete`, async () => {
      assert.equal((await a.put(`${path}/99999999`, patch())).status, 404);
      assert.equal((await a.del(`${path}/99999999`)).status, 404);
    });

    test(`${name}-C06 delete removes the record`, async () => {
      const item = await make(a);
      assert.equal((await a.del(`${path}/${item.id}`)).status, 200);
      assert.ok(!(await a.get(path)).body.items.some((i) => i.id === item.id));
      assert.equal((await a.del(`${path}/${item.id}`)).status, 404);
    });

    test(`${name}-C07 search treats % and _ literally and survives SQL-style text`, async () => {
      const x = await newUser(); await make(x);
      for (const q of ['%', '_', "'; DROP TABLE users;--", '\\', 'a%b']) {
        const r = await x.get(`${path}?q=${encodeURIComponent(q)}`);
        assert.equal(r.status, 200, q);
        assert.equal(r.body.items.length, 0, `wildcard leak for ${q}`);
      }
    });

    test(`${name}-C08 malformed (non-numeric) id never crashes`, async () => {
      const r = await a.put(`${path}/abc`, patch());
      assert.ok(r.status === 404 || r.status === 422);
      assert.ok((await a.del(`${path}/abc`)).status < 500);
    });
  });
}

// ===================================================================== STAFF
const staffBody = (o = {}) => ({ name: 'Ravi Kumar', email: email('st'), phone: phone(), role: 'Chef', dutyStatus: 'on_duty', ...o });
commonSuite('STF', '/api/staff', (u) => u.makeStaff(), () => ({ name: 'Renamed Person' }));

describe('Staff', () => {
  test('STF-01 create with all fields -> 201 and listed', async () => {
    const r = await a.post('/api/staff', staffBody());
    assert.equal(r.status, 201);
    assert.equal(r.body.item.role, 'Chef');
  });

  for (const f of ['name', 'email', 'phone', 'role', 'dutyStatus'])
    test(`STF-02 ${f} is mandatory`, async () => {
      const body = staffBody(); delete body[f];
      const r = await a.post('/api/staff', body);
      assert.equal(r.status, 422);
      assert.ok(errs(r).includes(f));
    });

  const bad = { name: ['R', 'Ravi3', 'x'.repeat(81)], email: ['nope', 'a@b'], phone: ['123', '12345678901', 'abcdefghij'], role: ['Ninja', ''], dutyStatus: ['sleeping', ''] };
  for (const [f, list] of Object.entries(bad)) for (const v of list)
    test(`STF-03 invalid ${f} "${v.slice(0, 12)}" -> 422`, async () => {
      const r = await a.post('/api/staff', staffBody({ [f]: v }));
      assert.equal(r.status, 422);
      assert.ok(errs(r).includes(f));
    });

  test('STF-04 every role and duty status value is accepted', async () => {
    const x = await newUser();
    for (const role of ['Manager', 'Chef', 'Waiter', 'Cashier', 'Host', 'Bartender', 'Cleaner']) assert.equal((await x.post('/api/staff', staffBody({ role }))).status, 201, role);
    for (const dutyStatus of ['on_duty', 'off_duty', 'on_break', 'on_leave']) assert.equal((await x.post('/api/staff', staffBody({ dutyStatus }))).status, 201, dutyStatus);
  });

  test('STF-05 duplicate email in the same restaurant -> 409; other restaurants may reuse it', async () => {
    const e = email('dup'), x = await newUser(), y = await newUser();
    assert.equal((await x.post('/api/staff', staffBody({ email: e }))).status, 201);
    const r = await x.post('/api/staff', staffBody({ email: e }));
    assert.equal(r.status, 409); assert.ok(errs(r).includes('email'));
    assert.equal((await y.post('/api/staff', staffBody({ email: e }))).status, 201);
  });

  test('STF-06 duplicate phone vs staff / customer / owner / other login account -> 409', async () => {
    const x = await newUser(), y = await newUser();
    const s = await x.makeStaff(), c = await x.makeCustomer();
    for (const p of [s.phone, c.phone, x.phone, y.phone]) {
      const r = await x.post('/api/staff', staffBody({ phone: p }));
      assert.equal(r.status, 409, p); assert.ok(errs(r).includes('phone'));
    }
  });

  test('STF-07 phone may be reused by staff of ANOTHER restaurant (not a login account)', async () => {
    const x = await newUser(), y = await newUser();
    const s = await x.makeStaff();
    assert.equal((await y.post('/api/staff', staffBody({ phone: s.phone }))).status, 201);
  });

  test('STF-08 partial update changes only the sent fields', async () => {
    const x = await newUser(); const s = await x.makeStaff({ role: 'Waiter' });
    const r = await x.put(`/api/staff/${s.id}`, { dutyStatus: 'on_leave' });
    assert.equal(r.status, 200);
    assert.equal(r.body.item.dutyStatus, 'on_leave');
    assert.equal(r.body.item.role, 'Waiter');
    assert.equal(r.body.item.name, s.name);
  });

  test('STF-09 update keeping own phone/email is allowed; taking another member\'s -> 409', async () => {
    const x = await newUser(); const s1 = await x.makeStaff(), s2 = await x.makeStaff();
    assert.equal((await x.put(`/api/staff/${s1.id}`, { phone: s1.phone, email: s1.email })).status, 200);
    const r = await x.put(`/api/staff/${s1.id}`, { phone: s2.phone, email: s2.email });
    assert.equal(r.status, 409);
    assert.deepEqual(errs(r).sort(), ['email', 'phone']);
  });

  test('STF-10 update validation (bad role / phone / blank name) -> 422', async () => {
    const x = await newUser(); const s = await x.makeStaff();
    for (const body of [{ role: 'Ninja' }, { phone: '12' }, { name: ' ' }, { dutyStatus: 'zzz' }, { email: 'bad' }])
      assert.equal((await x.put(`/api/staff/${s.id}`, body)).status, 422, JSON.stringify(body));
  });

  test('STF-11 filter by role and duty status, and search by name / email / phone', async () => {
    const x = await newUser();
    const chef = await x.makeStaff({ role: 'Chef', name: 'Zed Alpha', dutyStatus: 'on_duty' });
    await x.makeStaff({ role: 'Waiter', name: 'Yan Beta', dutyStatus: 'off_duty' });
    assert.deepEqual((await x.get('/api/staff?role=Chef')).body.items.map((i) => i.id), [chef.id]);
    assert.equal((await x.get('/api/staff?dutyStatus=off_duty')).body.total, 1);
    assert.equal((await x.get('/api/staff?q=zed')).body.items[0].id, chef.id);
    assert.equal((await x.get(`/api/staff?q=${chef.phone}`)).body.items[0].id, chef.id);
    assert.equal((await x.get(`/api/staff?q=${encodeURIComponent(chef.email.slice(0, 8))}`)).body.items[0].id, chef.id);
  });

  test('STF-12 list is ordered by name (A-Z)', async () => {
    const x = await newUser();
    for (const n of ['Charlie Z', 'Alice Z', 'Bob Zz']) await x.makeStaff({ name: n });
    assert.deepEqual((await x.get('/api/staff')).body.items.map((i) => i.name), ['Alice Z', 'Bob Zz', 'Charlie Z']);
  });

  test('STF-13 unknown extra fields (e.g. userId) are ignored — cannot be assigned to another owner', async () => {
    const x = await newUser();
    const r = await x.post('/api/staff', staffBody({ userId: b.id, id: 999999 }));
    assert.equal(r.status, 201);
    assert.equal(r.body.item.userId, x.id);
    assert.notEqual(r.body.item.id, 999999);
  });
});

// ================================================================= CUSTOMERS
const custBody = (o = {}) => ({ name: 'Priya Singh', phone: phone(), ...o });
commonSuite('CUS', '/api/customers', (u) => u.makeCustomer(), () => ({ name: 'Renamed Person' }));

describe('Customers', () => {
  test('CUS-01 create with name + phone -> 201', async () => {
    const r = await a.post('/api/customers', custBody());
    assert.equal(r.status, 201);
  });

  for (const f of ['name', 'phone'])
    test(`CUS-02 ${f} is mandatory`, async () => {
      const body = custBody(); delete body[f];
      const r = await a.post('/api/customers', body);
      assert.equal(r.status, 422); assert.ok(errs(r).includes(f));
    });

  for (const [f, v] of [['name', 'P'], ['name', 'Pri99'], ['phone', '98765'], ['phone', 'abcdefghij'], ['email', 'nope'], ['notes', 'x'.repeat(301)]])
    test(`CUS-03 invalid ${f} "${v.slice(0, 10)}" -> 422`, async () => {
      const r = await a.post('/api/customers', custBody({ [f]: v }));
      assert.equal(r.status, 422); assert.ok(errs(r).includes(f));
    });

  test('CUS-04 email and notes are optional; blank strings are stored as null', async () => {
    const r = await a.post('/api/customers', custBody({ email: '  ', notes: '' }));
    assert.equal(r.status, 201);
    assert.equal(r.body.item.email, null); assert.equal(r.body.item.notes, null);
    const r2 = await a.post('/api/customers', custBody({ email: email('c'), notes: 'Likes window seat' }));
    assert.equal(r2.body.item.notes, 'Likes window seat');
  });

  test('CUS-05 two customers may share a name if their phones differ', async () => {
    const x = await newUser();
    assert.equal((await x.post('/api/customers', custBody({ name: 'Same Name' }))).status, 201);
    assert.equal((await x.post('/api/customers', custBody({ name: 'Same Name' }))).status, 201);
  });

  test('CUS-06 duplicate phone vs customer / staff / owner / other login account -> 409', async () => {
    const x = await newUser(), y = await newUser();
    const c = await x.makeCustomer(), s = await x.makeStaff();
    for (const p of [c.phone, s.phone, x.phone, y.phone]) {
      const r = await x.post('/api/customers', custBody({ phone: p }));
      assert.equal(r.status, 409, p); assert.ok(errs(r).includes('phone'));
    }
  });

  test('CUS-07 update: own phone ok, another customer\'s phone -> 409, partial update keeps the rest', async () => {
    const x = await newUser(); const c1 = await x.makeCustomer(), c2 = await x.makeCustomer();
    assert.equal((await x.put(`/api/customers/${c1.id}`, { phone: c1.phone })).status, 200);
    assert.equal((await x.put(`/api/customers/${c1.id}`, { phone: c2.phone })).status, 409);
    const r = await x.put(`/api/customers/${c1.id}`, { notes: 'VIP' });
    assert.equal(r.body.item.notes, 'VIP'); assert.equal(r.body.item.name, c1.name);
  });

  test('CUS-08 search by name and by phone; ordered by name', async () => {
    const x = await newUser();
    const c1 = await x.makeCustomer({ name: 'Zorro Test' }); await x.makeCustomer({ name: 'Aaron Test' });
    assert.equal((await x.get('/api/customers?q=zorro')).body.items[0].id, c1.id);
    assert.equal((await x.get(`/api/customers?q=${c1.phone}`)).body.items[0].id, c1.id);
    assert.deepEqual((await x.get('/api/customers')).body.items.map((i) => i.name), ['Aaron Test', 'Zorro Test']);
  });

  test('CUS-09 deleting a customer keeps their past orders (customerId cleared, name kept)', async () => {
    const x = await newUser(); const m = await x.makeMenu(); const c = await x.makeCustomer({ name: 'Leaving Guest' });
    const o = await x.makeOrder({ customerId: c.id, items: [{ menuItemId: m.id, quantity: 1 }] });
    assert.equal(o.customerId, c.id);
    await x.del(`/api/customers/${c.id}`);
    const list = (await x.get('/api/orders')).body.items;
    const kept = list.find((i) => i.id === o.id);
    assert.ok(kept); assert.equal(kept.customerId, null); assert.equal(kept.customerName, 'Leaving Guest');
  });

  test('CUS-10 freed phone number can be reused after the customer is deleted', async () => {
    const x = await newUser(); const c = await x.makeCustomer();
    await x.del(`/api/customers/${c.id}`);
    assert.equal((await x.post('/api/customers', custBody({ phone: c.phone }))).status, 201);
  });
});

// ==================================================================== TABLES
const tableBody = (o = {}) => ({ number: `T${rnd()}`, capacity: 4, section: 'Indoor', shape: 'round', ...o });
commonSuite('TBL', '/api/tables', (u) => u.makeTable(), () => ({ section: 'Patio' }));

describe('Tables', () => {
  test('TBL-01 create -> 201, default status available', async () => {
    const r = await a.post('/api/tables', tableBody());
    assert.equal(r.status, 201); assert.equal(r.body.item.status, 'available');
  });

  for (const f of ['number', 'capacity', 'section', 'shape'])
    test(`TBL-02 ${f} is mandatory`, async () => {
      const body = tableBody(); delete body[f];
      const r = await a.post('/api/tables', body);
      assert.equal(r.status, 422); assert.ok(errs(r).includes(f));
    });

  for (const [f, v] of [['capacity', 0], ['capacity', 51], ['capacity', -3], ['capacity', 'abc'], ['capacity', 2.5], ['shape', 'triangle'], ['status', 'broken'], ['number', 'N'.repeat(21)], ['section', 'S'.repeat(41)], ['number', '   ']])
    test(`TBL-03 invalid ${f} ${JSON.stringify(v).slice(0, 12)} -> 422`, async () => {
      const r = await a.post('/api/tables', tableBody({ [f]: v }));
      assert.equal(r.status, 422); assert.ok(errs(r).includes(f));
    });

  test('TBL-04 capacity boundaries 1 and 50 accepted; all four shapes accepted', async () => {
    const x = await newUser();
    for (const capacity of [1, 50]) assert.equal((await x.post('/api/tables', tableBody({ capacity }))).status, 201);
    for (const shape of ['round', 'square', 'rectangle', 'oval']) assert.equal((await x.post('/api/tables', tableBody({ shape }))).status, 201);
  });

  test('TBL-05 duplicate table number -> 409 within a restaurant, allowed in another', async () => {
    const x = await newUser(), y = await newUser();
    await x.post('/api/tables', tableBody({ number: 'A1' }));
    const r = await x.post('/api/tables', tableBody({ number: 'A1' }));
    assert.equal(r.status, 409); assert.ok(errs(r).includes('number'));
    assert.equal((await y.post('/api/tables', tableBody({ number: 'A1' }))).status, 201);
  });

  test('TBL-06 update number to an existing one -> 409; update own number unchanged OK', async () => {
    const x = await newUser(); const t1 = await x.makeTable({ number: 'B1' }), t2 = await x.makeTable({ number: 'B2' });
    assert.equal((await x.put(`/api/tables/${t2.id}`, { number: 'B1' })).status, 409);
    assert.equal((await x.put(`/api/tables/${t1.id}`, { number: 'B1', capacity: 6 })).status, 200);
  });

  test('TBL-07 manual status change available <-> reserved works on a free table', async () => {
    const x = await newUser(); const t = await x.makeTable();
    assert.equal((await x.put(`/api/tables/${t.id}`, { status: 'reserved' })).body.item.status, 'reserved');
    assert.equal((await x.put(`/api/tables/${t.id}`, { status: 'available' })).body.item.status, 'available');
  });

  test('TBL-08 a table with a running order cannot be freed manually, nor deleted (409)', async () => {
    const x = await newUser(); const t = await x.makeTable(); const m = await x.makeMenu();
    const o = await x.makeOrder({ type: 'dine_in', tableId: t.id, items: [{ menuItemId: m.id, quantity: 1 }] });
    assert.equal((await x.put(`/api/tables/${t.id}`, { status: 'available' })).status, 409);
    assert.equal((await x.put(`/api/tables/${t.id}`, { status: 'reserved' })).status, 409);
    assert.equal((await x.del(`/api/tables/${t.id}`)).status, 409);
    await x.patch(`/api/orders/${o.id}/status`, { status: 'cancelled' });
    assert.equal((await x.del(`/api/tables/${t.id}`)).status, 200);
  });

  test('TBL-09 deleting a table keeps finished orders (tableId cleared)', async () => {
    const x = await newUser(); const t = await x.makeTable(); const m = await x.makeMenu();
    const o = await x.makeOrder({ type: 'dine_in', tableId: t.id, items: [{ menuItemId: m.id, quantity: 1 }] });
    await x.patch(`/api/orders/${o.id}/status`, { status: 'cancelled' });
    await x.del(`/api/tables/${t.id}`);
    const kept = (await x.get('/api/orders')).body.items.find((i) => i.id === o.id);
    assert.ok(kept); assert.equal(kept.tableId, null);
  });

  test('TBL-10 filter by status and section; search by number / section', async () => {
    const x = await newUser();
    const t1 = await x.makeTable({ number: 'FIND1', section: 'Rooftop' }); await x.makeTable({ section: 'Indoor' });
    await x.put(`/api/tables/${t1.id}`, { status: 'reserved' });
    assert.equal((await x.get('/api/tables?status=reserved')).body.total, 1);
    assert.equal((await x.get('/api/tables?section=Rooftop')).body.items[0].id, t1.id);
    assert.equal((await x.get('/api/tables?q=find1')).body.items[0].id, t1.id);
    assert.equal((await x.get('/api/tables?q=roof')).body.items[0].id, t1.id);
  });
});

// ======================================================================= MENU
const menuBody = (o = {}) => ({ name: `Dish ${rnd()}`, category: 'Mains', price: 120, makingCost: 50, ...o });
commonSuite('MNU', '/api/menu', (u) => u.makeMenu(), () => ({ category: 'Starters' }));

describe('Menu', () => {
  test('MNU-01 create -> 201 with defaults (veg, available)', async () => {
    const r = await a.post('/api/menu', menuBody());
    assert.equal(r.status, 201);
    assert.equal(r.body.item.isVeg, true); assert.equal(r.body.item.isAvailable, true);
    assert.equal(Number(r.body.item.price), 120);
  });

  for (const f of ['name', 'category', 'price', 'makingCost'])
    test(`MNU-02 ${f} is mandatory`, async () => {
      const body = menuBody(); delete body[f];
      const r = await a.post('/api/menu', body);
      assert.equal(r.status, 422); assert.ok(errs(r).includes(f));
    });

  const bad = [['name', 'X'], ['name', 'x'.repeat(101)], ['category', 'C'], ['price', 0], ['price', -5], ['price', 100001], ['price', 'free'], ['makingCost', -1], ['makingCost', 100001], ['makingCost', 'abc'],
    ['description', 'd'.repeat(501)], ['prepTime', 0], ['prepTime', 241], ['prepTime', 'soon'], ['imageUrl', 'ftp://x.com/a.png'], ['imageUrl', 'javascript:alert(1)'], ['imageUrl', 'not a url'], ['isVeg', 'maybe'], ['isAvailable', 'perhaps']];
  for (const [f, v] of bad)
    test(`MNU-03 invalid ${f} ${JSON.stringify(v).slice(0, 14)} -> 422`, async () => {
      const r = await a.post('/api/menu', menuBody({ [f]: v }));
      assert.equal(r.status, 422); assert.ok(errs(r).includes(f), JSON.stringify(r.body));
    });

  test('MNU-03b prepTime may be omitted or null (optional)', async () => {
    assert.equal((await a.post('/api/menu', menuBody({ prepTime: null }))).status, 201);
    assert.equal((await a.post('/api/menu', menuBody())).status, 201);
  });

  test('MNU-04 boundary values accepted: price 0.01, makingCost 0, prepTime 1 / 240, https image', async () => {
    const x = await newUser();
    assert.equal((await x.post('/api/menu', menuBody({ price: 0.01, makingCost: 0 }))).status, 201);
    assert.equal((await x.post('/api/menu', menuBody({ prepTime: 1 }))).status, 201);
    assert.equal((await x.post('/api/menu', menuBody({ prepTime: 240, imageUrl: 'https://example.com/a.jpg', description: 'Tasty' }))).status, 201);
  });

  test('MNU-05 numeric strings are coerced ("12.5" -> 12.50)', async () => {
    const r = await a.post('/api/menu', menuBody({ price: '12.5', makingCost: '3' }));
    assert.equal(r.status, 201); assert.equal(Number(r.body.item.price), 12.5);
  });

  test('MNU-06 duplicate name -> 409 in one restaurant, allowed in another', async () => {
    const x = await newUser(), y = await newUser();
    await x.post('/api/menu', menuBody({ name: 'Paneer Tikka' }));
    const r = await x.post('/api/menu', menuBody({ name: 'Paneer Tikka' }));
    assert.equal(r.status, 409); assert.ok(errs(r).includes('name'));
    assert.equal((await y.post('/api/menu', menuBody({ name: 'Paneer Tikka' }))).status, 201);
  });

  test('MNU-07 toggling availability and veg flag via update', async () => {
    const x = await newUser(); const m = await x.makeMenu();
    const r = await x.put(`/api/menu/${m.id}`, { isAvailable: false, isVeg: false });
    assert.equal(r.body.item.isAvailable, false); assert.equal(r.body.item.isVeg, false);
  });

  test('MNU-08 on edit, makingCost cannot be cleared (null) but may be changed', async () => {
    const x = await newUser(); const m = await x.makeMenu({ makingCost: 40 });
    assert.equal((await x.put(`/api/menu/${m.id}`, { makingCost: null })).status, 422);
    assert.equal(Number((await x.put(`/api/menu/${m.id}`, { makingCost: 45 })).body.item.makingCost), 45);
  });

  test('MNU-09 changing price/name does not rewrite past orders', async () => {
    const x = await newUser(); const m = await x.makeMenu({ name: 'Old Name', price: 100, makingCost: 30 });
    const o = await x.makeOrder({ items: [{ menuItemId: m.id, quantity: 2 }] });
    await x.put(`/api/menu/${m.id}`, { name: 'New Name', price: 999, makingCost: 500 });
    const kept = (await x.get('/api/orders')).body.items.find((i) => i.id === o.id);
    assert.equal(kept.items[0].name, 'Old Name'); assert.equal(Number(kept.items[0].price), 100); assert.equal(Number(kept.total), 200);
  });

  test('MNU-10 deleting a menu item keeps old orders readable', async () => {
    const x = await newUser(); const m = await x.makeMenu({ name: 'Gone Dish' });
    const o = await x.makeOrder({ items: [{ menuItemId: m.id, quantity: 1 }] });
    assert.equal((await x.del(`/api/menu/${m.id}`)).status, 200);
    const kept = (await x.get('/api/orders')).body.items.find((i) => i.id === o.id);
    assert.equal(kept.items[0].name, 'Gone Dish');
  });

  test('MNU-11 filter by category; search by name / description / category', async () => {
    const x = await newUser();
    const m1 = await x.makeMenu({ name: 'Biryani', category: 'Rice', description: 'Hyderabadi style' }); await x.makeMenu({ category: 'Drinks' });
    assert.deepEqual((await x.get('/api/menu?category=Rice')).body.items.map((i) => i.id), [m1.id]);
    assert.equal((await x.get('/api/menu?q=hyderabadi')).body.items[0].id, m1.id);
    assert.equal((await x.get('/api/menu?q=biry')).body.items[0].id, m1.id);
    assert.equal((await x.get('/api/menu?q=rice')).body.items[0].id, m1.id);
  });

  test('MNU-12 list ordered by category then name', async () => {
    const x = await newUser();
    await x.makeMenu({ name: 'B dish', category: 'Zeta' }); await x.makeMenu({ name: 'A dish', category: 'Zeta' }); await x.makeMenu({ name: 'Z dish', category: 'Alpha' });
    assert.deepEqual((await x.get('/api/menu')).body.items.map((i) => i.name), ['Z dish', 'A dish', 'B dish']);
  });
});

// ========================================================== CROSS-MODULE PHONES
describe('Mobile-number uniqueness matrix', () => {
  test('PHN-01 a number used by one login account is refused everywhere in the system', async () => {
    const owner = await newUser(); const other = await newUser();
    assert.equal((await other.post('/api/customers', custBody({ phone: owner.phone }))).status, 409);
    assert.equal((await other.post('/api/staff', staffBody({ phone: owner.phone }))).status, 409);
  });

  test('PHN-02 customers/staff of different restaurants may share a number (only login accounts are global)', async () => {
    const x = await newUser(), y = await newUser(); const p = phone();
    assert.equal((await x.post('/api/customers', custBody({ phone: p }))).status, 201);
    assert.equal((await y.post('/api/customers', custBody({ phone: p }))).status, 201);
  });

  test('PHN-03 a number cannot be both customer and staff in one restaurant (either order)', async () => {
    const x = await newUser(); const p = phone(), q = phone();
    await x.post('/api/customers', custBody({ phone: p }));
    assert.equal((await x.post('/api/staff', staffBody({ phone: p }))).status, 409);
    await x.post('/api/staff', staffBody({ phone: q }));
    assert.equal((await x.post('/api/customers', custBody({ phone: q }))).status, 409);
  });

  test('PHN-04 registering with a number that a customer/staff holds is allowed only across restaurants', async () => {
    const x = await newUser(); const c = await x.makeCustomer();
    const e = email('reg');
    const r = await H.api('POST', '/api/auth/register', { body: { name: 'New Owner', email: e, phone: c.phone, password: H.PASSWORD } });
    assert.equal(r.status, 201); // not a login-account clash
    await H.models.User.destroy({ where: { email: e } });
  });
});
