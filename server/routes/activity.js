const express = require('express');
const db = require('../db');
const { toId } = require('../lib/http');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

router.get('/', requireAuth, requireRole('admin'), (req, res) => {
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
    conditions.push("a.created_at >= datetime('now', ?)");
    params.push(`-${Math.min(days, 3650)} days`);
  }
  let sql = `SELECT a.*, u.username, u.role AS user_role, l.name AS location_name
             FROM activity_log a LEFT JOIN users u ON a.user_id = u.id LEFT JOIN locations l ON a.location_id = l.id`;
  if (conditions.length) sql += ` WHERE ${conditions.join(' AND ')}`;
  sql += ' ORDER BY a.created_at DESC LIMIT ?';
  res.json(db.prepare(sql).all(...params, limit));
});

module.exports = router;
