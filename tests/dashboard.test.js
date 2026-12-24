const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const { newUser } = H;

before(H.start);
after(H.stop);

const line = (m, quantity = 1) => ({ menuItemId: m.id, quantity });
const setDate = (id, iso) => H.sequelize.query('UPDATE orders SET createdAt = :d WHERE id = :id', { replacements: { d: iso.slice(0, 19).replace('T', ' '), id } });
const stats = (u, q) => u.get(`/api/dashboard/stats?${q}`);

describe('Dashboard statistics', () => {
  let x, A, B, oldStats;
  const DAY = '2025-03-10';

  before(async () => {
    x = await newUser();
    A = await x.makeMenu({ name: 'Dish A', price: 100, makingCost: 40 });
    B = await x.makeMenu({ name: 'Dish B', price: 50, makingCost: 10 });
    await H.models.MenuItem.update({ makingCost: null }, { where: { id: B.id } }); // legacy item with unknown cost
    const mk = (items, final) => x.makeOrder({ items }).then(async (o) => {
      for (const s of final) assert.equal((await x.patch(`/api/orders/${o.id}/status`, { status: s })).status, 200);
      await setDate(o.id, `${DAY}T10:00:00Z`);
      return o;
    });
    await mk([line(A, 2)], ['served', 'completed']);   // revenue 200, cost 80
    await mk([line(B, 1)], ['served', 'completed']);   // revenue 50, cost unknown
    await mk([line(A, 1)], ['cancelled']);
    await mk([line(A, 1)], []);                        // taken
    await mk([line(B, 2)], ['served']);                // served
    await x.makeStaff({ dutyStatus: 'on_duty' }); await x.makeStaff({ dutyStatus: 'on_duty' }); await x.makeStaff({ dutyStatus: 'on_break' }); await x.makeStaff({ dutyStatus: 'off_duty' }); await x.makeStaff({ dutyStatus: 'on_leave' });
    const t1 = await x.makeTable(); await x.makeTable(); const t3 = await x.makeTable();
    await x.put(`/api/tables/${t3.id}`, { status: 'reserved' });
    await x.makeOrder({ type: 'dine_in', tableId: t1.id, items: [line(A)] }); // occupied now, dated today
    oldStats = (await stats(x, `from=${DAY}&to=${DAY}&tz=0`)).body;
  });

  test('DSH-01 order counts by status for the chosen day', () => {
    assert.equal(oldStats.orders.count, 5);
    assert.deepEqual(oldStats.orders.byStatus, { taken: 1, served: 1, completed: 2, cancelled: 1 });
    assert.equal(oldStats.orders.activeInRange, 2);
  });

  test('DSH-02 revenue counts only completed orders', () => assert.equal(oldStats.orders.revenue, 250));

  test('DSH-03 profit = (price - making cost) of completed lines with a known cost; unknown-cost revenue is reported separately', () => {
    const p = oldStats.orders.profit;
    assert.equal(p.amount, 120); assert.equal(p.costedRevenue, 200); assert.equal(p.uncostedRevenue, 50);
    assert.equal(p.margin, 60);
  });

  test('DSH-04 profit uses the cost saved with the order, not the menu item\'s current cost', async () => {
    await H.models.MenuItem.update({ makingCost: 99 }, { where: { id: A.id } });
    assert.equal((await stats(x, `from=${DAY}&to=${DAY}&tz=0`)).body.orders.profit.amount, 120);
  });

  test('DSH-05 active-now counts taken + served orders of ANY date', () => {
    assert.equal(oldStats.orders.activeNow, 3); // old taken + old served + today\'s dine-in
  });

  test('DSH-06 top items exclude cancelled orders and are sorted by quantity', () => {
    const top = Object.fromEntries(oldStats.topItems.map((i) => [i.name, i.qty]));
    assert.deepEqual(top, { 'Dish A': 3, 'Dish B': 3 }); // A: 2+1 (cancelled 1 excluded), B: 1+2
    for (let i = 1; i < oldStats.topItems.length; i++) assert.ok(oldStats.topItems[i - 1].qty >= oldStats.topItems[i].qty);
  });

  test('DSH-07 staff, table and menu snapshots', () => {
    assert.deepEqual(oldStats.staff, { total: 5, onDuty: 2, onBreak: 1, offDuty: 1, onLeave: 1 });
    assert.deepEqual(oldStats.tables, { total: 3, available: 1, occupied: 1, reserved: 1 });
    assert.deepEqual(oldStats.menu, { total: 2, available: 2 });
  });

  test('DSH-08 recent orders: newest first, at most 6, with items', async () => {
    const r = (await stats(x, `from=${DAY}&to=${DAY}&tz=0`)).body.recentOrders;
    assert.equal(r.length, 5);
    assert.ok(r.every((o) => Array.isArray(o.items) && o.items.length));
    const wide = (await stats(x, 'from=2025-03-01&to=2025-12-31&tz=0')).body.recentOrders;
    assert.ok(wide.length <= 6);
  });

  test('DSH-09 a day with no orders gives zeros and a null margin', async () => {
    const e = (await stats(x, 'from=2024-01-01&to=2024-01-01&tz=0')).body;
    assert.equal(e.orders.count, 0); assert.equal(e.orders.revenue, 0); assert.equal(e.orders.profit.amount, 0); assert.equal(e.orders.profit.margin, null);
    assert.deepEqual(e.topItems, []); assert.deepEqual(e.recentOrders, []);
  });

  test('DSH-10 a multi-day range includes every day; single date works with "to" omitted', async () => {
    assert.equal((await stats(x, 'from=2025-03-09&to=2025-03-11&tz=0')).body.orders.count, 5);
    assert.equal((await stats(x, `from=${DAY}&tz=0`)).body.orders.count, 5);
    assert.equal((await stats(x, 'from=2025-03-11&to=2025-03-12&tz=0')).body.orders.count, 0);
  });

  test('DSH-11 time zone: an order at 20:00 UTC belongs to the NEXT day for IST (tz=-330)', async () => {
    const y = await newUser(); const m = await y.makeMenu(); const o = await y.makeOrder({ items: [line(m)] });
    await setDate(o.id, '2025-03-10T20:00:00Z');
    assert.equal((await stats(y, 'from=2025-03-10&to=2025-03-10&tz=0')).body.orders.count, 1);
    assert.equal((await stats(y, 'from=2025-03-10&to=2025-03-10&tz=-330')).body.orders.count, 0);
    assert.equal((await stats(y, 'from=2025-03-11&to=2025-03-11&tz=-330')).body.orders.count, 1);
    assert.equal((await stats(y, 'from=2025-03-10&to=2025-03-10&tz=300')).body.orders.count, 1); // US-style zone
  });

  test('DSH-12 date validation -> 422', async () => {
    for (const q of ['', 'from=2025-02-30', 'from=abc&to=def', 'from=2025-03-10&to=2025-03-01', 'from=2023-01-01&to=2025-01-01', 'to=2025-03-01'.replace('to', 'from') + '&to=nope'])
      assert.equal((await stats(x, q)).status, 422, q);
  });

  test('DSH-13 an absurd tz value is ignored instead of crashing', async () => {
    assert.equal((await stats(x, `from=${DAY}&to=${DAY}&tz=999999`)).status, 200);
    assert.equal((await stats(x, `from=${DAY}&to=${DAY}&tz=abc`)).status, 200);
  });

  test('DSH-14 last7Days has 7 consecutive entries ending today, each with orders / revenue / profit', async () => {
    const y = await newUser(); const m = await y.makeMenu({ price: 100, makingCost: 25 });
    const o = await y.makeOrder({ items: [line(m, 2)] });
    await y.patch(`/api/orders/${o.id}/status`, { status: 'served' }); await y.patch(`/api/orders/${o.id}/status`, { status: 'completed' });
    await y.makeOrder({ items: [line(m)] }); // active, today
    const s = (await stats(y, 'from=2025-01-01&to=2025-01-01&tz=0')).body;
    assert.equal(s.last7Days.length, 7);
    const today = new Date().toISOString().slice(0, 10);
    assert.equal(s.last7Days[6].key, today);
    for (let i = 1; i < 7; i++) assert.equal(Date.parse(s.last7Days[i].key) - Date.parse(s.last7Days[i - 1].key), 864e5);
    assert.deepEqual([s.last7Days[6].orders, s.last7Days[6].revenue, s.last7Days[6].profit], [2, 200, 150]); // cancelled/active still counted as orders, only completed as revenue
  });

  test('DSH-15 the 7-day chart is independent of the selected range', async () => {
    const a = (await stats(x, `from=${DAY}&to=${DAY}&tz=0`)).body.last7Days;
    const b = (await stats(x, 'from=2024-01-01&to=2024-01-02&tz=0')).body.last7Days;
    assert.deepEqual(a, b);
  });

  test('DSH-16 a new account has an all-zero dashboard', async () => {
    const z = await newUser();
    const s = (await stats(z, 'from=2025-03-10&to=2025-03-10&tz=0')).body;
    assert.deepEqual([s.orders.count, s.staff.total, s.tables.total, s.menu.total], [0, 0, 0, 0]);
  });

  test('DSH-17 dashboards are isolated between accounts', async () => {
    const z = await newUser();
    assert.equal((await stats(z, `from=${DAY}&to=${DAY}&tz=0`)).body.orders.count, 0);
  });
});
