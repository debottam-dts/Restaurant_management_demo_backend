const router = require('express').Router();
const { body } = require('express-validator');
const crud = require('../controllers/crud');
const validate = require('../middleware/validate');
const { RestaurantTable, TABLE_STATUS, TABLE_SHAPES } = require('../models/RestaurantTable');
const { Order } = require('../models/Order');

const hasActiveOrder = (tableId) => Order.findOne({ where: { tableId, status: ['taken', 'served'] } });
const c = crud({
  Model: RestaurantTable, label: 'Table', fields: ['number', 'capacity', 'section', 'shape', 'status'], unique: ['number'], searchFields: ['number', 'section'], filters: ['status', 'section'], order: [['createdAt', 'ASC']],
  beforeDelete: async (t) => ((await hasActiveOrder(t.id)) ? 'This table has an active order. Complete it first.' : null),
});

const rules = (optional) => {
  const o = (v) => (optional ? v.optional() : v);
  return [
    o(body('number').trim().isLength({ min: 1, max: 20 }).withMessage('Table number/name is required (max 20 chars).')),
    o(body('capacity').isInt({ min: 1, max: 50 }).withMessage('Capacity must be between 1 and 50.').toInt()),
    o(body('section').trim().isLength({ min: 1, max: 40 }).withMessage('Section is required (max 40 chars).')),
    o(body('shape').isIn(TABLE_SHAPES).withMessage('Choose a valid table shape.')),
    body('status').optional().isIn(TABLE_STATUS).withMessage('Invalid status.'),
    validate,
  ];
};

// Prevent manually freeing a table that still has a running order.
const guardStatus = async (req, res, next) => {
  if (req.body.status && req.body.status !== 'occupied') {
    const t = await RestaurantTable.findOne({ where: { id: req.params.id, userId: req.user.id } });
    if (t && (await hasActiveOrder(t.id))) return res.status(409).json({ message: 'This table has an active order. Complete or cancel it first.' });
  }
  next();
};

router.get('/', c.list);
router.post('/', rules(false), c.create);
router.put('/:id', rules(true), guardStatus, c.update);
router.delete('/:id', c.remove);
module.exports = router;
