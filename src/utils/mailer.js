const nodemailer = require('nodemailer');

let transporter = null;
if (process.env.SMTP_HOST) {
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
}

const layout = (title, body, cta, url) => `
<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:32px;border:1px solid #eee;border-radius:16px">
  <h2 style="color:#2563eb;margin:0 0 16px">Hungry Birds</h2>
  <h3 style="margin:0 0 12px;color:#111">${title}</h3>
  <p style="color:#444;line-height:1.6">${body}</p>
  <p style="margin:28px 0"><a href="${url}" style="background:#2563eb;color:#fff;padding:12px 24px;border-radius:10px;text-decoration:none;font-weight:bold">${cta}</a></p>
  <p style="color:#888;font-size:12px">Or paste this link into your browser:<br>${url}</p>
</div>`;

async function send({ to, subject, html, devLink }) {
  if (!transporter) {
    console.log(`\n[DEV MAIL – SMTP not configured]\n   To: ${to}\n   Subject: ${subject}\n   Link: ${devLink}\n`);
    return;
  }
  await transporter.sendMail({ from: process.env.MAIL_FROM, to, subject, html });
}

const front = () => process.env.FRONTEND_URL || 'http://localhost:3000';

exports.sendVerificationEmail = (user, token) => {
  const url = `${front()}/verify-email?token=${token}`;
  return send({
    to: user.email,
    subject: 'Verify your email address',
    html: layout(`Welcome, ${user.name}!`, 'Please confirm your email address to activate your account. This link expires in 24 hours.', 'Verify email', url),
    devLink: url,
  });
};

exports.sendPasswordResetEmail = (user, token) => {
  const url = `${front()}/reset-password?token=${token}`;
  return send({
    to: user.email,
    subject: 'Reset your password',
    html: layout('Reset your password', 'We received a request to reset your password. This link expires in 30 minutes. If it wasn’t you, you can ignore this email.', 'Reset password', url),
    devLink: url,
  });
};
