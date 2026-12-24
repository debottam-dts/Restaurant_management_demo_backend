const crypto = require('crypto');
const jwt = require('jsonwebtoken');

// Random one-time token: raw goes in the email link, only the hash is stored.
exports.createOneTimeToken = (ttlMinutes) => {
  const raw = crypto.randomBytes(32).toString('hex');
  return {
    raw,
    hash: exports.hash(raw),
    expires: new Date(Date.now() + ttlMinutes * 60 * 1000),
  };
};

exports.hash = (raw) => crypto.createHash('sha256').update(String(raw)).digest('hex');

// `tv` is the user's tokenVersion: bumping it (password change / reset) invalidates every older token.
exports.signJwt = (user) =>
  jwt.sign({ sub: user.id, tv: user.tokenVersion || 0 }, process.env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: process.env.JWT_EXPIRES_IN || '1d',
  });
