const express = require('express');
const db = require('../db');
const { badRequest, forbidden, notFound, toId, cleanText } = require('../lib/http');
const { canAccessDevice, canAccessLocation, deviceLocationId } = require('../lib/access');
const { decommissionDevice } = require('../lib/decommission');
const { logActivity } = require('../lib/activity');
const { requireAuth, requireRole, requireWriter } = require('../middleware/auth');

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
function loadPendingRequest(req) {
  const id = toId(req.params.id);
  const rec = id && db.prepare("SELECT * FROM decommission_requests WHERE id = ? AND status = 'pending'").get(id);
  if (!rec) throw notFound('Request not found or already processed');
  const device = db.prepare('SELECT * FROM devices WHERE id = ?').get(rec.device_id);
  if (!device) {
    db.prepare("UPDATE decommission_requests SET status = 'cancelled' WHERE id = ?").run(rec.id);
    throw notFound('Device not found');
  }
  if (!canAccessDevice(req.user, device)) throw forbidden('This request belongs to another location');
  return { rec, device };
}

// Any non-viewer may request decommissioning of a device in their own location.
router.post('/decommission-requests', requireAuth, requireWriter, (req, res) => {
  const deviceId = toId(req.body?.device_id);
  if (!deviceId) throw badRequest('Device ID is required');
  const device = db.prepare('SELECT * FROM devices WHERE id = ?').get(deviceId);
  if (!device) throw notFound('Device not found');
  if (!canAccessDevice(req.user, device)) throw forbidden();
  if (db.prepare("SELECT id FROM decommission_requests WHERE device_id = ? AND status = 'pending'").get(deviceId)) {
    throw badRequest('Decommission request already pending for this device');
  }
  const info = readInfo(req.body);
  const { lastInsertRowid } = db.prepare(`
    INSERT INTO decommission_requests (device_id, requested_by, technical_condition, reason_for_decommissioning, decommissioning_date, status)
    VALUES (?, ?, ?, ?, ?, 'pending')
  `).run(deviceId, req.user.id, info.technical_condition, info.reason_for_decommissioning, info.decommissioning_date);
  logActivity(req.user.id, 'request_decommission', 'device', deviceId, deviceLocationId(device));
  res.status(201).json(db.prepare('SELECT * FROM decommission_requests WHERE id = ?').get(lastInsertRowid));
});

// Admin sees all pending requests; provider only those for devices in their location.
router.get('/decommission-requests', requireAuth, requireRole('admin', 'provider'), (req, res) => {
  const base = `
    SELECT dr.*, d.type, d.model, d.serial_number, u.username AS requested_by_name, p.location_id
    FROM decommission_requests dr
    JOIN devices d ON dr.device_id = d.id
    JOIN users u ON dr.requested_by = u.id
    LEFT JOIN places p ON d.place_id = p.id
    WHERE dr.status = 'pending'`;
  const rows = req.user.role === 'admin'
    ? db.prepare(`${base} ORDER BY dr.created_at DESC`).all()
    : db.prepare(`${base} AND p.location_id = ? ORDER BY dr.created_at DESC`).all(req.user.location_id || -1);
  res.json(rows);
});

router.post('/decommission-requests/:id/approve', requireAuth, requireRole('admin', 'provider'), (req, res) => {
  const { rec, device } = loadPendingRequest(req);
  const moved = decommissionDevice(device, rec, req.user.id, rec.id);
  res.json({ request: { ...rec, status: 'approved' }, device: moved });
});

router.post('/decommission-requests/:id/reject', requireAuth, requireRole('admin', 'provider'), (req, res) => {
  const { rec, device } = loadPendingRequest(req);
  db.prepare("UPDATE decommission_requests SET status = 'rejected' WHERE id = ?").run(rec.id);
  logActivity(req.user.id, 'reject_decommission', 'device', device.id, deviceLocationId(device));
  res.json({ ...rec, status: 'rejected' });
});

router.get('/decommissioned-devices', requireAuth, (req, res) => {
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
    ? db.prepare(`${base} WHERE dd.location_id = ? ORDER BY dd.decommissioned_at DESC`).all(lid)
    : db.prepare(`${base} ORDER BY dd.decommissioned_at DESC`).all();
  res.json(rows);
});

module.exports = router;
