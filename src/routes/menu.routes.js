const router = require('express').Router();
const { body } = require('express-validator');
const crud = require('../controllers/crud');
const validate = require('../middleware/validate');
const { MenuItem } = require('../models/MenuItem');

const c = crud({ Model: MenuItem, label: 'Menu item', fields: ['name', 'description', 'category', 'price', 'makingCost', 'isVeg', 'isAvailable', 'prepTime', 'imageUrl'], unique: ['name'], searchFields: ['name', 'description', 'category'], filters: ['category'], order: [['category', 'ASC'], ['name', 'ASC']] });

const rules = (optional) => {
  const o = (v) => (optional ? v.optional() : v);
  return [
    o(body('name').trim().isLength({ min: 2, max: 100 }).withMessage('Name must be 2–100 characters.')),
    o(body('category').trim().isLength({ min: 2, max: 50 }).withMessage('Category must be 2–50 characters.')),
    o(body('price').isFloat({ min: 0.01, max: 100000 }).withMessage('Price must be between 0.01 and 100000.').toFloat()),
    o(body('makingCost').isFloat({ min: 0, max: 100000 }).withMessage('Making cost must be between 0 and 100000.').toFloat()),
    body('description').optional({ values: 'null' }).trim().isLength({ max: 500 }).withMessage('Description is too long (max 500).'),
    body('prepTime').optional({ values: 'falsy' }).isInt({ min: 1, max: 240 }).withMessage('Prep time must be 1–240 minutes.').toInt(),
    body('imageUrl').optional({ values: 'falsy' }).isURL({ protocols: ['http', 'https'] }).withMessage('Enter a valid http(s) URL.').isLength({ max: 500 }),
    body('isVeg').optional().isBoolean().withMessage('Invalid value.').toBoolean(),
    body('isAvailable').optional().isBoolean().withMessage('Invalid value.').toBoolean(),
    validate,
  ];
};

router.get('/', c.list);
router.post('/', rules(false), c.create);
router.put('/:id', rules(true), c.update);
router.delete('/:id', c.remove);
module.exports = router;
