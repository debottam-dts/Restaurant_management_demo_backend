const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const { newUser, phone } = H;

let a, b;
before(async () => { await H.start(); a = await newUser({ tag: 'a' }); b = await newUser({ tag: 'b' }); });
after(H.stop);

const errs = (r) => Object.keys(r.body.errors || {});
const line = (m, quantity = 1) => ({ menuItemId: m.id, quantity });
const status = (u, id, s) => u.patch(`/api/orders/${id}/status`, { status: s });
const tableOf = async (u, id) => (await u.get('/api/tables')).body.items.find((t) => t.id === id);

describe('Create order', () => {
  test('ORD-01 takeaway order: 201, status taken, total = sum(price x qty), lines snapshot name/price/cost', async () => {
    const m1 = await a.makeMenu({ name: `Snap ${H.rnd()}`, price: 120.5, makingCost: 50 }), m2 = await a.makeMenu({ price: 80, makingCost: 20 });
    const r = await a.post('/api/orders', { type: 'takeaway', customerName: 'Walk In', notes: 'No onions', items: [line(m1, 2), line(m2, 3)] });
    assert.equal(r.status, 201);
    const o = r.body.item;
    assert.equal(o.status, 'taken'); assert.equal(o.type, 'takeaway'); assert.equal(o.tableId, null);
    assert.equal(Number(o.total), 120.5 * 2 + 80 * 3);
    assert.equal(o.notes, 'No onions'); assert.equal(o.customerName, 'Walk In');
    assert.equal(o.items.length, 2);
    const l1 = o.items.find((i) => i.menuItemId === m1.id);
    assert.equal(l1.name, m1.name); assert.equal(Number(l1.price), 120.5); assert.equal(Number(l1.makingCost), 50); assert.equal(l1.quantity, 2);
  });

  test('ORD-02 dine-in order occupies the table', async () => {
    const t = await a.makeTable(); const m = await a.makeMenu();
    const r = await a.post('/api/orders', { type: 'dine_in', tableId: t.id, items: [line(m)] });
    assert.equal(r.status, 201); assert.equal(r.body.item.table.id, t.id);
    assert.equal((await tableOf(a, t.id)).status, 'occupied');
  });

  test('ORD-03 dine-in without a table -> 422; takeaway ignores tableId', async () => {
    const m = await a.makeMenu(); const t = await a.makeTable();
    const r = await a.post('/api/orders', { type: 'dine_in', items: [line(m)] });
    assert.equal(r.status, 422); assert.ok(errs(r).includes('tableId'));
    const ok = await a.post('/api/orders', { type: 'takeaway', tableId: t.id, items: [line(m)] });
    assert.equal(ok.status, 201); assert.equal(ok.body.item.tableId, null);
    assert.equal((await tableOf(a, t.id)).status, 'available');
  });

  test('ORD-04 occupied table -> 409; reserved table can still be seated', async () => {
    const t = await a.makeTable(); const m = await a.makeMenu();
    await a.post('/api/orders', { type: 'dine_in', tableId: t.id, items: [line(m)] });
    const r = await a.post('/api/orders', { type: 'dine_in', tableId: t.id, items: [line(m)] });
    assert.equal(r.status, 409); assert.ok(errs(r).includes('tableId'));
    const t2 = await a.makeTable(); await a.put(`/api/tables/${t2.id}`, { status: 'reserved' });
    assert.equal((await a.post('/api/orders', { type: 'dine_in', tableId: t2.id, items: [line(m)] })).status, 201);
  });

  test('ORD-05 validation: type, items, quantity bounds, notes length', async () => {
    const m = await a.makeMenu();
    const cases = [
      [{ type: 'delivery', items: [line(m)] }, 'type'],
      [{ items: [line(m)] }, 'type'],
      [{ type: 'takeaway', items: [] }, 'items'],
      [{ type: 'takeaway' }, 'items'],
      [{ type: 'takeaway', items: [line(m, 0)] }, 'items[0].quantity'],
      [{ type: 'takeaway', items: [line(m, 51)] }, 'items[0].quantity'],
      [{ type: 'takeaway', items: [line(m, 1.5)] }, 'items[0].quantity'],
      [{ type: 'takeaway', items: [{ menuItemId: 'abc', quantity: 1 }] }, 'items[0].menuItemId'],
      [{ type: 'takeaway', items: [line(m)], notes: 'n'.repeat(301) }, 'notes'],
      [{ type: 'takeaway', items: [line(m)], customerName: 'c'.repeat(81) }, 'customerName'],
      [{ type: 'takeaway', items: Array.from({ length: 51 }, () => line(m)) }, 'items'],
    ];
    for (const [body, field] of cases) {
      const r = await a.post('/api/orders', body);
      assert.equal(r.status, 422, JSON.stringify(body).slice(0, 80));
      assert.ok(errs(r).includes(field), `${field} not in ${JSON.stringify(r.body.errors)}`);
    }
  });

  test('ORD-06 quantity boundaries 1 and 50 accepted', async () => {
    const m = await a.makeMenu();
    assert.equal((await a.post('/api/orders', { type: 'takeaway', items: [line(m, 1)] })).status, 201);
    assert.equal((await a.post('/api/orders', { type: 'takeaway', items: [line(m, 50)] })).status, 201);
  });

  test('ORD-07 the same item listed twice is merged into one line', async () => {
    const m = await a.makeMenu({ price: 10 });
    const r = await a.post('/api/orders', { type: 'takeaway', items: [line(m, 2), line(m, 3)] });
    assert.equal(r.body.item.items.length, 1); assert.equal(r.body.item.items[0].quantity, 5); assert.equal(Number(r.body.item.total), 50);
  });

  test('ORD-08 unavailable menu item -> 422 and nothing is created', async () => {
    const m = await a.makeMenu(); await a.put(`/api/menu/${m.id}`, { isAvailable: false });
    const before = (await a.get('/api/orders')).body.total;
    const r = await a.post('/api/orders', { type: 'takeaway', items: [line(m)] });
    assert.equal(r.status, 422); assert.ok(errs(r).includes('items'));
    assert.equal((await a.get('/api/orders')).body.total, before);
  });

  test('ORD-09 non-existent / deleted menu item -> 422', async () => {
    const m = await a.makeMenu(); await a.del(`/api/menu/${m.id}`);
    assert.equal((await a.post('/api/orders', { type: 'takeaway', items: [line(m)] })).status, 422);
    assert.equal((await a.post('/api/orders', { type: 'takeaway', items: [{ menuItemId: 99999999, quantity: 1 }] })).status, 422);
  });

  test('ORD-10 another restaurant\'s menu item / table / customer cannot be used (422)', async () => {
    const m = await b.makeMenu(), t = await b.makeTable(), c = await b.makeCustomer();
    const mine = await a.makeMenu();
    assert.equal((await a.post('/api/orders', { type: 'takeaway', items: [line(m)] })).status, 422);
    assert.equal((await a.post('/api/orders', { type: 'dine_in', tableId: t.id, items: [line(mine)] })).status, 422);
    assert.equal((await a.post('/api/orders', { type: 'takeaway', customerId: c.id, items: [line(mine)] })).status, 422);
    assert.equal((await tableOf(b, t.id)).status, 'available');
  });

  test('ORD-11 a failed order leaves the table untouched', async () => {
    const t = await a.makeTable(); const m = await a.makeMenu();
    await a.post('/api/orders', { type: 'dine_in', tableId: t.id, items: [line(m, 0)] });
    assert.equal((await tableOf(a, t.id)).status, 'available');
  });

  test('ORD-12 client cannot set total, status, userId or id', async () => {
    const m = await a.makeMenu({ price: 100 });
    const r = await a.post('/api/orders', { type: 'takeaway', items: [line(m)], total: 1, status: 'completed', userId: b.id, id: 123456 });
    assert.equal(r.status, 201);
    assert.equal(Number(r.body.item.total), 100); assert.equal(r.body.item.status, 'taken'); assert.equal(r.body.item.userId, a.id); assert.notEqual(r.body.item.id, 123456);
  });
});

describe('Customer linking', () => {
  test('ORD-C01 customerId links the order and takes the saved name', async () => {
    const x = await newUser(); const m = await x.makeMenu(); const c = await x.makeCustomer({ name: 'Saved Guest' });
    const r = await x.post('/api/orders', { type: 'takeaway', customerId: c.id, customerName: 'ignored text', items: [line(m)] });
    assert.equal(r.body.item.customerId, c.id); assert.equal(r.body.item.customerName, 'Saved Guest');
    assert.equal(r.body.item.customer.phone, c.phone);
  });

  test('ORD-C02 typed name auto-links when exactly one customer has it', async () => {
    const x = await newUser(); const m = await x.makeMenu(); const c = await x.makeCustomer({ name: 'Unique Person' });
    const r = await x.post('/api/orders', { type: 'takeaway', customerName: 'Unique Person', items: [line(m)] });
    assert.equal(r.body.item.customerId, c.id);
  });

  test('ORD-C03 typed name shared by several customers is NOT auto-linked', async () => {
    const x = await newUser(); const m = await x.makeMenu();
    await x.makeCustomer({ name: 'Twin Name' }); await x.makeCustomer({ name: 'Twin Name' });
    const r = await x.post('/api/orders', { type: 'takeaway', customerName: 'Twin Name', items: [line(m)] });
    assert.equal(r.body.item.customerId, null); assert.equal(r.body.item.customerName, 'Twin Name');
  });

  test('ORD-C04 an unknown typed name is kept as plain text; no customer at all is fine', async () => {
    const x = await newUser(); const m = await x.makeMenu();
    const r = await x.post('/api/orders', { type: 'takeaway', customerName: 'Nobody Known', items: [line(m)] });
    assert.equal(r.body.item.customerId, null); assert.equal(r.body.item.customerName, 'Nobody Known');
    const r2 = await x.post('/api/orders', { type: 'takeaway', items: [line(m)] });
    assert.equal(r2.status, 201); assert.equal(r2.body.item.customerName, null);
  });

  test('ORD-C05 unknown customerId -> 422', async () => {
    const m = await a.makeMenu();
    assert.equal((await a.post('/api/orders', { type: 'takeaway', customerId: 99999999, items: [line(m)] })).status, 422);
  });
});

describe('Order status workflow', () => {
  const allowed = { taken: ['served', 'cancelled'], served: ['completed', 'cancelled'], completed: [], cancelled: [] };
  const driveTo = async (u, id, target) => {
    const path = { taken: [], served: ['served'], completed: ['served', 'completed'], cancelled: ['cancelled'] }[target];
    for (const s of path) assert.equal((await status(u, id, s)).status, 200);
  };

  for (const [from, tos] of Object.entries(allowed))
    for (const to of ['taken', 'served', 'completed', 'cancelled']) {
      const ok = tos.includes(to);
      test(`ORD-W ${from} -> ${to} is ${ok ? 'allowed' : 'rejected (409)'}`, async () => {
        const m = await a.makeMenu(); const o = await a.makeOrder({ items: [line(m)] });
        await driveTo(a, o.id, from);
        const r = await status(a, o.id, to);
        assert.equal(r.status, ok ? 200 : 409);
        if (ok) assert.equal(r.body.item.status, to);
      });
    }

  test('ORD-W20 invalid / missing status value -> 422', async () => {
    const m = await a.makeMenu(); const o = await a.makeOrder({ items: [line(m)] });
    assert.equal((await status(a, o.id, 'shipped')).status, 422);
    assert.equal((await a.patch(`/api/orders/${o.id}/status`, {})).status, 422);
  });

  test('ORD-W21 unknown order -> 404; another restaurant\'s order -> 404 and unchanged', async () => {
    assert.equal((await status(a, 99999999, 'served')).status, 404);
    const m = await a.makeMenu(); const o = await a.makeOrder({ items: [line(m)] });
    assert.equal((await status(b, o.id, 'cancelled')).status, 404);
    assert.equal((await a.get('/api/orders')).body.items.find((i) => i.id === o.id).status, 'taken');
  });

  test('ORD-W22 table is freed when the order is completed or cancelled, not before', async () => {
    const m = await a.makeMenu();
    for (const final of ['completed', 'cancelled']) {
      const t = await a.makeTable(); const o = await a.makeOrder({ type: 'dine_in', tableId: t.id, items: [line(m)] });
      assert.equal((await tableOf(a, t.id)).status, 'occupied');
      await status(a, o.id, 'served');
      assert.equal((await tableOf(a, t.id)).status, 'occupied');
      await status(a, o.id, final === 'completed' ? 'completed' : 'cancelled');
      assert.equal((await tableOf(a, t.id)).status, 'available', final);
    }
  });

  test('ORD-W23 a table can be reused after its order finishes', async () => {
    const t = await a.makeTable(); const m = await a.makeMenu();
    const o = await a.makeOrder({ type: 'dine_in', tableId: t.id, items: [line(m)] });
    await status(a, o.id, 'cancelled');
    assert.equal((await a.post('/api/orders', { type: 'dine_in', tableId: t.id, items: [line(m)] })).status, 201);
  });

  test('ORD-W24 takeaway orders never touch table state', async () => {
    const t = await a.makeTable(); await a.put(`/api/tables/${t.id}`, { status: 'reserved' });
    const m = await a.makeMenu(); const o = await a.makeOrder({ items: [line(m)] });
    await status(a, o.id, 'cancelled');
    assert.equal((await tableOf(a, t.id)).status, 'reserved');
  });
});

describe('Concurrency', () => {
  test('ORD-X01 five simultaneous dine-in orders for one table: exactly one wins', async () => {
    const x = await newUser(); const t = await x.makeTable(); const m = await x.makeMenu();
    const rs = await Promise.all(Array.from({ length: 5 }, () => x.post('/api/orders', { type: 'dine_in', tableId: t.id, items: [line(m)] })));
    assert.equal(rs.filter((r) => r.status === 201).length, 1);
    assert.equal(rs.filter((r) => r.status === 409).length, 4);
    assert.equal((await x.get('/api/orders')).body.total, 1);
  });

  test('ORD-X02 four simultaneous status changes on one order: exactly one succeeds', async () => {
    const x = await newUser(); const m = await x.makeMenu(); const o = await x.makeOrder({ items: [line(m)] });
    const rs = await Promise.all(Array.from({ length: 4 }, () => status(x, o.id, 'served')));
    assert.equal(rs.filter((r) => r.status === 200).length, 1);
    assert.equal(rs.filter((r) => r.status === 409).length, 3);
  });
});

describe('List, search and filters', () => {
  let x, o1, o2, o3;
  before(async () => {
    x = await newUser(); const m = await x.makeMenu();
    o1 = await x.makeOrder({ customerName: 'Alice Wonder', items: [line(m)] });
    o2 = await x.makeOrder({ customerName: 'Bob Builder', items: [line(m)] });
    o3 = await x.makeOrder({ customerName: 'Carol Singer', items: [line(m)] });
    await status(x, o2.id, 'served'); await status(x, o3.id, 'cancelled');
  });

  test('ORD-L01 newest first, returns { items, total } with items and table/customer included', async () => {
    const r = await x.get('/api/orders');
    assert.deepEqual(r.body.items.map((i) => i.id), [o3.id, o2.id, o1.id]);
    assert.equal(r.body.total, 3);
    assert.ok(Array.isArray(r.body.items[0].items));
  });

  test('ORD-L02 filter by status; an invalid status is ignored', async () => {
    assert.deepEqual((await x.get('/api/orders?status=served')).body.items.map((i) => i.id), [o2.id]);
    assert.deepEqual((await x.get('/api/orders?status=cancelled')).body.items.map((i) => i.id), [o3.id]);
    assert.equal((await x.get('/api/orders?status=bogus')).body.total, 3);
  });

  test('ORD-L03 search by customer name (partial, case-insensitive)', async () => {
    assert.deepEqual((await x.get('/api/orders?q=wonder')).body.items.map((i) => i.id), [o1.id]);
    assert.equal((await x.get('/api/orders?q=zzzz')).body.total, 0);
  });

  test('ORD-L04 search by order number: "12", "#12", "#0012" styles', async () => {
    for (const q of [String(o1.id), `#${o1.id}`, `#${String(o1.id).padStart(4, '0')}`])
      assert.ok((await x.get(`/api/orders?q=${encodeURIComponent(q)}`)).body.items.some((i) => i.id === o1.id), q);
  });

  test('ORD-L05 date filter: today includes, a past day excludes, bad dates -> 422', async () => {
    const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
    assert.equal((await x.get(`/api/orders?from=${day(-1)}&to=${day(1)}&tz=0`)).body.total, 3);
    assert.equal((await x.get(`/api/orders?from=${day(-30)}&to=${day(-20)}&tz=0`)).body.total, 0);
    assert.equal((await x.get('/api/orders?from=2000-01-01&to=2000-01-02')).body.total, 0);
    for (const q of ['from=2026-02-30', 'from=abc', 'from=2026-05-10&to=2026-05-01', 'from=2020-01-01&to=2024-01-01'])
      assert.equal((await x.get(`/api/orders?${q}`)).status, 422, q);
  });

  test('ORD-L06 pagination: limit/offset and stable total', async () => {
    const p = await x.get('/api/orders?limit=2&offset=1');
    assert.equal(p.body.items.length, 2); assert.equal(p.body.total, 3);
    assert.deepEqual(p.body.items.map((i) => i.id), [o2.id, o1.id]);
  });

  test('ORD-L07 wildcard characters in search are literal', async () => {
    assert.equal((await x.get('/api/orders?q=%25')).body.total, 0);
    assert.equal((await x.get('/api/orders?q=_')).body.total, 0);
  });

  test('ORD-L08 an owner never sees another owner\'s orders', async () => {
    const y = await newUser();
    assert.equal((await y.get('/api/orders')).body.total, 0);
    assert.equal((await y.get(`/api/orders?q=${o1.id}`)).body.items.length, 0);
  });
});
