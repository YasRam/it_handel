const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const config = require('../config');

const LEGACY_SHA256 = /^[a-f0-9]{64}$/i;

/** Synchronous hash (used by seeding and tests). */
function hashPassword(password) {
  return bcrypt.hashSync(String(password), config.bcryptRounds);
}

function hashPasswordAsync(password) {
  return bcrypt.hash(String(password), config.bcryptRounds);
}

/**
 * Verifies a password against a stored hash.
 * Supports old unsalted SHA-256 hashes so existing users can still log in;
 * `needsRehash` tells the caller to upgrade the stored hash to bcrypt.
 */
async function verifyPassword(password, storedHash) {
  if (!storedHash) return { ok: false, needsRehash: false };
  if (LEGACY_SHA256.test(storedHash)) {
    const candidate = crypto.createHash('sha256').update(String(password)).digest();
    const stored = Buffer.from(storedHash, 'hex');
    const ok = stored.length === candidate.length && crypto.timingSafeEqual(stored, candidate);
    return { ok, needsRehash: ok };
  }
  const ok = await bcrypt.compare(String(password), storedHash);
  return { ok, needsRehash: false };
}

/** Returns an error message, or null if the password is acceptable. */
function validatePasswordStrength(password, username) {
  const pw = String(password || '');
  if (pw.length < config.passwordMinLength) {
    return `Password must be at least ${config.passwordMinLength} characters`;
  }
  if (pw.length > 128) return 'Password is too long';
  // Easy to guess: the username itself, or one character repeated.
  if (username && pw.toLowerCase().includes(String(username).toLowerCase())) return 'Password must not contain the username';
  if (/^(.)\1+$/.test(pw)) return 'Password is too easy to guess';
  return null;
}

// A real bcrypt hash used to keep timing similar when the username does not exist.
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', config.bcryptRounds);

module.exports = { hashPassword, hashPasswordAsync, verifyPassword, validatePasswordStrength, DUMMY_HASH };
