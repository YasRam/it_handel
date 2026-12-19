const express = require('express');
const db = require('../db');
const { badRequest, forbidden, notFound, toId, cleanText } = require('../lib/http');
const { deviceLocationId } = require('../lib/access');
const { decommissionDevice } = require('../lib/decommission');
const { logActivity } = require('../lib/activity');
const { requireAuth } = require('../middleware/auth');
const { can, locationsWith, inList } = require('../lib/permissions');
const { notify } = require('../lib/notify');

/**
 * Requests that need approval: purchase, upgrade, transfer — and decommissioning, which keeps
 * its own table but is listed and decided here too, so there is one place for all requests.
 */
const router = express.Router();
router.use(requireAuth);

const KINDS = ['purchase', 'upgrade', 'transfer', 'decommission'];

const requestSelect = `
  SELECT r.id, r.kind, r.status, r.location_id, l.name AS location_name, r.device_id, d.type AS device_type,
         d.model AS device_model, d.serial_number AS device_serial, r.target_place_id, tp.name AS target_place_name,
         tl.name AS target_location_name, r.title, r.details, r.quantity, r.estimated_cost,
         r.requested_by, rq.username AS requested_by_name, r.decided_by, dc.username AS decided_by_name,
         r.decided_at, r.decision_note, r.created_at
  FROM requests r
  JOIN locations l ON r.location_id = l.id
  LEFT JOIN devices d ON r.device_id = d.id
  LEFT JOIN places tp ON r.target_place_id = tp.id
  LEFT JOIN locations tl ON tp.location_id = tl.id
  LEFT JOIN users rq ON r.requested_by = rq.id
  LEFT JOIN users dc ON r.decided_by = dc.id
`;

const decommissionSelect = `
  SELECT dr.id, 'decommission' AS kind, dr.status, p.location_id, l.name AS location_name, dr.device_id,
         d.type AS device_type, d.model AS device_model, d.serial_number AS device_serial,
         NULL AS target_place_id, NULL AS target_place_name, NULL AS target_location_name,
         COALESCE(dr.reason_for_decommissioning, '') AS title, dr.technical_condition AS details,
         NULL AS quantity, NULL AS estimated_cost, dr.requested_by, rq.username AS requested_by_name,
         NULL AS decided_by, NULL AS decided_by_name, NULL AS decided_at, NULL AS decision_note, dr.created_at
  FROM decommission_requests dr
  LEFT JOIN devices d ON dr.device_id = d.id
  LEFT JOIN places p ON d.place_id = p.id
  LEFT JOIN locations l ON p.location_id = l.id
  LEFT JOIN users rq ON dr.requested_by = rq.id
`;

/**
 * Requests the user may see: their own, and every request in locations where they may approve
 * or view requests. `status`: pending (default) or all.
 */
router.get('/', async (req, res) => {
  const all = req.query.status === 'all';
  const seeAll = [...new Set([...(locationsWith(req.user, 'requests.approve') || [-1]), ...(locationsWith(req.user, 'requests.view') || [-1])])];
  const admin = locationsWith(req.user, 'requests.approve') === null;
  const scope = (locCol, byCol) => {
    if (admin) return { sql: 'TRUE', params: [] };
    const f = inList(locCol, seeAll.filter((x) => x > 0));
    return { sql: `(${f.sql} OR ${byCol} = ?)`, params: [...f.params, req.user.id] };
  };
  const a = scope('r.location_id', 'r.requested_by');
  const b = scope('p.location_id', 'dr.requested_by');
  const rows = [
    ...await db.all(`${requestSelect} WHERE ${a.sql} ${all ? '' : "AND r.status = 'pending'"}`, ...a.params),
    ...await db.all(`${decommissionSelect} WHERE ${b.sql} ${all ? '' : "AND dr.status = 'pending'"}`, ...b.params),
  ].sort((x, y) => new Date(y.created_at) - new Date(x.created_at));
  res.json(rows.map((r) => ({
    ...r,
    estimated_cost: r.estimated_cost === null ? null : Number(r.estimated_cost),
    can_decide: r.status === 'pending' && !!r.location_id && can(req.user, 'requests.approve', r.location_id),
    can_cancel: r.status === 'pending' && r.kind !== 'decommission' && r.requested_by === req.user.id,
  })));
});

/** Every location and place, by name: a transfer can go anywhere, even where the user cannot see devices. */
router.get('/targets', async (req, res) => {
  if (!can(req.user, 'requests.create')) throw forbidden();
  const places = await db.all('SELECT p.id, p.name, p.location_id, l.name AS location_name FROM places p JOIN locations l ON p.location_id = l.id ORDER BY l.name, p.name');
  res.json(places);
});

router.post('/', async (req, res) => {
  const b = req.body || {};
  const kind = b.kind;
  if (!['purchase', 'upgrade', 'transfer'].includes(kind)) throw badRequest('kind must be purchase, upgrade or transfer');
  const title = cleanText(b.title, 'Title', 200);
  const details = cleanText(b.details, 'Details', 2000) || null;
  let locationId = toId(b.location_id);
  let deviceId = null;
  let targetPlaceId = null;
  if (kind !== 'purchase') {
    deviceId = toId(b.device_id);
    const device = deviceId && await db.get('SELECT * FROM devices WHERE id = ?', deviceId);
    if (!device) throw badRequest('Choose a device');
    locationId = await deviceLocationId(device);
  }
  if (!locationId || !await db.get('SELECT id FROM locations WHERE id = ?', locationId)) throw badRequest('Choose a location');
  if (!can(req.user, 'requests.create', locationId)) throw forbidden('You cannot make requests in this location');
  if (kind === 'transfer') {
    targetPlaceId = toId(b.target_place_id);
    const place = targetPlaceId && await db.get('SELECT id FROM places WHERE id = ?', targetPlaceId);
    if (!place) throw badRequest('Choose where the device goes');
  }
  if (!title && kind !== 'transfer') throw badRequest('Title is required');
  const quantity = b.quantity === undefined || b.quantity === '' || b.quantity === null ? null : Number(b.quantity);
  if (quantity !== null && (!Number.isInteger(quantity) || quantity < 1 || quantity > 100000)) throw badRequest('Quantity must be a whole number');
  const cost = b.estimated_cost === undefined || b.estimated_cost === '' || b.estimated_cost === null ? null : Number(b.estimated_cost);
  if (cost !== null && (!Number.isFinite(cost) || cost < 0 || cost > 1e10)) throw badRequest('Invalid cost');
  if (deviceId && await db.get("SELECT id FROM requests WHERE device_id = ? AND kind = ? AND status = 'pending'", deviceId, kind)) {
    throw badRequest('A request like this is already waiting for this device');
  }

  const id = await db.insert(`
    INSERT INTO requests (kind, location_id, device_id, target_place_id, title, details, quantity, estimated_cost, requested_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, kind, locationId, deviceId, targetPlaceId, title || '', details, quantity, cost, req.user.id);
  await logActivity(req.user.id, 'create', 'request', id, locationId, { kind, title });
  await notify.approvers(locationId, { kind: 'request', id, title: title || kind, by: req.user.id });
  res.status(201).json(await db.get(`${requestSelect} WHERE r.id = ?`, id));
});

async function loadPending(req) {
  const { kind } = req.params;
  if (!KINDS.includes(kind)) throw notFound('Request not found');
  const id = toId(req.params.id);
  const table = kind === 'decommission' ? 'decommission_requests' : 'requests';
  const rec = id && await db.get(`SELECT * FROM ${table} WHERE id = ? AND status = 'pending'${kind === 'decommission' ? '' : ' AND kind = ?'}`, ...(kind === 'decommission' ? [id] : [id, kind]));
  if (!rec) throw notFound('Request not found or already processed');
  const device = rec.device_id ? await db.get('SELECT * FROM devices WHERE id = ?', rec.device_id) : null;
  const locationId = kind === 'decommission' ? await deviceLocationId(device) : rec.location_id;
  return { kind, rec, device, locationId };
}

const decide = (approve) => async (req, res) => {
  const { kind, rec, device, locationId } = await loadPending(req);
  if (!locationId || !can(req.user, 'requests.approve', locationId)) throw forbidden('Insufficient permissions');
  const note = cleanText(req.body?.note, 'Note', 1000) || null;

  if (kind === 'decommission') {
    if (!device) throw notFound('Device not found');
    if (approve) await decommissionDevice(device, rec, req.user.id, rec.id);
    else {
      await db.run("UPDATE decommission_requests SET status = 'rejected' WHERE id = ?", rec.id);
      await logActivity(req.user.id, 'reject_decommission', 'device', device.id, locationId);
    }
  } else {
    await db.tx(async () => {
      await db.run('UPDATE requests SET status = ?, decided_by = ?, decided_at = now(), decision_note = ? WHERE id = ?',
        approve ? 'approved' : 'rejected', req.user.id, note, rec.id);
      if (approve && kind === 'transfer') {
        if (!device) throw badRequest('The device no longer exists');
        const target = await db.get('SELECT id FROM places WHERE id = ?', rec.target_place_id);
        if (!target) throw badRequest('The target place no longer exists');
        // Moving to another place takes the device off the floor map it was on.
        await db.run('UPDATE devices SET place_id = ?, map_x = NULL, map_y = NULL WHERE id = ?', target.id, device.id);
      }
      if (approve && (kind === 'purchase' || kind === 'upgrade')) {
        // Follow-up task for whoever buys or does the upgrade.
        await db.insert("INSERT INTO todos (text, status, type, location_id, created_by) VALUES (?, 'task', 'user', ?, ?)",
          `${kind === 'purchase' ? '🛒' : '⬆'} ${rec.title}${rec.quantity ? ` × ${rec.quantity}` : ''}`.slice(0, 1000), locationId, req.user.id);
      }
    });
    await logActivity(req.user.id, approve ? 'approve' : 'reject', 'request', rec.id, locationId, { kind, title: rec.title });
  }
  if (rec.requested_by) await notify.user(rec.requested_by, { kind: approve ? 'request_approved' : 'request_rejected', id: rec.id, title: rec.title || kind });
  res.json({ ok: true });
};

router.post('/:kind/:id/approve', decide(true));
router.post('/:kind/:id/reject', decide(false));

router.post('/:kind/:id/cancel', async (req, res) => {
  const { kind, rec, locationId } = await loadPending(req);
  if (kind === 'decommission' || rec.requested_by !== req.user.id) throw forbidden();
  await db.run("UPDATE requests SET status = 'cancelled' WHERE id = ?", rec.id);
  await logActivity(req.user.id, 'cancel', 'request', rec.id, locationId, { kind });
  res.json({ ok: true });
});

module.exports = router;
