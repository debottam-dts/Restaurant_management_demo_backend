// Fails fast at startup when the configuration is missing or unsafe.
module.exports = () => {
  const prod = process.env.NODE_ENV === 'production';
  const errors = [];
  const env = process.env;

  const secret = env.JWT_SECRET || '';
  if (secret.length < 32 || /^(change|secret|your|example)/i.test(secret))
    errors.push('JWT_SECRET must be at least 32 characters and not a placeholder. Generate one: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"');

  if (prod) {
    if (!env.DB_USER || env.DB_USER === 'root') errors.push('DB_USER must be a dedicated database user, not root, in production.');
    if (!env.DB_PASS) errors.push('DB_PASS must not be empty in production.');
    if (!env.FRONTEND_URL) errors.push('FRONTEND_URL must be set in production (it is the only allowed CORS origin).');
    if (!env.SMTP_HOST) errors.push('SMTP_HOST must be set in production (otherwise verification and reset links are printed to the log).');
  }

  if (errors.length) {
    console.error('\nInvalid configuration:\n' + errors.map((e) => `  - ${e}`).join('\n') + '\n');
    process.exit(1);
  }
};
