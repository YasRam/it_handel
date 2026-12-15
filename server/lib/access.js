const db = require('../db');
const { canHere } = require('./permissions');

/**
 * Admin: any location. Everyone else: the locations they have a role in, and only if that role
 * allows what the current request does there (see lib/permissions.js).
 */
function canAccessLocation(user, locationId) {
  if (user.role === 'admin') return true;
  const lid = Number(locationId);
  if (!lid) return false;
  if (user.access) return !!user.access.byLocation[lid] && canHere(user, lid);
  return !!user.location_id && user.location_id === lid;
}

/** Locations the user may see something in (null = all, for admins). */
const userLocationIds = (user) => (user.role === 'admin' ? null : (user.access?.locations || (user.location_id ? [user.location_id] : [])));

/** Location of a device, derived from its place. */
async function deviceLocationId(device) {
  if (!device || !device.place_id) return null;
  const place = await db.get('SELECT location_id FROM places WHERE id = ?', device.place_id);
  return place ? place.location_id : null;
}

async function canAccessDevice(user, device) {
  if (user.role === 'admin') return true;
  const lid = await deviceLocationId(device);
  return lid !== null && canAccessLocation(user, lid);
}

module.exports = { canAccessLocation, canAccessDevice, deviceLocationId, userLocationIds };
