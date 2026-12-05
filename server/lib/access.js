const db = require('../db');

/** Admin: any location. Everyone else: only the location they are assigned to. */
function canAccessLocation(user, locationId) {
  if (user.role === 'admin') return true;
  const lid = Number(locationId);
  return !!user.location_id && user.location_id === lid;
}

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

module.exports = { canAccessLocation, canAccessDevice, deviceLocationId };
