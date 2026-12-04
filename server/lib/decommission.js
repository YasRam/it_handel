const db = require('../db');
const { deviceLocationId } = require('./access');
const { logActivity } = require('./activity');

const insertDecommissioned = db.prepare(`
  INSERT INTO decommissioned_devices (original_device_id, location_id, type, model, serial_number, user, status,
    location, purchase_date, notes, technical_condition, reason_for_decommissioning, decommissioning_date)
  VALUES (?, ?, ?, ?, ?, ?, 'decommissioned', ?, ?, ?, ?, ?, ?)
`);

/**
 * Moves a device to decommissioned_devices and removes it from devices.
 * Runs in a single transaction: either everything happens or nothing does.
 * Any pending requests for the device are closed (the given requestId becomes 'approved').
 */
const decommissionDevice = db.transaction((device, info, actorId, requestId = null) => {
  const locId = deviceLocationId(device);
  const { lastInsertRowid } = insertDecommissioned.run(
    device.id, locId, device.type, device.model, device.serial_number, device.user,
    device.location, device.purchase_date, device.notes,
    info.technical_condition || null, info.reason_for_decommissioning || null, info.decommissioning_date || null
  );
  db.prepare('DELETE FROM devices WHERE id = ?').run(device.id);
  if (requestId) {
    db.prepare("UPDATE decommission_requests SET status = 'approved' WHERE id = ?").run(requestId);
  }
  db.prepare("UPDATE decommission_requests SET status = 'cancelled' WHERE device_id = ? AND status = 'pending'").run(device.id);
  logActivity(actorId, 'decommission', 'device', device.id, locId);
  return db.prepare('SELECT * FROM decommissioned_devices WHERE id = ?').get(lastInsertRowid);
});

module.exports = { decommissionDevice };
