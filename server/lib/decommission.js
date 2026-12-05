const db = require('../db');
const { deviceLocationId } = require('./access');
const { logActivity } = require('./activity');

/**
 * Moves a device to decommissioned_devices and removes it from devices.
 * Runs in a single transaction: either everything happens or nothing does.
 * Any pending requests for the device are closed (the given requestId becomes 'approved').
 */
function decommissionDevice(device, info, actorId, requestId = null) {
  return db.tx(async () => {
    const locId = await deviceLocationId(device);
    const id = await db.insert(`
      INSERT INTO decommissioned_devices (original_device_id, location_id, type, model, serial_number, "user", status,
        location, purchase_date, notes, technical_condition, reason_for_decommissioning, decommissioning_date, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'decommissioned', ?, ?, ?, ?, ?, ?, ?)
    `, device.id, locId, device.type, device.model, device.serial_number, device.user,
    device.location, device.purchase_date, device.notes,
    info.technical_condition || null, info.reason_for_decommissioning || null, info.decommissioning_date || null,
    device.created_at || null);
    if (requestId) {
      await db.run("UPDATE decommission_requests SET status = 'approved' WHERE id = ?", requestId);
    }
    await db.run("UPDATE decommission_requests SET status = 'cancelled' WHERE device_id = ? AND status = 'pending'", device.id);
    await db.run('DELETE FROM devices WHERE id = ?', device.id);
    await logActivity(actorId, 'decommission', 'device', device.id, locId);
    return db.get('SELECT * FROM decommissioned_devices WHERE id = ?', id);
  });
}

module.exports = { decommissionDevice };
