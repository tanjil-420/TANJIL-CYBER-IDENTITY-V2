'use strict';

const nodemailer = require('nodemailer');

function isMailConfigured() {
  return Boolean(
    process.env.SMTP_HOST &&
    process.env.SMTP_USER &&
    process.env.SMTP_PASS &&
    process.env.MAIL_FROM
  );
}

function getTransport() {
  if (!isMailConfigured()) return null;
  const port = Number(process.env.SMTP_PORT || 587);
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: process.env.SMTP_SECURE === 'true' || port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000
  });
}

async function sendAccountEmail({ to, subject, title, message, actionUrl, actionLabel }) {
  const transport = getTransport();
  if (!transport) return false;
  const safeTitle = String(title || 'TANJIL CYBER IDENTITY');
  const safeMessage = String(message || '');
  const safeUrl = String(actionUrl || '');
  const safeLabel = String(actionLabel || 'Continue');
  const html = `<!doctype html><html><body style="margin:0;background:#080b14;color:#eaf4ff;font-family:Arial,sans-serif;padding:32px"><div style="max-width:560px;margin:auto;background:#111827;border:1px solid #26354b;border-radius:20px;padding:32px"><div style="font-weight:800;letter-spacing:2px;color:#62e7ff">TANJIL<span style="color:#b594ff">.EXE</span></div><h1 style="font-size:25px;margin:28px 0 12px">${escapeHtml(safeTitle)}</h1><p style="line-height:1.7;color:#c4d1e2">${escapeHtml(safeMessage)}</p><p style="margin:28px 0"><a href="${escapeHtml(safeUrl)}" style="display:inline-block;background:#65eaff;color:#06111b;text-decoration:none;font-weight:700;padding:14px 20px;border-radius:10px">${escapeHtml(safeLabel)}</a></p><p style="font-size:12px;line-height:1.6;color:#8494aa">If you did not request this, you can ignore this email. The link expires automatically.</p></div></body></html>`;
  await transport.sendMail({
    from: process.env.MAIL_FROM,
    to,
    subject,
    text: `${safeTitle}\n\n${safeMessage}\n\n${safeUrl}`,
    html
  });
  return true;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

module.exports = { isMailConfigured, sendAccountEmail };
