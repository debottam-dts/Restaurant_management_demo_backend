const router = require('express').Router();
const { Op, fn, col, QueryTypes } = require('sequelize');
const { sequelize, Staff, RestaurantTable, Order, OrderItem, Customer } = require('../models');
const { dayRange, localKey } = require('../utils/dates');

const countBy = (rows, key) => Object.fromEntries(rows.map((r) => [r.get(key), Number(r.get('n'))]));
const STATUSES = ['taken', 'served', 'completed', 'cancelled'];
const num = (v) => Number(v ?? 0);

// Making cost of an order line: the snapshot taken when the order was placed, falling back to the
// menu item's current cost for orders placed before costs existed. NULL = unknown.
const UNIT_COST = 'COALESCE(oi.makingCost, m.makingCost)';
const LINES = `FROM order_items oi JOIN orders o ON o.id = oi.orderId LEFT JOIN menu_items m ON m.id = oi.menuItemId`;

const q = (sql, replacements) => sequelize.query(sql, { replacements, type: QueryTypes.SELECT });

// GET /api/dashboard/stats?from=YYYY-MM-DD&to=YYYY-MM-DD&tz=<minutes>
// Order/revenue figures cover the selected days; staff, tables and menu are live snapshots.
// Everything is aggregated by MySQL; no order rows are loaded into Node except the 6 shown.
router.get('/stats', async (req, res) => {
  const userId = req.user.id;
  const range = dayRange(req.query, { required: true });
  if (range.error) return res.status(422).json({ message: range.error });
  const { start, end, offset, days } = range;

  // The chart always shows the 7 days ending today (user's timezone), independent of the picked range.
  const todayK = localKey(new Date(), offset);
  const weekKeys = Array.from({ length: 7 }, (_, i) => new Date(Date.parse(`${todayK}T00:00:00Z`) - (6 - i) * 864e5).toISOString().slice(0, 10));
  const week = dayRange({ from: weekKeys[0], to: todayK, tz: offset });

  const grouped = (Model, key) => Model.findAll({ where: { userId }, attributes: [key, [fn('COUNT', col('id')), 'n']], group: [key] });
  const inRange = { [Op.gte]: start, [Op.lt]: end };
  // Timestamps are stored in UTC; pass them as explicit UTC strings (raw replacements would otherwise format Dates in the server's local time zone).
  const utc = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
  const p = { userId, start: utc(start), end: utc(end), wStart: utc(week.start), wEnd: utc(week.end), offset };
  const localDay = "DATE_FORMAT(DATE_SUB(o.createdAt, INTERVAL :offset MINUTE), '%Y-%m-%d')";

  const [staffRows, tableRows, [menu], statusRows, [live], recent, topRows, [profitRow], weekRows, weekProfitRows] = await Promise.all([
    grouped(Staff, 'dutyStatus'),
    grouped(RestaurantTable, 'status'),
    q('SELECT COUNT(*) AS total, COALESCE(SUM(isAvailable), 0) AS available FROM menu_items WHERE userId = :userId', p),
    q('SELECT status, COUNT(*) AS n, COALESCE(SUM(total), 0) AS revenue FROM orders WHERE userId = :userId AND createdAt >= :start AND createdAt < :end GROUP BY status', p),
    q("SELECT COUNT(*) AS n FROM orders WHERE userId = :userId AND status IN ('taken', 'served')", p), // right now, any date
    Order.findAll({ where: { userId, createdAt: inRange }, include: [{ model: OrderItem, as: 'items', separate: true }, { model: RestaurantTable, as: 'table', attributes: ['number'] }, { model: Customer, as: 'customer', attributes: ['id', 'name', 'phone'] }], order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: 6 }),
    q("SELECT oi.name AS name, SUM(oi.quantity) AS qty FROM order_items oi JOIN orders o ON o.id = oi.orderId WHERE o.userId = :userId AND o.status <> 'cancelled' AND o.createdAt >= :start AND o.createdAt < :end GROUP BY oi.name ORDER BY qty DESC LIMIT 5", p),
    // Profit only covers lines whose making cost is known; the rest is reported separately.
    q(`SELECT
         COALESCE(SUM(CASE WHEN ${UNIT_COST} IS NULL THEN 0 ELSE oi.price * oi.quantity END), 0) AS costedRevenue,
         COALESCE(SUM(CASE WHEN ${UNIT_COST} IS NULL THEN oi.price * oi.quantity ELSE 0 END), 0) AS uncostedRevenue,
         COALESCE(SUM(CASE WHEN ${UNIT_COST} IS NULL THEN 0 ELSE ${UNIT_COST} * oi.quantity END), 0) AS cost
       ${LINES} WHERE o.userId = :userId AND o.status = 'completed' AND o.createdAt >= :start AND o.createdAt < :end`, p),
    q(`SELECT ${localDay} AS day, COUNT(*) AS orders, COALESCE(SUM(CASE WHEN o.status = 'completed' THEN o.total ELSE 0 END), 0) AS revenue
       FROM orders o WHERE o.userId = :userId AND o.createdAt >= :wStart AND o.createdAt < :wEnd GROUP BY day`, p),
    q(`SELECT ${localDay} AS day, COALESCE(SUM(CASE WHEN ${UNIT_COST} IS NULL THEN 0 ELSE (oi.price - ${UNIT_COST}) * oi.quantity END), 0) AS profit
       ${LINES} WHERE o.userId = :userId AND o.status = 'completed' AND o.createdAt >= :wStart AND o.createdAt < :wEnd GROUP BY day`, p),
  ]);

  const staff = countBy(staffRows, 'dutyStatus');
  const tables = countBy(tableRows, 'status');
  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  let count = 0, completedRevenue = 0;
  for (const r of statusRows) {
    byStatus[r.status] = num(r.n);
    count += num(r.n);
    if (r.status === 'completed') completedRevenue = num(r.revenue); // only completed orders count as revenue
  }

  const costedRevenue = num(profitRow.costedRevenue), uncostedRevenue = num(profitRow.uncostedRevenue);
  const profit = costedRevenue - num(profitRow.cost);

  const dayOrders = new Map(weekRows.map((r) => [r.day, r]));
  const dayProfit = new Map(weekProfitRows.map((r) => [r.day, num(r.profit)]));
  const last7Days = weekKeys.map((key) => ({ key, orders: num(dayOrders.get(key)?.orders), revenue: num(dayOrders.get(key)?.revenue), profit: dayProfit.get(key) ?? 0 }));

  res.json({
    range: { from: req.query.from, to: req.query.to || req.query.from, days },
    orders: {
      count,
      activeInRange: byStatus.taken + byStatus.served,
      activeNow: num(live.n),
      byStatus,
      revenue: completedRevenue,
      profit: { amount: profit, margin: costedRevenue > 0 ? (profit / costedRevenue) * 100 : null, costedRevenue, uncostedRevenue },
    },
    staff: { total: Object.values(staff).reduce((a, b) => a + b, 0), onDuty: staff.on_duty || 0, onBreak: staff.on_break || 0, offDuty: staff.off_duty || 0, onLeave: staff.on_leave || 0 },
    tables: { total: Object.values(tables).reduce((a, b) => a + b, 0), available: tables.available || 0, occupied: tables.occupied || 0, reserved: tables.reserved || 0 },
    menu: { total: num(menu.total), available: num(menu.available) },
    last7Days,
    topItems: topRows.map((r) => ({ name: r.name, qty: num(r.qty) })),
    recentOrders: recent,
  });
});

module.exports = router;
