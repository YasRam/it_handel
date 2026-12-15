const db = require('../db');
const config = require('../config');
const { loadAccess, neededPermission } = require('../lib/permissions');

const ROLES = ['admin', 'user', 'provider', 'viewer'];
const WRITER_ROLES = ['admin', 'provider', 'user'];

const selectUser = {
  get: (id) => db.get(`
    SELECT u.id, u.username, u.role, u.location_id, u.full_name, u.active, u.must_change_password, u.session_version,
           l.name AS location_name
    FROM users u LEFT JOIN locations l ON u.location_id = l.id
    WHERE u.id = ?
  `, id),
};

function toPublicUser(row) {
  const user = {
    id: row.id,
    username: row.username,
    role: row.role,
    location_id: row.location_id,
    full_name: row.full_name || null,
    must_change_password: !!row.must_change_password,
  };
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
    if (admin) {
      req.user = toPublicUser(await selectUser.get(admin.id));
      req.user.access = await loadAccess(req.user);
    }
    return next();
  }
  if (!sessionUserId) return next();
  const row = await selectUser.get(sessionUserId);
  if (!row || !row.active || (req.session.sessionVersion || 0) !== row.session_version) {
    // Account was deleted or disabled, or signed out everywhere: end the session.
    return req.session.destroy(() => next());
  }
  req.user = toPublicUser(row);
  req.user.access = await loadAccess(req.user);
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

/**
 * While an account must change its password (new account or admin reset), only the auth
 * endpoints work; every other API call is refused until the password is changed.
 */
const PASSWORD_CHANGE_ALLOWED = new Set(['/api/me', '/api/logout', '/api/change-password', '/api/health']);
function blockUntilPasswordChanged(req, res, next) {
  if (req.user?.must_change_password && req.path.startsWith('/api/') && !PASSWORD_CHANGE_ALLOWED.has(req.path)) {
    return res.status(403).json({ error: 'Password change required' });
  }
  next();
}

/**
 * Changes data. On routes behind a screen guard the guard has already checked the user's role
 * allows the action (and location checks follow); elsewhere: everyone except read-only viewers.
 */
const requireWriter = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  if (neededPermission()) return next();
  if (!WRITER_ROLES.includes(req.user.role)) return res.status(403).json({ error: 'Insufficient permissions' });
  return next();
};

module.exports = { ROLES, loadUser, blockUntilPasswordChanged, requireAuth, requireRole, requireWriter, toPublicUser, selectUser };
