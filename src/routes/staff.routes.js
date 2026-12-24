const router = require('express').Router();
const { body } = require('express-validator');
const crud = require('../controllers/crud');
const validate = require('../middleware/validate');
const { Staff, ROLES, DUTY } = require('../models/Staff');

const { phoneTaken } = require('../utils/phones');

const extraCheck = async (req, data, id) => {
  const msg = data.phone && (await phoneTaken(req.user.id, data.phone, { staffId: id }));
  return msg ? { phone: msg } : {};
};
const c = crud({ Model: Staff, extraCheck, label: 'Staff member', fields: ['name', 'email', 'phone', 'role', 'dutyStatus'], unique: ['email'], searchFields: ['name', 'email', 'phone'], filters: ['role', 'dutyStatus'], order: [['name', 'ASC']] });

const rules = (optional) => {
  const o = (v) => (optional ? v.optional() : v);
  return [
    o(body('name').trim().isLength({ min: 2, max: 80 }).withMessage('Name must be 2–80 characters.').matches(/^[\p{L}][\p{L}\s.'-]*$/u).withMessage('Name contains invalid characters.')),
    o(body('email').trim().isEmail().withMessage('Enter a valid email address.').normalizeEmail({ gmail_remove_dots: false })),
    o(body('phone').trim().matches(/^\d{10}$/).withMessage('Phone number must be exactly 10 digits.')),
    o(body('role').isIn(ROLES).withMessage('Choose a valid role.')),
    o(body('dutyStatus').isIn(DUTY).withMessage('Choose a valid duty status.')),
    validate,
  ];
};

router.get('/', c.list);
router.post('/', rules(false), c.create);
router.put('/:id', rules(true), c.update);
router.delete('/:id', c.remove);
module.exports = router;
