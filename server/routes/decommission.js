const express = require('express');
const db = require('../db');
const { badRequest, forbidden, notFound, toId, cleanText } = require('../lib/http');
const { canAccessDevice, canAccessLocation, deviceLocationId } = require('../lib/access');
const { decommissionDevice } = require('../lib/decommission');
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

/** Pending request + its device, checked against the current user's location. */
async function loadPendingRequest(req) {
  const id = toId(req.params.id);
  const rec = id && await db.get("SELECT * FROM decommission_requests WHERE id = ? AND status = 'pending'", id);
  if (!rec) throw notFound('Request not found or already processed');
  const device = await db.get('SELECT * FROM devices WHERE id = ?', rec.device_id);
  if (!device) {
    await db.run("UPDATE decommission_requests SET status = 'cancelled' WHERE id = ?", rec.id);
    throw notFound('Device not found');
  }
  if (!await canAccessDevice(req.user, device)) throw forbidden('This request belongs to another location');
  return { rec, device };
}

async function assertApprover(user, device) {
  if (!can(user, 'requests.approve', await deviceLocationId(device))) throw forbidden('Insufficient permissions');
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

// Admin sees all pending requests; provider only those for devices in their location.
router.get('/decommission-requests', requireAuth, async (req, res) => {
  const base = `
    SELECT dr.*, d.type, d.model, d.serial_number, u.username AS requested_by_name, p.location_id
    FROM decommission_requests dr
    JOIN devices d ON dr.device_id = d.id
    JOIN users u ON dr.requested_by = u.id
    LEFT JOIN places p ON d.place_id = p.id
    WHERE dr.status = 'pending'`;
  const allowed = locationsWith(req.user, 'requests.approve');
  if (!allowed) return res.json(await db.all(`${base} ORDER BY dr.created_at DESC`));
  const f = inList('p.location_id', allowed);
  return res.json(await db.all(`${base} AND ${f.sql} ORDER BY dr.created_at DESC`, ...f.params));
});

router.post('/decommission-requests/:id/approve', requireAuth, async (req, res) => {
  if (!can(req.user, 'requests.approve')) throw forbidden('Insufficient permissions');
  const { rec, device } = await loadPendingRequest(req);
  await assertApprover(req.user, device);
  const moved = await decommissionDevice(device, rec, req.user.id, rec.id);
  res.json({ request: { ...rec, status: 'approved' }, device: moved });
});

router.post('/decommission-requests/:id/reject', requireAuth, async (req, res) => {
  if (!can(req.user, 'requests.approve')) throw forbidden('Insufficient permissions');
  const { rec, device } = await loadPendingRequest(req);
  await assertApprover(req.user, device);
  await db.run("UPDATE decommission_requests SET status = 'rejected' WHERE id = ?", rec.id);
  await logActivity(req.user.id, 'reject_decommission', 'device', device.id, await deviceLocationId(device));
  res.json({ ...rec, status: 'rejected' });
});

router.get('/decommissioned-devices', requireAuth, async (req, res) => {
  const base = 'SELECT dd.*, l.name AS location_name FROM decommissioned_devices dd LEFT JOIN locations l ON dd.location_id = l.id';
  let lid = null;
  if (req.user.role === 'admin') {
    lid = toId(req.query.location_id);
  } else {
    if (!req.user.location_id) return res.json([]);
    lid = req.user.location_id;
    if (req.query.location_id && !canAccessLocation(req.user, req.query.location_id)) throw forbidden();
  }
  const rows = lid
    ? await db.all(`${base} WHERE dd.location_id = ? ORDER BY dd.decommissioned_at DESC`, lid)
    : await db.all(`${base} ORDER BY dd.decommissioned_at DESC`);
  res.json(rows);
});

module.exports = router;
