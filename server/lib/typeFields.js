const db = require('../db');
const { badRequest } = require('./http');

const FIELD_KINDS = ['text', 'number', 'date', 'select'];
const MAX_FIELDS = 40;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const publicField = (f) => ({
  id: f.id,
  key: f.key,
  label_ar: f.label_ar,
  label_en: f.label_en,
  kind: f.kind,
  options: f.options ? JSON.parse(f.options) : [],
  required: !!f.required,
});

/** Extra fields of one type, in order. */
async function fieldsOfType(typeName) {
  const rows = await db.all(`
    SELECT f.* FROM device_type_fields f JOIN device_types t ON f.type_id = t.id
    WHERE t.name = ? ORDER BY f.position, f.id
  `, typeName);
  return rows.map(publicField);
}

/** Extra fields of every type, keyed by type id. */
async function fieldsByType() {
  const out = {};
  (await db.all('SELECT * FROM device_type_fields ORDER BY type_id, position, id')).forEach((f) => {
    (out[f.type_id] ||= []).push(publicField(f));
  });
  return out;
}

const slug = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);

/** Validates the field definitions sent for a type. Existing keys are kept so stored values stay attached. */
function readFieldDefs(list) {
  if (!Array.isArray(list) || list.length > MAX_FIELDS) throw badRequest(`fields must be a list of at most ${MAX_FIELDS}`);
  const seen = new Set();
  return list.map((f, i) => {
    const labelAr = String(f?.label_ar || '').trim().slice(0, 80);
    const labelEn = String(f?.label_en || '').trim().slice(0, 80);
    if (!labelAr && !labelEn) throw badRequest('Every field needs a name');
    const kind = f?.kind || 'text';
    if (!FIELD_KINDS.includes(kind)) throw badRequest(`field type must be one of: ${FIELD_KINDS.join(', ')}`);
    let options = [];
    if (kind === 'select') {
      options = (Array.isArray(f.options) ? f.options : String(f.options || '').split(','))
        .map((o) => String(o).trim().slice(0, 80)).filter(Boolean);
      if (!options.length || options.length > 50) throw badRequest('A list field needs 1 to 50 choices');
    }
    let key = String(f?.key || '').trim() || slug(labelEn) || `field_${i + 1}`;
    if (!/^[a-z0-9_]{1,40}$/.test(key)) throw badRequest('Invalid field key');
    while (seen.has(key)) key = `${key}_${i + 1}`;
    seen.add(key);
    return { key, label_ar: labelAr || null, label_en: labelEn || null, kind, options, required: !!f?.required, position: i };
  });
}

/** Replaces a type's field definitions. Values of removed fields stay in device_specs as plain specs. */
async function saveFieldDefs(typeId, defs) {
  await db.run('DELETE FROM device_type_fields WHERE type_id = ?', typeId);
  for (const d of defs) {
    // eslint-disable-next-line no-await-in-loop
    await db.run(`INSERT INTO device_type_fields (type_id, key, label_ar, label_en, kind, options, required, position)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    typeId, d.key, d.label_ar, d.label_en, d.kind, d.options.length ? JSON.stringify(d.options) : null, d.required, d.position);
  }
}

/**
 * Checks a device's values for its type's fields. `partial` skips required checks for fields not sent
 * (used when other parts of a device are edited). Returns [{ key, value }] for the fields sent.
 */
function readFieldValues(defs, values, { partial = false } = {}) {
  if (values !== undefined && (values === null || typeof values !== 'object' || Array.isArray(values))) {
    throw badRequest('fields must be an object');
  }
  const v = values || {};
  const out = [];
  defs.forEach((d) => {
    const name = d.label_en || d.label_ar || d.key;
    const sent = Object.prototype.hasOwnProperty.call(v, d.key);
    const raw = sent && v[d.key] !== null ? String(v[d.key]).trim() : '';
    if (!raw) {
      if (d.required && (!partial || sent)) throw badRequest(`${name} is required`);
      if (sent) out.push({ key: d.key, value: '' });
      return;
    }
    if (raw.length > 500) throw badRequest(`${name} is too long`);
    if (d.kind === 'number' && !Number.isFinite(Number(raw))) throw badRequest(`${name} must be a number`);
    if (d.kind === 'date' && !DATE_RE.test(raw)) throw badRequest(`${name} must be a date`);
    if (d.kind === 'select' && !d.options.includes(raw)) throw badRequest(`${name}: choose one of the listed values`);
    out.push({ key: d.key, value: raw });
  });
  return out;
}

/** Writes field values into device_specs (empty value removes it). */
async function saveFieldValues(deviceId, values) {
  for (const { key, value } of values) {
    // eslint-disable-next-line no-await-in-loop
    await db.run('DELETE FROM device_specs WHERE device_id = ? AND key = ?', deviceId, key);
    if (value) {
      // eslint-disable-next-line no-await-in-loop
      const { n } = await db.get('SELECT COUNT(*) AS n FROM device_specs WHERE device_id = ?', deviceId);
      // eslint-disable-next-line no-await-in-loop
      await db.run('INSERT INTO device_specs (device_id, key, value, position) VALUES (?, ?, ?, ?)', deviceId, key, value, n);
    }
  }
}

module.exports = { FIELD_KINDS, fieldsOfType, fieldsByType, readFieldDefs, saveFieldDefs, readFieldValues, saveFieldValues };
