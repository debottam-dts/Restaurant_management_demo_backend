const bcrypt = require('bcryptjs');
const { Op } = require('sequelize');
const User = require('../models/User');
const { createOneTimeToken, hash, signJwt } = require('../utils/tokens');
const mailer = require('../utils/mailer');
const { phoneTaken } = require('../utils/phones');

const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);
const GENERIC_RESET_MSG = 'If an account exists for that email, a password reset link has been sent.';

const issueVerification = async (user) => {
  const t = createOneTimeToken(24 * 60);
  await user.update({ verifyTokenHash: t.hash, verifyTokenExpires: t.expires });
  await mailer.sendVerificationEmail(user, t.raw);
};

exports.register = async (req, res) => {
  const { name, email, phone, password } = req.body;
  const exists = await User.findOne({ where: { email } });
  if (exists) return res.status(409).json({ message: 'Please fix the highlighted fields.', errors: { email: 'An account with this email already exists.' } });

  const phoneMsg = await phoneTaken(0, phone);
  if (phoneMsg) return res.status(409).json({ message: 'Please fix the highlighted fields.', errors: { phone: phoneMsg } });

  const user = await User.create({ name, email, phone, password: await bcrypt.hash(password, 12) });
  await issueVerification(user);
  res.status(201).json({ message: 'Account created. Check your email to verify your address.', email: user.email });
};

exports.verifyEmail = async (req, res) => {
  const user = await User.findOne({
    where: { verifyTokenHash: hash(req.body.token), verifyTokenExpires: { [Op.gt]: new Date() } },
  });
  if (!user) return res.status(400).json({ message: 'This verification link is invalid or has expired.' });
  await user.update({ isVerified: true, verifyTokenHash: null, verifyTokenExpires: null });
  res.json({ message: 'Email verified successfully. You can now log in.' });
};

exports.resendVerification = async (req, res) => {
  const user = await User.findOne({ where: { email: req.body.email } });
  if (user && !user.isVerified) await issueVerification(user);
  res.json({ message: 'If the account exists and is unverified, a new verification email has been sent.' });
};

exports.login = async (req, res) => {
  const { email, password } = req.body;
  const user = await User.findOne({ where: { email } });
  // Always run one bcrypt comparison so response time does not reveal whether the email exists.
  const ok = (await bcrypt.compare(password, user ? user.password : DUMMY_HASH)) && !!user;
  if (!ok) return res.status(401).json({ message: 'Invalid email or password.' });
  if (!user.isVerified) return res.status(403).json({ message: 'Please verify your email before logging in.', code: 'EMAIL_NOT_VERIFIED', email: user.email });
  res.json({ token: signJwt(user), user: user.toSafeJSON() });
};

exports.forgotPassword = async (req, res) => {
  const user = await User.findOne({ where: { email: req.body.email } });
  if (user) {
    const t = createOneTimeToken(30);
    await user.update({ resetTokenHash: t.hash, resetTokenExpires: t.expires });
    await mailer.sendPasswordResetEmail(user, t.raw);
  }
  res.json({ message: GENERIC_RESET_MSG }); // same response either way: no account enumeration
};

exports.resetPassword = async (req, res) => {
  const user = await User.findOne({
    where: { resetTokenHash: hash(req.body.token), resetTokenExpires: { [Op.gt]: new Date() } },
  });
  if (!user) return res.status(400).json({ message: 'This reset link is invalid or has expired.' });
  await user.update({ password: await bcrypt.hash(req.body.password, 12), tokenVersion: user.tokenVersion + 1, resetTokenHash: null, resetTokenExpires: null });
  res.json({ message: 'Password updated. You can now log in.' });
};

exports.me = (req, res) => res.json({ user: req.user.toSafeJSON() });

exports.updateProfile = async (req, res) => {
  const { name, phone } = req.body;
  const phoneMsg = await phoneTaken(req.user.id, phone, { selfUser: true });
  if (phoneMsg) return res.status(409).json({ message: 'Please fix the highlighted fields.', errors: { phone: phoneMsg } });
  await req.user.update({ name, phone });
  res.json({ message: 'Profile updated.', user: req.user.toSafeJSON() });
};

exports.changePassword = async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  if (!(await bcrypt.compare(currentPassword, req.user.password)))
    return res.status(400).json({ message: 'Please fix the highlighted fields.', errors: { currentPassword: 'Current password is incorrect.' } });
  if (currentPassword === newPassword)
    return res.status(422).json({ message: 'Please fix the highlighted fields.', errors: { newPassword: 'New password must be different from the current one.' } });
  await req.user.update({ password: await bcrypt.hash(newPassword, 12), tokenVersion: req.user.tokenVersion + 1 });
  // Every other session is now logged out; hand this one a fresh token so it stays signed in.
  res.json({ message: 'Password changed successfully.', token: signJwt(req.user) });
};

exports.deleteAccount = async (req, res) => {
  if (!(await bcrypt.compare(req.body.password, req.user.password)))
    return res.status(400).json({ message: 'Please fix the highlighted fields.', errors: { password: 'Password is incorrect.' } });
  await req.user.destroy(); // staff, tables, menu and orders are removed by ON DELETE CASCADE
  res.json({ message: 'Account deleted.' });
};
