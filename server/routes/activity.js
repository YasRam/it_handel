const express = require('express');
const db = require('../db');
const { toId, badRequest, notFound } = require('../lib/http');
const { logActivity } = require('../lib/activity');
const { changesOf, laterConflicts, revert } = require('../lib/undo');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

router.get('/', requireAuth, requireRole('admin'), async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 500);
  const lid = toId(req.query.location_id);
  const days = parseInt(req.query.since, 10);

  const conditions = [];
  const params = [];
  if (lid) {
    conditions.push('a.location_id = ?');
    params.push(lid);
  }
  if (days > 0) {
    conditions.push("a.created_at >= now() - (? * interval '1 day')");
    params.push(Math.min(days, 3650));
  }
  // can_undo: the action changed recorded data and has not been undone yet.
  let sql = `SELECT a.*, u.username, u.role AS user_role, l.name AS location_name, ub.username AS undone_by_name,
               (a.undone_at IS NULL AND a.action != 'undo' AND EXISTS (SELECT 1 FROM row_history h WHERE h.tx_id = a.tx_id)) AS can_undo
             FROM activity_log a LEFT JOIN users u ON a.user_id = u.id LEFT JOIN locations l ON a.location_id = l.id
             LEFT JOIN users ub ON a.undone_by = ub.id`;
  if (conditions.length) sql += ` WHERE ${conditions.join(' AND ')}`;
  sql += ' ORDER BY a.created_at DESC LIMIT ?';
  res.json(await db.all(sql, ...params, limit));
});

/**
 * Undo one action. If later actions changed the same data, the answer is 409 with how many changes
 * would be overwritten; send { force: true } to undo anyway.
 */
router.post('/:id/undo', requireAuth, requireRole('admin'), async (req, res) => {
  const id = toId(req.params.id);
  const entry = id && await db.get('SELECT * FROM activity_log WHERE id = ?', id);
  if (!entry) throw notFound('Activity not found');
  if (entry.undone_at) throw badRequest('This action was already undone');
  const changes = entry.tx_id ? await changesOf(entry.tx_id) : [];
  if (!changes.length) throw badRequest('Nothing recorded to undo for this action');
  const conflicts = await laterConflicts(changes);
  if (conflicts && req.body?.force !== true) {
    return res.status(409).json({ error: 'Later changes touched the same data', conflicts });
  }
  try {
    await db.tx(async () => {
      await revert(changes);
      await db.run('UPDATE activity_log SET undone_at = now(), undone_by = ? WHERE id = ?', req.user.id, entry.id);
      await logActivity(req.user.id, 'undo', entry.entity_type, entry.entity_id, entry.location_id, { activity: entry.id, action: entry.action });
    });
  } catch (e) {
    if (e.details) return res.status(409).json({ error: e.message, details: e.details.slice(0, 5) });
    throw e;
  }
  return res.json({ ok: true, changes: changes.length });
});

module.exports = router;
