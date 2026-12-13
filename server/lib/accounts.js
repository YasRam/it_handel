const crypto = require('crypto');
const db = require('../db');
const config = require('../config');

const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

/** Creates a one-time password-reset token. Only its hash is stored; older tokens for the user are dropped. */
async function createResetToken(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await db.run('DELETE FROM password_resets WHERE user_id = ?', userId);
  await db.run(
    'INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, now() + make_interval(mins => ?::int))',
    sha256(token), userId, config.passwordResetMinutes
  );
  return token;
}

/** Returns the user id for a valid, unused, unexpired token, or null. */
async function findResetUser(token) {
  const row = await db.get(
    'SELECT user_id FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > now()',
    sha256(token)
  );
  return row ? row.user_id : null;
}

/**
 * Signs the user out everywhere, e.g. after a password change. Pass the current request to keep
 * that one session signed in. Works with any session store.
 */
async function endUserSessions(userId, keepReq = null) {
  const row = await db.get(
    'UPDATE users SET session_version = session_version + 1 WHERE id = ? RETURNING session_version', userId
  );
  if (keepReq && keepReq.session && row) keepReq.session.sessionVersion = row.session_version;
}

module.exports = { sha256, createResetToken, findResetUser, endUserSessions };
