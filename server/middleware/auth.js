const db = require('../db');
const config = require('../config');

const ROLES = ['admin', 'user', 'provider', 'viewer'];
const WRITER_ROLES = ['admin', 'provider', 'user'];

const selectUser = {
  get: (id) => db.get(`
    SELECT u.id, u.username, u.role, u.location_id, l.name AS location_name
    FROM users u LEFT JOIN locations l ON u.location_id = l.id
    WHERE u.id = ?
  `, id),
};

function toPublicUser(row) {
  const user = { id: row.id, username: row.username, role: row.role, location_id: row.location_id };
  if (row.location_id && row.location_name) {
    user.location = { id: row.location_id, name: row.location_name };
  }
  return user;
}

/**
 * Loads the current user from the DB on every request (not from the cached session copy),
 * so role changes, location changes and deleted accounts take effect immediately.
 */
async function loadUser(req, res, next) {
  const sessionUserId = req.session && req.session.userId;
  if (config.testAutoLogin && !sessionUserId) {
    const admin = await db.get("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1");
    if (admin) req.user = toPublicUser(await selectUser.get(admin.id));
    return next();
  }
  if (!sessionUserId) return next();
  const row = await selectUser.get(sessionUserId);
  if (!row) {
    // Account was deleted: end the session.
    return req.session.destroy(() => next());
  }
  req.user = toPublicUser(row);
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  next();
}

const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'Insufficient permissions' });
  next();
};

/** Everyone except read-only viewers. */
const requireWriter = requireRole(...WRITER_ROLES);

module.exports = { ROLES, loadUser, requireAuth, requireRole, requireWriter, toPublicUser, selectUser };
