const router = require('express').Router();
const { body } = require('express-validator');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const c = require('../controllers/auth.controller');
const validate = require('../middleware/validate');
const auth = require('../middleware/auth');

const limit = (windowMs, max, keyGenerator, extra = {}) => rateLimit({ windowMs, limit: max, standardHeaders: true, legacyHeaders: false, message: { message: 'Too many attempts. Try again later.' }, ...(keyGenerator && { keyGenerator }), ...extra });
const emailOf = (req) => String(req.body?.email || '').trim().toLowerCase();
const MIN = 60 * 1000;
const registerLimiter = limit(60 * MIN, 10);                                                   // per IP
const loginLimiter = limit(15 * MIN, 10, (req) => `${ipKeyGenerator(req.ip)}|${emailOf(req)}`, { skipSuccessfulRequests: true }); // per IP + email
const mailLimiter = limit(60 * MIN, 3, (req) => `mail|${emailOf(req)}`);                      // per target email, stops inbox flooding
const tokenLimiter = limit(15 * MIN, 20);                                                      // verify / reset links
const sensitiveLimiter = limit(15 * MIN, 10);                                                  // change password, delete account

const email = body('email').trim().isEmail().withMessage('Enter a valid email address.').bail().isLength({ max: 160 }).normalizeEmail({ gmail_remove_dots: false });
const strongPassword = (field) => body(field)
  .isLength({ min: 8, max: 72 }).withMessage('Password must be 8–72 characters.')
  .matches(/[a-z]/).withMessage('Include a lowercase letter.')
  .matches(/[A-Z]/).withMessage('Include an uppercase letter.')
  .matches(/\d/).withMessage('Include a number.')
  .matches(/[^A-Za-z0-9]/).withMessage('Include a special character.');
const password = strongPassword('password');
const token = body('token').isString().notEmpty().withMessage('Token is required.');

router.post('/register', registerLimiter,
  body('name').trim().isLength({ min: 2, max: 80 }).withMessage('Name must be 2–80 characters.').matches(/^[\p{L}][\p{L}\s.'-]*$/u).withMessage('Name contains invalid characters.'),
  email,
  body('phone').trim().matches(/^\d{10}$/).withMessage('Phone number must be exactly 10 digits.'),
  password, validate, c.register);

router.post('/verify-email', tokenLimiter, token, validate, c.verifyEmail);
router.post('/resend-verification', mailLimiter, email, validate, c.resendVerification);
router.post('/login', loginLimiter, email, body('password').notEmpty().withMessage('Password is required.'), validate, c.login);
router.post('/forgot-password', mailLimiter, email, validate, c.forgotPassword);
router.post('/reset-password', tokenLimiter, token, password, validate, c.resetPassword);
router.get('/me', auth, c.me);

const nameRule = body('name').trim().isLength({ min: 2, max: 80 }).withMessage('Name must be 2–80 characters.').matches(/^[\p{L}][\p{L}\s.'-]*$/u).withMessage('Name contains invalid characters.');
const phoneRule = body('phone').trim().matches(/^\d{10}$/).withMessage('Phone number must be exactly 10 digits.');
router.put('/profile', auth, nameRule, phoneRule, validate, c.updateProfile);
router.put('/password', auth, sensitiveLimiter,
  body('currentPassword').notEmpty().withMessage('Enter your current password.'),
  strongPassword('newPassword'),
  validate, c.changePassword);

router.delete('/account', auth, sensitiveLimiter,
  body('password').notEmpty().withMessage('Enter your password to confirm.'),
  validate, c.deleteAccount);

module.exports = router;
