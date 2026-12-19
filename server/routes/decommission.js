const express = require('express');
const db = require('../db');
const { badRequest, forbidden, notFound, toId, cleanText } = require('../lib/http');
const { canAccessDevice, deviceLocationId } = require('../lib/access');
const { logActivity } = require('../lib/activity');
const { requireAuth, requireWriter } = require('../middleware/auth');
const { can, locationsWith, inList } = require('../lib/permissions');

// Mounted at /api: serves /decommission-requests and /decommissioned-devices
const router = express.Router();

function readInfo(body = {}) {
  return {
    technical_condition: cleanText(body.technical_condition, 'Technical condition', 1000),
    reason_for_decommissioning: cleanText(body.reason_for_decommissioning, 'Reason', 1000),
    decommissioning_date: cleanText(body.decommissioning_date, 'Date', 50),
  };
}

// Anyone who may make requests in the device's location may ask for it to be decommissioned.
router.post('/decommission-requests', requireAuth, requireWriter, async (req, res) => {
  const deviceId = toId(req.body?.device_id);
  if (!deviceId) throw badRequest('Device ID is required');
  const device = await db.get('SELECT * FROM devices WHERE id = ?', deviceId);
  if (!device) throw notFound('Device not found');
  if (!await canAccessDevice(req.user, device)) throw forbidden();
  if (!can(req.user, 'requests.create', await deviceLocationId(device))) throw forbidden('Insufficient permissions');
  if (await db.get("SELECT id FROM decommission_requests WHERE device_id = ? AND status = 'pending'", deviceId)) {
    throw badRequest('Decommission request already pending for this device');
  }
  const info = readInfo(req.body);
  const lastInsertRowid = await db.insert(`
    INSERT INTO decommission_requests (device_id, requested_by, technical_condition, reason_for_decommissioning, decommissioning_date, status)
    VALUES (?, ?, ?, ?, ?, 'pending')
  `, deviceId, req.user.id, info.technical_condition, info.reason_for_decommissioning, info.decommissioning_date);
  await logActivity(req.user.id, 'request_decommission', 'device', deviceId, await deviceLocationId(device));
  res.status(201).json(await db.get('SELECT * FROM decommission_requests WHERE id = ?', lastInsertRowid));
});

// Listing, approving and rejecting requests: see routes/requests.js (one place for every kind of request).

// Decommissioned devices of every location where the user may see devices (all for admins).
router.get('/decommissioned-devices', requireAuth, async (req, res) => {
  const base = 'SELECT dd.*, l.name AS location_name FROM decommissioned_devices dd LEFT JOIN locations l ON dd.location_id = l.id';
  const where = [];
  const params = [];
  const allowed = locationsWith(req.user, 'devices.view');
  if (allowed) {
    const f = inList('dd.location_id', allowed);
    where.push(f.sql);
    params.push(...f.params);
  }
  const lid = toId(req.query.location_id);
  if (lid) { where.push('dd.location_id = ?'); params.push(lid); }
  res.json(await db.all(`${base} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY dd.decommissioned_at DESC`, ...params));
});

module.exports = router;
