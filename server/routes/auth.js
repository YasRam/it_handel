const express = require('express');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const config = require('../config');
const { wrap, badRequest, HttpError } = require('../lib/http');
const {
  verifyPassword, hashPasswordAsync, validatePasswordStrength, DUMMY_HASH,
} = require('../lib/passwords');
const { selectUser, toPublicUser } = require('../middleware/auth');
const { createResetToken, findResetUser, endUserSessions } = require('../lib/accounts');
const mailer = require('../lib/mailer');
const { loadAccess } = require('../lib/permissions');

const router = express.Router();

// Brute-force protection: limited attempts per IP per window (disabled in tests).
const loginLimiter = rateLimit({
  windowMs: config.loginRateLimit.windowMs,
  limit: config.loginRateLimit.max,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  skip: () => config.isTest,
  message: { error: 'Too many login attempts. Try again later.' },
});

const regenerateSession = (req) =>
  new Promise((resolve, reject) => req.session.regenerate((err) => (err ? reject(err) : resolve())));
const saveSession = (req) =>
  new Promise((resolve, reject) => req.session.save((err) => (err ? reject(err) : resolve())));

/** Counts a wrong password; after too many in a row the account is locked for a while. */
async function recordFailedLogin(id) {
  const { maxFailures, minutes } = config.accountLockout;
  await db.run(`UPDATE users SET
      failed_logins = CASE WHEN failed_logins + 1 >= ?::int THEN 0 ELSE failed_logins + 1 END,
      locked_until = CASE WHEN failed_logins + 1 >= ?::int THEN now() + make_interval(mins => ?::int) ELSE locked_until END
    WHERE id = ?`, maxFailures, maxFailures, minutes, id);
}

router.post('/login', loginLimiter, wrap(async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    throw badRequest('Username and password required');
  }
  const row = await db.get(
    'SELECT id, password_hash, active, session_version, (locked_until > now()) AS locked FROM users WHERE username = ?',
    username.trim()
  );
  // Compare against a dummy hash when the user does not exist, so timing does not reveal valid usernames.
  const { ok, needsRehash } = await verifyPassword(password, row ? row.password_hash : DUMMY_HASH);
  if (row && row.locked) throw new HttpError(423, 'Account locked after too many failed logins. Try again later.');
  if (!row || !ok) {
    if (row) await recordFailedLogin(row.id);
    throw new HttpError(401, 'Invalid username or password');
  }
  if (!row.active) throw new HttpError(403, 'Account is disabled');
  await db.run('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = now() WHERE id = ?', row.id);

  if (needsRehash) {
    // Upgrade old unsalted SHA-256 hash to bcrypt transparently.
    const hash = await hashPasswordAsync(password);
    await db.run('UPDATE users SET password_hash = ? WHERE id = ?', hash, row.id);
  }

  // New session id on login prevents session fixation.
  await regenerateSession(req);
  req.session.userId = row.id;
  req.session.sessionVersion = row.session_version;
  await saveSession(req);

  res.json({ user: await userWithAccess(row.id) });
}));

router.post('/logout', (req, res, next) => {
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie('sid');
    res.json({ ok: true });
  });
});

/** What the client needs to show the right screens and buttons (the server checks again on every call). */
function publicAccess(access) {
  if (!access) return null;
  if (access.all) return { all: true };
  return {
    all: false,
    any: [...access.any],
    byLocation: Object.fromEntries(Object.entries(access.byLocation).map(([lid, set]) => [lid, [...set]])),
  };
}

async function userWithAccess(id) {
  const user = toPublicUser(await selectUser.get(id));
  return { ...user, access: publicAccess(await loadAccess(user)) };
}

router.get('/me', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Not authenticated' });
  res.json({ ...req.user, access: publicAccess(req.user.access) });
});

router.post('/change-password', wrap(async (req, res) => {
  if (!req.user) throw new HttpError(401, 'Authentication required');
  const { current_password: current, new_password: next } = req.body || {};
  if (typeof current !== 'string' || typeof next !== 'string' || !current || !next) {
    throw badRequest('Current and new password required');
  }
  const row = await db.get('SELECT password_hash FROM users WHERE id = ?', req.user.id);
  if (!(await verifyPassword(current, row.password_hash)).ok) throw badRequest('Current password is incorrect');
  const pwError = validatePasswordStrength(next, req.user.username);
  if (pwError) throw badRequest(pwError);
  if (next === current) throw badRequest('New password must be different');
  await db.run('UPDATE users SET password_hash = ?, must_change_password = FALSE WHERE id = ?',
    await hashPasswordAsync(next), req.user.id);
  await endUserSessions(req.user.id, req);
  res.json({ user: await userWithAccess(req.user.id) });
}));

/**
 * Sends a reset link to the account's e-mail, when e-mail is set up. The answer is the same
 * whether or not the account exists, so it cannot be used to find usernames.
 */
router.post('/forgot-password', loginLimiter, wrap(async (req, res) => {
  const id = String((req.body || {}).identifier || '').trim().toLowerCase();
  if (!id) throw badRequest('Username or e-mail required');
  const emailEnabled = mailer.enabled() && !!config.publicUrl;
  const user = await db.get(
    'SELECT id, email FROM users WHERE active AND email IS NOT NULL AND (LOWER(username) = ? OR LOWER(email) = ?)',
    id, id
  );
  if (user && emailEnabled) {
    const token = await createResetToken(user.id);
    mailer.sendPasswordResetMail(user.email, `${config.publicUrl}/?reset=${token}`, config.passwordResetMinutes)
      .catch((e) => console.error('Password reset mail failed:', e.message));
  }
  res.json({ ok: true, emailEnabled });
}));

router.post('/reset-password', loginLimiter, wrap(async (req, res) => {
  const { token, password } = req.body || {};
  if (typeof token !== 'string' || typeof password !== 'string' || !token || !password) {
    throw badRequest('Token and password required');
  }
  const userId = await findResetUser(token);
  if (!userId) throw badRequest('Reset link is invalid or expired');
  const pwError = validatePasswordStrength(password, (await db.get('SELECT username FROM users WHERE id = ?', userId))?.username);
  if (pwError) throw badRequest(pwError);
  const hash = await hashPasswordAsync(password);
  await db.tx(async () => {
    await db.run(`UPDATE users SET password_hash = ?, must_change_password = FALSE, failed_logins = 0,
                  locked_until = NULL WHERE id = ?`, hash, userId);
    await db.run('UPDATE password_resets SET used_at = now() WHERE user_id = ?', userId);
    await endUserSessions(userId);
  });
  res.json({ ok: true });
}));

module.exports = router;
