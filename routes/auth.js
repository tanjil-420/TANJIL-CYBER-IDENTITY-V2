'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { pool } = require('../config/database');
const { requireAuth } = require('../middleware/auth');
const { isMailConfigured, sendAccountEmail } = require('../services/mailer');
const QRCode = require('qrcode');
const { base32Encode, verifyTotp } = require('../utils/totp');

const router = express.Router();
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('not-a-real-account-password', 12);
const APP_URL = String(process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');

function validUsername(username) {
  return /^(?=.{3,30}$)[a-zA-Z0-9]+(?:[._][a-zA-Z0-9]+)*$/.test(username);
}
function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}
function createToken() {
  const raw = crypto.randomBytes(32).toString('base64url');
  return { raw, hash: crypto.createHash('sha256').update(raw).digest('hex') };
}
function hashIdentity(identity, ip) {
  return crypto.createHmac('sha256', process.env.SESSION_SECRET)
    .update(`${identity}|${ip || ''}`)
    .digest('hex');
}
function regenerateSession(req) {
  return new Promise((resolve, reject) => req.session.regenerate(error => error ? reject(error) : resolve()));
}
function saveSession(req) {
  return new Promise((resolve, reject) => req.session.save(error => error ? reject(error) : resolve()));
}
async function recordLoginFailure(attemptKey) {
  await pool.query(
    `INSERT INTO auth_login_attempts (identity_hash, failed_count, locked_until, updated_at)
     VALUES ($1, 1, NULL, NOW())
     ON CONFLICT (identity_hash) DO UPDATE SET
       failed_count = CASE WHEN auth_login_attempts.locked_until IS NOT NULL AND auth_login_attempts.locked_until < NOW() THEN 1 ELSE auth_login_attempts.failed_count + 1 END,
       locked_until = CASE WHEN (CASE WHEN auth_login_attempts.locked_until IS NOT NULL AND auth_login_attempts.locked_until < NOW() THEN 1 ELSE auth_login_attempts.failed_count + 1 END) >= 5 THEN NOW() + INTERVAL '15 minutes' ELSE NULL END,
       updated_at = NOW()`, [attemptKey]
  );
}

function encryptionKey() { return crypto.createHash('sha256').update(`tanjil-totp:${process.env.SESSION_SECRET}`).digest(); }
function sealTotpSecret(secret) {
  const iv = crypto.randomBytes(12); const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(secret,'utf8'), cipher.final()]);
  return [iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.');
}
function openTotpSecret(value) {
  const [iv,tag,data] = String(value || '').split('.');
  if (!iv || !tag || !data) throw new Error('Authenticator data cannot be decrypted.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(iv,'base64url'));
  decipher.setAuthTag(Buffer.from(tag,'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(data,'base64url')),decipher.final()]).toString('utf8');
}
async function recordSecurityEvent(userId, eventType, req, details = {}) {
  const ipHash = crypto.createHmac('sha256', process.env.SESSION_SECRET).update(String(req.ip || '')).digest('hex');
  await pool.query(
    `INSERT INTO account_security_events (user_id,event_type,ip_hash,user_agent,details)
     VALUES ($1,$2,$3,$4,$5::jsonb)`,
    [userId,eventType,ipHash,String(req.get('user-agent') || '').slice(0,300),JSON.stringify(details)]
  ).catch(error => console.error('SECURITY EVENT LOG FAILED:', error.message));
}
async function verifySecondFactor(user, code, recoveryCode) {
  if (!user.totp_enabled) return true;
  if (code && user.totp_secret) {
    try { if (verifyTotp(openTotpSecret(user.totp_secret), code)) return true; } catch { return false; }
  }
  if (recoveryCode) {
    const normalized = String(recoveryCode).toUpperCase().replace(/[^A-Z0-9]/g,'');
    if (!/^[A-F0-9]{20}$/.test(normalized)) return false;
    const hash = crypto.createHash('sha256').update(normalized).digest('hex');
    const used = await pool.query(
      `UPDATE totp_recovery_codes SET used_at=NOW()
       WHERE user_id=$1 AND code_hash=$2 AND used_at IS NULL RETURNING id`, [user.id,hash]
    );
    return used.rowCount === 1;
  }
  return false;
}

async function sendTokenEmail({ user, purpose, rawToken }) {
  const verify = purpose === 'email_verification';
  const path = verify ? '/account-security.html?verify=' : '/account-security.html?reset=';
  const actionUrl = `${APP_URL}${path}${encodeURIComponent(rawToken)}`;
  const sent = await sendAccountEmail({
    to: user.email,
    subject: verify ? 'Verify your TANJIL.EXE account' : 'Reset your TANJIL.EXE password',
    title: verify ? 'Verify your email address' : 'Password reset request',
    message: verify
      ? `Hello @${user.username}. Confirm this email address to activate your account.`
      : `Hello @${user.username}. Use this one-time link to choose a new password.`,
    actionUrl,
    actionLabel: verify ? 'VERIFY EMAIL' : 'RESET PASSWORD'
  });
  if (!sent && process.env.NODE_ENV !== 'production') {
    console.log(`[DEV ${purpose}] ${actionUrl}`);
  }
  return sent;
}

router.post('/register', async (req, res, next) => {
  const username = String(req.body.username || '').trim().toLowerCase();
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!validUsername(username)) return res.status(400).json({ error: 'Username must be 3–30 characters and use letters, numbers, dots or underscores.' });
  if (!validEmail(email) || email.length > 255) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (password.length < 6 || password.length > 72) return res.status(400).json({ error: 'Password must contain at least 6 characters (maximum 72).' });
  if (process.env.NODE_ENV === 'production' && !isMailConfigured()) {
    return res.status(503).json({ error: 'Email verification is not configured yet. The platform owner must set SMTP settings before registration can open.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const passwordHash = await bcrypt.hash(password, 12);
    const userResult = await client.query(
      `INSERT INTO users (username, email, password_hash, email_verified)
       VALUES ($1, $2, $3, FALSE) RETURNING id, username, email, role`,
      [username, email, passwordHash]
    );
    const user = userResult.rows[0];
    await client.query('INSERT INTO profiles (user_id, display_name) VALUES ($1, $2)', [user.id, username]);
    const token = createToken();
    await client.query(
      `INSERT INTO account_tokens (user_id, purpose, token_hash, expires_at)
       VALUES ($1, 'email_verification', $2, NOW() + INTERVAL '24 hours')`,
      [user.id, token.hash]
    );
    await client.query('COMMIT');
    let emailSent = false;
    try { emailSent = await sendTokenEmail({ user, purpose: 'email_verification', rawToken: token.raw }); }
    catch (mailError) { console.error('VERIFICATION EMAIL DELIVERY FAILED:', mailError.message); }
    return res.status(201).json({
      success: true,
      verificationRequired: true,
      emailSent,
      message: emailSent ? 'Account created. Check your email to verify it before logging in.' : (process.env.NODE_ENV === 'production' ? 'Account created, but the verification email could not be delivered. Please use Resend Verification or contact the site owner.' : 'Account created. SMTP is not configured; use the verification link printed in the development server console.')
    });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error.code === '23505') return res.status(409).json({ error: 'Username or email is already registered.' });
    return next(error);
  } finally {
    client.release();
  }
});

router.post('/verify-email', async (req, res, next) => {
  const raw = String(req.body.token || '');
  if (raw.length < 32 || raw.length > 128) return res.status(400).json({ error: 'Invalid or expired verification link.' });
  const tokenHash = crypto.createHash('sha256').update(raw).digest('hex');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `SELECT id, user_id FROM account_tokens
       WHERE token_hash = $1 AND purpose = 'email_verification'
         AND used_at IS NULL AND expires_at > NOW() FOR UPDATE`, [tokenHash]
    );
    if (!result.rows.length) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'This verification link is invalid or expired. Request a new one.' });
    }
    const row = result.rows[0];
    await client.query('UPDATE users SET email_verified = TRUE, email_verified_at = NOW(), updated_at = NOW() WHERE id = $1', [row.user_id]);
    await client.query('UPDATE account_tokens SET used_at = NOW() WHERE id = $1', [row.id]);
    await client.query("UPDATE account_tokens SET used_at = NOW() WHERE user_id = $1 AND purpose = 'email_verification' AND used_at IS NULL", [row.user_id]);
    await client.query('COMMIT');
    return res.json({ success: true, message: 'Email verified. You can now log in.' });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return next(error);
  } finally {
    client.release();
  }
});

router.post('/resend-verification', async (req, res, next) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!validEmail(email)) return res.status(200).json({ success: true, message: 'If the account needs verification, a new link will be sent.' });
  if (process.env.NODE_ENV === 'production' && !isMailConfigured()) return res.status(503).json({ error: 'Email delivery is not configured.' });
  try {
    const result = await pool.query('SELECT id, username, email FROM users WHERE email = $1 AND email_verified = FALSE AND is_active = TRUE', [email]);
    if (result.rows.length) {
      const user = result.rows[0];
      const token = createToken();
      await pool.query("UPDATE account_tokens SET used_at = NOW() WHERE user_id = $1 AND purpose = 'email_verification' AND used_at IS NULL", [user.id]);
      await pool.query("INSERT INTO account_tokens (user_id, purpose, token_hash, expires_at) VALUES ($1, 'email_verification', $2, NOW() + INTERVAL '24 hours')", [user.id, token.hash]);
      await sendTokenEmail({ user, purpose: 'email_verification', rawToken: token.raw });
    }
    return res.json({ success: true, message: 'If the account needs verification, a new link will be sent.' });
  } catch (error) { return next(error); }
});

router.post('/password-reset/request', async (req, res, next) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  if (process.env.NODE_ENV === 'production' && !isMailConfigured()) return res.status(503).json({ error: 'Password reset email is not configured.' });
  try {
    if (validEmail(email)) {
      const result = await pool.query('SELECT id, username, email FROM users WHERE email = $1 AND is_active = TRUE', [email]);
      if (result.rows.length) {
        const user = result.rows[0];
        const token = createToken();
        await pool.query("UPDATE account_tokens SET used_at = NOW() WHERE user_id = $1 AND purpose = 'password_reset' AND used_at IS NULL", [user.id]);
        await pool.query("INSERT INTO account_tokens (user_id, purpose, token_hash, expires_at) VALUES ($1, 'password_reset', $2, NOW() + INTERVAL '1 hour')", [user.id, token.hash]);
        await sendTokenEmail({ user, purpose: 'password_reset', rawToken: token.raw });
      }
    }
    return res.json({ success: true, message: 'If that email belongs to an active account, password reset instructions will be sent.' });
  } catch (error) { return next(error); }
});

router.post('/password-reset/complete', async (req, res, next) => {
  const raw = String(req.body.token || '');
  const password = String(req.body.password || '');
  if (password.length < 6 || password.length > 72) return res.status(400).json({ error: 'New password must contain 6–72 characters.' });
  if (raw.length < 32 || raw.length > 128) return res.status(400).json({ error: 'Invalid or expired reset link.' });
  const tokenHash = crypto.createHash('sha256').update(raw).digest('hex');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `SELECT id, user_id FROM account_tokens WHERE token_hash = $1 AND purpose = 'password_reset'
       AND used_at IS NULL AND expires_at > NOW() FOR UPDATE`, [tokenHash]
    );
    if (!result.rows.length) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'This reset link is invalid or expired. Request another one.' });
    }
    const row = result.rows[0];
    const passwordHash = await bcrypt.hash(password, 12);
    await client.query('UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2', [passwordHash, row.user_id]);
    await client.query('UPDATE account_tokens SET used_at = NOW() WHERE id = $1', [row.id]);
    await client.query("UPDATE account_tokens SET used_at = NOW() WHERE user_id = $1 AND purpose = 'password_reset' AND used_at IS NULL", [row.user_id]);
    await client.query("DELETE FROM user_sessions WHERE sess::json->>'userId' = $1", [String(row.user_id)]);
    await client.query('COMMIT');
    return res.json({ success: true, message: 'Password changed. Log in with your new password.' });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return next(error);
  } finally { client.release(); }
});

router.post('/login', async (req, res, next) => {
  const identity = String(req.body.identity || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!identity || !password || password.length > 72) return res.status(400).json({ error: 'Enter your username/email and password.' });
  const attemptKey = hashIdentity(identity, req.ip);
  try {
    const attempt = await pool.query('SELECT failed_count, locked_until FROM auth_login_attempts WHERE identity_hash = $1', [attemptKey]);
    if (attempt.rows[0]?.locked_until && new Date(attempt.rows[0].locked_until).getTime() > Date.now()) {
      return res.status(429).json({ error: 'Too many failed attempts. Try again after the temporary security lock expires.' });
    }
    const result = await pool.query(
      `SELECT id, username, email, password_hash, role, is_active, email_verified, is_platform_owner, totp_secret, totp_enabled
       FROM users WHERE username = $1 OR email = $1 LIMIT 1`, [identity]
    );
    const user = result.rows[0];
    const validPassword = user ? await bcrypt.compare(password, user.password_hash) : await bcrypt.compare(password, DUMMY_PASSWORD_HASH);
    if (!user || !validPassword) {
      await recordLoginFailure(attemptKey);
      return res.status(401).json({ error: 'Invalid login credentials.' });
    }
    if (!user.is_active) return res.status(403).json({ error: 'Your account has been disabled.' });
    if (!user.email_verified) return res.status(403).json({ error: 'Please verify your email before logging in. You can request a new verification link.' });
    if (user.totp_enabled) {
      const code = String(req.body.otp || '');
      const recoveryCode = String(req.body.recoveryCode || '');
      if (!code && !recoveryCode) return res.json({ success: true, twoFactorRequired: true, message: 'Enter your authenticator code or a one-time recovery code.' });
      if (!(await verifySecondFactor(user, code, recoveryCode))) {
        await recordLoginFailure(attemptKey);
        await recordSecurityEvent(user.id, 'login.second_factor_failed', req);
        return res.status(401).json({ error: 'Invalid authenticator or recovery code.' });
      }
    }
    await pool.query('DELETE FROM auth_login_attempts WHERE identity_hash = $1', [attemptKey]);
    await pool.query('UPDATE users SET last_login_at=NOW() WHERE id=$1', [user.id]);
    await recordSecurityEvent(user.id, 'login.success', req, { secondFactor: user.totp_enabled === true });
    await regenerateSession(req);
    req.session.userId = user.id;
    await saveSession(req);
    return res.json({ success: true, message: 'Login successful.', user: {
      id: user.id, memberNumber: Number(user.id), username: user.username, email: user.email,
      role: user.role, isFounder: user.is_platform_owner === true
    }});
  } catch (error) { return next(error); }
});

router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT u.id, u.username, u.email, u.role, u.is_platform_owner, u.created_at,
              p.display_name, p.bio, p.education, p.location, p.status,
              p.skills, p.avatar_url, p.rank_title, p.is_public
       FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = $1`, [req.user.id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Account not found.' });
    const row = result.rows[0];
    return res.json({ authenticated: true,
      user: { id: row.id, memberNumber: Number(row.id), username: row.username, email: row.email,
        role: row.role, isFounder: row.is_platform_owner === true, createdAt: row.created_at },
      profile: { displayName: row.display_name, bio: row.bio, education: row.education,
        location: row.location, status: row.status, skills: row.skills || [],
        avatarUrl: row.avatar_url || '', rankTitle: row.rank_title || 'BEGINNER', isPublic: row.is_public }
    });
  } catch (error) { return next(error); }
});

router.post('/change-password', requireAuth, async (req, res, next) => {
  const currentPassword = String(req.body.currentPassword || '');
  const newPassword = String(req.body.newPassword || '');
  if (newPassword.length < 6 || newPassword.length > 72) return res.status(400).json({ error: 'New password must contain 6–72 characters.' });
  try {
    const result = await pool.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
    if (!result.rows.length || !(await bcrypt.compare(currentPassword, result.rows[0].password_hash))) return res.status(400).json({ error: 'Current password is incorrect.' });
    const hash = await bcrypt.hash(newPassword, 12);
    await pool.query('UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2', [hash, req.user.id]);
    await pool.query("DELETE FROM user_sessions WHERE sess::json->>'userId' = $1 AND sid <> $2", [String(req.user.id), req.sessionID]);
    return res.json({ success: true, message: 'Password updated. Other active sessions have been signed out.' });
  } catch (error) { return next(error); }
});

router.post('/sessions/revoke-others', requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query("DELETE FROM user_sessions WHERE sess::json->>'userId' = $1 AND sid <> $2", [String(req.user.id), req.sessionID]);
    return res.json({ success: true, revokedSessions: result.rowCount });
  } catch (error) { return next(error); }
});

router.post('/logout', requireAuth, (req, res, next) => {
  req.session.destroy(error => {
    if (error) return next(error);
    res.clearCookie('tanjil.sid', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/' });
    return res.json({ success: true, message: 'Logged out successfully.' });
  });
});


// AUTHENTICATOR APP (TOTP) — secret encrypted at rest with a key derived from SESSION_SECRET.
router.get('/2fa/status', requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query('SELECT totp_enabled FROM users WHERE id=$1', [req.user.id]);
    const codes = await pool.query('SELECT COUNT(*)::int AS remaining FROM totp_recovery_codes WHERE user_id=$1 AND used_at IS NULL', [req.user.id]);
    res.json({ success:true, enabled: result.rows[0]?.totp_enabled === true, remainingRecoveryCodes: codes.rows[0]?.remaining || 0 });
  } catch (error) { next(error); }
});

router.post('/2fa/setup', requireAuth, async (req, res, next) => {
  try {
    const currentPassword = String(req.body.password || '');
    const result = await pool.query('SELECT totp_enabled,password_hash FROM users WHERE id=$1', [req.user.id]);
    if (!result.rows.length) return res.status(404).json({ error:'Account not found.' });
    if (!(await bcrypt.compare(currentPassword, result.rows[0].password_hash))) return res.status(403).json({ error:'Confirm your current password before setting up an authenticator.' });
    if (result.rows[0].totp_enabled) return res.status(409).json({ error:'Two-step verification is already enabled.' });
    const secret = base32Encode(crypto.randomBytes(20));
    req.session.pendingTotpSecret = sealTotpSecret(secret);
    req.session.pendingTotpCreatedAt = Date.now();
    await saveSession(req);
    const issuer = 'TANJIL CYBER IDENTITY';
    const label = `${issuer}:${req.user.username}`;
    const otpauth = `otpauth://totp/${encodeURIComponent(label)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
    const qrDataUrl = await QRCode.toDataURL(otpauth, { errorCorrectionLevel:'M', margin:2, width:240 });
    res.json({ success:true, secret, otpauth, qrDataUrl });
  } catch (error) { next(error); }
});

router.post('/2fa/enable', requireAuth, async (req, res, next) => {
  try {
    const pendingSecret = req.session.pendingTotpSecret;
    const pendingAt = Number(req.session.pendingTotpCreatedAt || 0);
    let secret = '';
    try { secret = pendingSecret && pendingAt && Date.now() - pendingAt <= 10 * 60 * 1000 ? openTotpSecret(pendingSecret) : ''; } catch { secret = ''; }
    if (!secret || !verifyTotp(secret, req.body.code)) {
      delete req.session.pendingTotpSecret;
      delete req.session.pendingTotpCreatedAt;
      await saveSession(req);
      return res.status(400).json({ error:'Authenticator setup is invalid or expired. Start setup again.' });
    }
    const recoveryCodes = Array.from({length:10}, () => crypto.randomBytes(10).toString('hex').toUpperCase());
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('UPDATE users SET totp_secret=$1, totp_enabled=TRUE, updated_at=NOW() WHERE id=$2', [sealTotpSecret(secret), req.user.id]);
      await client.query('DELETE FROM totp_recovery_codes WHERE user_id=$1', [req.user.id]);
      for (const code of recoveryCodes) {
        const hash = crypto.createHash('sha256').update(code).digest('hex');
        await client.query('INSERT INTO totp_recovery_codes (user_id,code_hash) VALUES ($1,$2)', [req.user.id,hash]);
      }
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK').catch(()=>{}); throw error; }
    finally { client.release(); }
    delete req.session.pendingTotpSecret;
    delete req.session.pendingTotpCreatedAt;
    await saveSession(req);
    await recordSecurityEvent(req.user.id,'two_factor.enabled',req);
    res.json({ success:true, recoveryCodes, message:'Two-step verification is enabled. Save these recovery codes now; they are shown only once.' });
  } catch (error) { next(error); }
});

router.post('/2fa/disable', requireAuth, async (req, res, next) => {
  const password = String(req.body.password || '');
  const code = String(req.body.code || '');
  try {
    const result = await pool.query('SELECT password_hash,totp_secret,totp_enabled FROM users WHERE id=$1', [req.user.id]);
    const user = result.rows[0];
    if (!user || !user.totp_enabled) return res.status(400).json({ error:'Two-step verification is not enabled.' });
    if (!(await bcrypt.compare(password,user.password_hash))) return res.status(400).json({ error:'Current password is incorrect.' });
    if (!verifyTotp(openTotpSecret(user.totp_secret),code)) return res.status(400).json({ error:'Authenticator code is incorrect.' });
    await pool.query('UPDATE users SET totp_secret=NULL,totp_enabled=FALSE,updated_at=NOW() WHERE id=$1', [req.user.id]);
    await pool.query('DELETE FROM totp_recovery_codes WHERE user_id=$1', [req.user.id]);
    await recordSecurityEvent(req.user.id,'two_factor.disabled',req);
    res.json({ success:true, message:'Two-step verification has been disabled.' });
  } catch (error) { next(error); }
});

router.get('/security-events', requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT event_type, user_agent, details, created_at FROM account_security_events
       WHERE user_id=$1 ORDER BY created_at DESC LIMIT 30`, [req.user.id]
    );
    res.json({ success:true, events:result.rows });
  } catch (error) { next(error); }
});

module.exports = router;
