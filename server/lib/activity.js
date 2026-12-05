const db = require('../db');


/** Records an action in the activity log. Never throws: logging must not break the request. */
async function logActivity(userId, action, entityType, entityId, locationId, details = null) {
  try {
    await db.run(
      'INSERT INTO activity_log (user_id, action, entity_type, entity_id, location_id, details) VALUES (?, ?, ?, ?, ?, ?)',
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
