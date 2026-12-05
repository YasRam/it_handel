const express = require('express');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const config = require('../config');
const { wrap, badRequest, HttpError } = require('../lib/http');
const { verifyPassword, hashPasswordAsync, DUMMY_HASH } = require('../lib/passwords');
const { selectUser, toPublicUser } = require('../middleware/auth');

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

router.post('/login', loginLimiter, wrap(async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    throw badRequest('Username and password required');
  }
  const row = await db.get('SELECT id, password_hash FROM users WHERE username = ?', username.trim());
  // Compare against a dummy hash when the user does not exist, so timing does not reveal valid usernames.
  const { ok, needsRehash } = await verifyPassword(password, row ? row.password_hash : DUMMY_HASH);
  if (!row || !ok) throw new HttpError(401, 'Invalid username or password');

  if (needsRehash) {
    // Upgrade old unsalted SHA-256 hash to bcrypt transparently.
    const hash = await hashPasswordAsync(password);
    await db.run('UPDATE users SET password_hash = ? WHERE id = ?', hash, row.id);
  }

  // New session id on login prevents session fixation.
  await regenerateSession(req);
  req.session.userId = row.id;
  await saveSession(req);

  res.json({ user: toPublicUser(await selectUser.get(row.id)) });
}));

router.post('/logout', (req, res, next) => {
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie('sid');
    res.json({ ok: true });
  });
});

router.get('/me', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Not authenticated' });
  res.json(req.user);
});

module.exports = router;
