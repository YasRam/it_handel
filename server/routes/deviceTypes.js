const express = require('express');
const db = require('../db');
const { badRequest, notFound, toId, cleanText } = require('../lib/http');
const { requireAuth, requireRole } = require('../middleware/auth');
const { logActivity } = require('../lib/activity');
const { fieldsByType, readFieldDefs, saveFieldDefs } = require('../lib/typeFields');

const router = express.Router();
const CATEGORIES = ['main', 'dependent', 'network', 'other'];

/** Category is optional; unknown values are rejected instead of silently ignored. */
function readCategory(value) {
  if (value === undefined || value === null || value === '') return undefined;
  if (!CATEGORIES.includes(value)) throw badRequest(`category must be one of: ${CATEGORIES.join(', ')}`);
  return value;
}

/** Display names; `undefined` when not sent, `null` to clear. */
const readDisplayName = (value, label) => (value === undefined ? undefined : (cleanText(value, label, 80) || null));

/**
 * The internal name (what devices store) comes from `name`, or else from the English name.
 * It is lower-case so lookups stay simple.
 */
function readInternalName(body) {
  const raw = body?.name !== undefined && body?.name !== '' ? body.name : body?.name_en;
  return cleanText(raw, 'Name', 50)?.toLowerCase();
}

async function getType(id) {
  const t = await db.get('SELECT id, name, name_ar, name_en, category, icon, position FROM device_types WHERE id = ?', id);
  if (!t) return null;
  return { ...t, fields: (await fieldsByType())[t.id] || [] };
}

router.use(requireAuth);

router.get('/', async (req, res) => {
  const types = await db.all('SELECT id, name, name_ar, name_en, category, icon, position FROM device_types ORDER BY position, name');
  const fields = await fieldsByType();
  res.json(types.map((t) => ({ ...t, fields: fields[t.id] || [] })));
});

router.post('/', requireRole('admin', 'provider'), async (req, res) => {
  const name = readInternalName(req.body);
  if (!name) throw badRequest('Name is required');
  if (await db.get('SELECT id FROM device_types WHERE LOWER(name) = ?', name)) throw badRequest('Device type already exists');
  const category = readCategory(req.body?.category) || 'other';
  const nameAr = readDisplayName(req.body?.name_ar, 'Arabic name');
  const nameEn = readDisplayName(req.body?.name_en, 'English name');
  const defs = req.body?.fields !== undefined ? readFieldDefs(req.body.fields) : [];
  const { next } = await db.get('SELECT COALESCE(MAX(position), 0) + 1 AS next FROM device_types');
  const id = await db.tx(async () => {
    const newId = await db.insert('INSERT INTO device_types (name, name_ar, name_en, category, position) VALUES (?, ?, ?, ?, ?)',
      name, nameAr ?? null, nameEn ?? null, category, next);
    await saveFieldDefs(newId, defs);
    return newId;
  });
  await logActivity(req.user.id, 'create', 'device_type', id, null, { name });
  res.status(201).json(await getType(id));
});

/** New order of the types: `ids` lists every type id, first to last. */
router.put('/order', requireRole('admin', 'provider'), async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(toId) : null;
  if (!ids || ids.some((x) => !x) || new Set(ids).size !== ids.length) throw badRequest('ids must list device type ids');
  const { c } = await db.get('SELECT COUNT(*) AS c FROM device_types');
  if (ids.length !== c) throw badRequest('ids must list every device type');
  await db.tx(async () => {
    for (const [i, id] of ids.entries()) {
      // eslint-disable-next-line no-await-in-loop
      await db.run('UPDATE device_types SET position = ? WHERE id = ?', i + 1, id);
    }
  });
  await logActivity(req.user.id, 'reorder', 'device_type', null, null, {});
  res.json({ ok: true });
});

router.put('/:id', requireRole('admin', 'provider'), async (req, res) => {
  const id = toId(req.params.id);
  if (!id || !await db.get('SELECT id FROM device_types WHERE id = ?', id)) throw notFound('Device type not found');
  const name = readInternalName(req.body);
  if (!name) throw badRequest('Name is required');
  if (await db.get('SELECT id FROM device_types WHERE LOWER(name) = ? AND id != ?', name, id)) {
    throw badRequest('Device type already exists');
  }
  const category = readCategory(req.body?.category);
  const nameAr = readDisplayName(req.body?.name_ar, 'Arabic name');
  const nameEn = readDisplayName(req.body?.name_en, 'English name');
  const defs = req.body?.fields !== undefined ? readFieldDefs(req.body.fields) : null;
  const old = await db.get('SELECT name, name_ar, name_en FROM device_types WHERE id = ?', id);
  await db.tx(async () => {
    await db.run('UPDATE device_types SET name = ?, name_ar = ?, name_en = ?, category = COALESCE(?, category) WHERE id = ?',
      name, nameAr === undefined ? old.name_ar : nameAr, nameEn === undefined ? old.name_en : nameEn, category ?? null, id);
    // Devices store the type by name: keep them pointing at the renamed type.
    if (old.name !== name) await db.run('UPDATE devices SET type = ? WHERE type = ?', name, old.name);
    if (defs) await saveFieldDefs(id, defs);
  });
  await logActivity(req.user.id, 'update', 'device_type', id, null, { name });
  res.json(await getType(id));
});

router.delete('/:id', requireRole('admin', 'provider'), async (req, res) => {
  const id = toId(req.params.id);
  const type = id && await db.get('SELECT name FROM device_types WHERE id = ?', id);
  if (!type) throw notFound('Device type not found');
  await db.run('DELETE FROM device_types WHERE id = ?', id);
  await logActivity(req.user.id, 'delete', 'device_type', id, null, { name: type.name });
  res.status(204).send();
});

module.exports = router;
