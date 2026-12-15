/**
 * Permissions: each role is a list of "screen.action" strings; a user gets one role per location.
 *
 * Admins (users.role = 'admin') can do everything everywhere. Users without any per-location
 * role keep the older behaviour of their single role and location (a built-in role of the same name).
 *
 * Routes say which screen they belong to (screenGuard in app.js). The guard checks the user may do the
 * action somewhere, and remembers the action for the request; canAccessLocation() then checks the user
 * may do it in the location the request touches.
 */
const { AsyncLocalStorage } = require('async_hooks');
const db = require('../db');

const SCREENS = {
  todos: ['view', 'create', 'edit', 'delete'],
  tickets: ['view', 'create', 'manage', 'delete'],
  devices: ['view', 'create', 'edit', 'delete'],
  maps: ['view', 'create', 'edit', 'delete'],
  device_types: ['view', 'create', 'edit', 'delete'],
  locations: ['view', 'create', 'edit', 'delete'],
  requests: ['view', 'create', 'approve'],
};
const ALL = Object.entries(SCREENS).flatMap(([s, acts]) => acts.map((a) => `${s}.${a}`));

const view = Object.keys(SCREENS).map((s) => `${s}.view`);
/** Built-in roles, matching what provider / user / viewer could do before roles existed. */
const BUILT_IN = [
  { name: 'provider', base: 'provider', permissions: ALL.filter((p) => !['devices.delete', 'maps.delete', 'tickets.delete', 'locations.create', 'locations.delete'].includes(p)) },
  { name: 'user', base: 'user', permissions: [...view.filter((p) => p !== 'tickets.view'), 'todos.create', 'todos.edit', 'todos.delete', 'tickets.create', 'devices.create', 'devices.edit', 'maps.create', 'maps.edit', 'locations.edit', 'requests.create'] },
  { name: 'viewer', base: 'viewer', permissions: view.filter((p) => p !== 'requests.view') },
  { name: 'requester', base: 'user', permissions: ['tickets.create'] },
];

/** Reads a permission list from a client: only known permissions, no duplicates. */
function readPermissions(list) {
  if (!Array.isArray(list)) return null;
  return [...new Set(list.map(String).filter((p) => ALL.includes(p)))];
}

const BASE_RANK = { viewer: 1, user: 2, provider: 3 };

/**
 * Loads a user's access: { all: bool, byLocation: { [locationId]: Set }, any: Set }.
 * `all` is true for admins.
 */
async function loadAccess(user) {
  if (user.role === 'admin') return { all: true, byLocation: {}, any: new Set(ALL), locations: null };
  let rows = await db.all(`
    SELECT ul.location_id, r.permissions, r.base FROM user_locations ul JOIN roles r ON ul.role_id = r.id WHERE ul.user_id = ?
  `, user.id);
  const byLocation = {};
  const any = new Set();
  if (!rows.length) {
    // Accounts without per-location roles: their single role, in their single location (if any).
    const r = await db.get('SELECT permissions, base FROM roles WHERE name = ?', user.role);
    if (r && user.location_id) rows = [{ location_id: user.location_id, permissions: r.permissions, base: r.base }];
    else if (r) JSON.parse(r.permissions).forEach((p) => any.add(p));
  }
  rows.forEach((r) => {
    const set = new Set(JSON.parse(r.permissions));
    byLocation[r.location_id] = set;
    set.forEach((p) => any.add(p));
  });
  return { all: false, byLocation, any, locations: rows.map((r) => r.location_id) };
}

// The action the current request needs (set by screenGuard), so location checks can use it.
const needed = new AsyncLocalStorage();

/** May the user do `perm` (e.g. "devices.edit") — in `locationId`, or anywhere when omitted? */
function can(user, perm, locationId) {
  const a = user?.access;
  if (!a) return user?.role === 'admin';
  if (a.all) return true;
  if (locationId === undefined || locationId === null) return a.any.has(perm);
  return !!a.byLocation[Number(locationId)]?.has(perm);
}

const ACTION_BY_METHOD = { GET: 'view', HEAD: 'view', POST: 'create', PUT: 'edit', PATCH: 'edit', DELETE: 'delete' };

/**
 * Router guard for one screen. `actions` maps HTTP methods to actions when a screen differs
 * (e.g. tickets: replying is "create"); `open` lists methods everyone signed in may use.
 */
function screenGuard(screen, { actions, open = [] } = {}) {
  return (req, res, next) => {
    if (!req.user) return next(); // the router's requireAuth answers 401
    // `actions(req)` may name the action, list several (any one is enough), or return null (open to all).
    let acts = typeof actions === 'function' ? actions(req) : ACTION_BY_METHOD[req.method];
    if (acts === undefined) acts = ACTION_BY_METHOD[req.method];
    if (acts === null || open.includes(req.method)) return needed.run({ perm: null }, () => next());
    const perms = (Array.isArray(acts) ? acts : [acts]).map((a) => (a.includes('.') ? a : `${screen}.${a}`));
    if (!perms.some((p) => can(req.user, p))) return res.status(403).json({ error: 'Insufficient permissions' });
    return needed.run({ perm: perms }, () => next());
  };
}

/** Location ids where the user may do `perm` (null = every location, for admins). */
function locationsWith(user, perm) {
  const a = user?.access;
  if (!a || a.all) return user?.role === 'admin' ? null : [];
  return Object.entries(a.byLocation).filter(([, set]) => set.has(perm)).map(([lid]) => Number(lid));
}

/** SQL "column IN (...)" for a list of ids; an empty list matches nothing. */
const inList = (column, ids) => (ids.length ? { sql: `${column} IN (${ids.map(() => '?').join(',')})`, params: ids } : { sql: 'FALSE', params: [] });

/** Permissions the current request needs (any one of them), or null. */
const neededPermission = () => needed.getStore()?.perm || null;

/** May the user do what the current request needs in this location? */
function canHere(user, locationId) {
  const perms = neededPermission();
  if (!perms) return true;
  return perms.some((p) => can(user, p, locationId));
}

module.exports = {
  SCREENS, ALL, BUILT_IN, BASE_RANK, readPermissions, loadAccess, can, canHere, screenGuard, neededPermission, locationsWith, inList,
};
