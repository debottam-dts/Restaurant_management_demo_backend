const router = require('express').Router();
const { body } = require('express-validator');
const { Op } = require('sequelize');
const validate = require('../middleware/validate');
const { dayRange } = require('../utils/dates');
const { sequelize } = require('../models');
const { Order, OrderItem, ORDER_STATUS } = require('../models/Order');
const { RestaurantTable } = require('../models/RestaurantTable');
const { MenuItem } = require('../models/MenuItem');
const { Customer } = require('../models/Customer');
const { likeValue } = require('../utils/like');

const include = [{ model: OrderItem, as: 'items', separate: true }, { model: RestaurantTable, as: 'table', attributes: ['id', 'number', 'section'] }, { model: Customer, as: 'customer', attributes: ['id', 'name', 'phone'] }];
const NEXT = { taken: ['served', 'cancelled'], served: ['completed', 'cancelled'], completed: [], cancelled: [] };

router.get('/', async (req, res) => {
  const where = { userId: req.user.id };
  if (ORDER_STATUS.includes(req.query.status)) where.status = req.query.status;

  // Search by order id ("12", "#0012") or customer name.
  const q = (req.query.q || '').toString().trim();
  if (q) {
    const idMatch = /^#?0*(\d{1,9})$/.exec(q);
    where[Op.or] = [{ customerName: { [Op.like]: likeValue(q) } }];
    if (idMatch) where[Op.or].push({ id: Number(idMatch[1]) });
  }

  const range = dayRange(req.query);
  if (range.error) return res.status(422).json({ message: range.error });
  if (range.start) where.createdAt = { [Op.gte]: range.start, [Op.lt]: range.end };

  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 500, 1), 500);
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
  const [items, total] = await Promise.all([
    Order.findAll({ where, include, order: [['createdAt', 'DESC'], ['id', 'DESC']], limit, offset }),
    Order.count({ where }),
  ]);
  res.json({ items, total });
});

router.post('/',
  body('type').isIn(['dine_in', 'takeaway']).withMessage('Choose dine-in or takeaway.'),
  body('tableId').if(body('type').equals('dine_in')).isInt({ min: 1 }).withMessage('Select a table for dine-in orders.').toInt(),
  body('customerId').optional({ values: 'falsy' }).isInt({ min: 1 }).withMessage('Invalid customer.').toInt(),
  body('customerName').optional({ values: 'falsy' }).trim().isLength({ max: 80 }).withMessage('Name is too long.'),
  body('notes').optional({ values: 'falsy' }).trim().isLength({ max: 300 }).withMessage('Notes are too long (max 300).'),
  body('items').isArray({ min: 1, max: 50 }).withMessage('Add at least one item.'),
  body('items.*.menuItemId').isInt({ min: 1 }).withMessage('Invalid menu item.').toInt(),
  body('items.*.quantity').isInt({ min: 1, max: 50 }).withMessage('Quantity must be 1–50.').toInt(),
  validate,
  async (req, res) => {
    const { type, tableId, customerId, notes, items } = req.body;
    let { customerName } = req.body;
    const uid = req.user.id;

    // Link the order to a saved customer: the one picked, or one whose name matches what was typed.
    let customer = null;
    if (customerId) {
      customer = await Customer.findOne({ where: { id: customerId, userId: uid } });
      if (!customer) return res.status(422).json({ message: 'Customer not found.', errors: { customerName: 'Customer not found.' } });
    } else if (customerName) {
      const same = await Customer.findAll({ where: { userId: uid, name: customerName }, limit: 2 });
      if (same.length === 1) customer = same[0]; // several customers may share a name: only link when it is unambiguous
    }
    if (customer) customerName = customer.name;

    const ids = [...new Set(items.map((i) => i.menuItemId))];
    const menu = await MenuItem.findAll({ where: { id: ids, userId: uid } });
    if (menu.length !== ids.length) return res.status(422).json({ message: 'One or more menu items no longer exist.', errors: { items: 'One or more menu items no longer exist.' } });
    const unavailable = menu.find((m) => !m.isAvailable);
    if (unavailable) return res.status(422).json({ message: `"${unavailable.name}" is currently unavailable.`, errors: { items: `"${unavailable.name}" is currently unavailable.` } });

    let table = null;
    if (type === 'dine_in') {
      table = await RestaurantTable.findOne({ where: { id: tableId, userId: uid } });
      if (!table) return res.status(422).json({ message: 'Table not found.', errors: { tableId: 'Table not found.' } });
      if (table.status === 'occupied') return res.status(409).json({ message: 'That table is already occupied.', errors: { tableId: 'That table is already occupied.' } });
    }

    const byId = Object.fromEntries(menu.map((m) => [m.id, m]));
    const merged = {};
    for (const i of items) merged[i.menuItemId] = (merged[i.menuItemId] || 0) + i.quantity;
    const lines = Object.entries(merged).map(([id, quantity]) => ({ menuItemId: +id, name: byId[id].name, price: byId[id].price, makingCost: byId[id].makingCost, quantity }));
    const total = lines.reduce((s, l) => s + Number(l.price) * l.quantity, 0);

    let order;
    try {
      order = await sequelize.transaction(async (t) => {
      if (table) {
        // Lock the table row and re-check, so two waiters cannot seat the same table at once.
        const locked = await RestaurantTable.findOne({ where: { id: table.id, userId: uid }, transaction: t, lock: t.LOCK.UPDATE });
        if (!locked || locked.status === 'occupied') throw Object.assign(new Error('That table is already occupied.'), { http: 409, field: 'tableId' });
      }
      const o = await Order.create({ userId: uid, type, tableId: table?.id ?? null, customerId: customer?.id ?? null, customerName, notes, total }, { transaction: t });
      await OrderItem.bulkCreate(lines.map((l) => ({ ...l, orderId: o.id })), { transaction: t });
      if (table) await table.update({ status: 'occupied' }, { transaction: t });
      return o;
      });
    } catch (e) {
      if (e.http) return res.status(e.http).json({ message: e.message, errors: { [e.field]: e.message } });
      throw e;
    }
    res.status(201).json({ item: await Order.findByPk(order.id, { include }) });
  });

router.patch('/:id/status', body('status').isIn(ORDER_STATUS).withMessage('Invalid status.'), validate, async (req, res) => {
  const { status } = req.body;
  let orderId;
  try {
    await sequelize.transaction(async (t) => {
      // Lock the order so two simultaneous requests cannot both pass the transition check.
      const order = await Order.findOne({ where: { id: req.params.id, userId: req.user.id }, transaction: t, lock: t.LOCK.UPDATE });
      if (!order) throw Object.assign(new Error('Order not found.'), { http: 404 });
      if (!NEXT[order.status].includes(status)) throw Object.assign(new Error(`Cannot move an order from "${order.status}" to "${status}".`), { http: 409 });
      orderId = order.id;
      await order.update({ status }, { transaction: t });
      // Free the table once its order is finished.
      if (order.tableId && (status === 'completed' || status === 'cancelled')) {
        const stillBusy = await Order.findOne({ where: { tableId: order.tableId, status: { [Op.in]: ['taken', 'served'] }, id: { [Op.ne]: order.id } }, transaction: t });
        if (!stillBusy) await RestaurantTable.update({ status: 'available' }, { where: { id: order.tableId, userId: req.user.id }, transaction: t });
      }
    });
  } catch (e) {
    if (e.http) return res.status(e.http).json({ message: e.message });
    throw e;
  }
  res.json({ item: await Order.findByPk(orderId, { include }) });
});

module.exports = router;
