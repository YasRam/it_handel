const db = require('../db');
const { canAccessLocation } = require('./access');

const PERMISSIONS = ['none', 'view', 'edit'];
const RANK = { none: 0, view: 1, edit: 2 };

const selectMap = {
  get: (id) => db.get(`
    SELECT m.*, p.name AS place_name, p.location_id, l.name AS location_name
    FROM floor_maps m
    JOIN places p ON m.place_id = p.id
    JOIN locations l ON p.location_id = l.id
    WHERE m.id = ?
  `, id),
};

/**
 * Effective permission of a user on a map:
 *  - admin: edit
 *  - an explicit grant on the map wins (it can widen access to another location's map, or narrow it)
 *  - otherwise the location rule: viewers read, other roles in the map's location edit
 */
async function mapPermission(user, map) {
  if (!user || !map) return 'none';
  if (user.role === 'admin') return 'edit';
  const grant = await db.get('SELECT permission FROM floor_map_access WHERE map_id = ? AND user_id = ?', map.id, user.id);
  if (grant) {
    // A viewer stays read-only even if someone granted "edit".
    return user.role === 'viewer' && grant.permission === 'edit' ? 'view' : grant.permission;
  }
  if (!canAccessLocation(user, map.location_id)) return 'none';
  return user.role === 'viewer' ? 'view' : 'edit';
}

const atLeast = (perm, needed) => RANK[perm] >= RANK[needed];

module.exports = { PERMISSIONS, selectMap, mapPermission, atLeast };
