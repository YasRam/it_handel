const db = require('../db');

const insertActivity = db.prepare(
  'INSERT INTO activity_log (user_id, action, entity_type, entity_id, location_id, details) VALUES (?, ?, ?, ?, ?, ?)'
);

/** Records an action in the activity log. Never throws: logging must not break the request. */
function logActivity(userId, action, entityType, entityId, locationId, details = null) {
  try {
    insertActivity.run(
      userId,
      action,
      entityType,
      entityId || null,
      locationId || null,
      details ? JSON.stringify(details) : null
    );
  } catch (e) {
    console.error('logActivity error:', e);
  }
}

module.exports = { logActivity };
