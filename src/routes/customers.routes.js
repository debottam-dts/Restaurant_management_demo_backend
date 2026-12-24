const router = require('express').Router();
const { body } = require('express-validator');
const crud = require('../controllers/crud');
const validate = require('../middleware/validate');
const { Customer } = require('../models/Customer');
const { phoneTaken } = require('../utils/phones');

const extraCheck = async (req, data, id) => {
  const msg = data.phone && (await phoneTaken(req.user.id, data.phone, { customerId: id }));
  return msg ? { phone: msg } : {};
};
const c = crud({ Model: Customer, extraCheck, label: 'Customer', fields: ['name', 'phone', 'email', 'notes'], searchFields: ['name', 'phone', 'email'], order: [['name', 'ASC']] });

// Blank optional fields are stored as NULL.
const blanksToNull = (req, res, next) => {
  for (const f of ['email', 'notes']) if (typeof req.body[f] === 'string' && !req.body[f].trim()) req.body[f] = null;
  next();
};

const rules = (optional) => {
  const o = (v) => (optional ? v.optional() : v);
  return [
    o(body('name').trim().isLength({ min: 2, max: 80 }).withMessage('Name must be 2–80 characters.').matches(/^[\p{L}][\p{L}\s.'-]*$/u).withMessage('Name contains invalid characters.')),
    o(body('phone').trim().matches(/^\d{10}$/).withMessage('Phone number must be exactly 10 digits.')),
    body('email').optional({ values: 'falsy' }).trim().isEmail().withMessage('Enter a valid email address.').isLength({ max: 160 }).normalizeEmail({ gmail_remove_dots: false }),
    body('notes').optional({ values: 'falsy' }).trim().isLength({ max: 300 }).withMessage('Notes are too long (max 300).'),
    validate,
  ];
};

router.get('/', c.list);
router.post('/', blanksToNull, rules(false), c.create);
router.put('/:id', blanksToNull, rules(true), c.update);
router.delete('/:id', c.remove);
module.exports = router;
