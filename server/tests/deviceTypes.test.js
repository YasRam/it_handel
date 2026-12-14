/**
 * Device types: Arabic/English names, manual order, and extra fields that devices fill in.
 */
process.env.NODE_ENV = 'test';

const { describe, it } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const app = require('../app');
const db = require('../db');

async function admin() {
  const agent = request.agent(app);
  assert.strictEqual((await agent.post('/api/login').send({ username: 'admin', password: 'admin123' })).status, 200);
  return agent;
}
const mainPlace = async () => (await db.get("SELECT p.id FROM places p JOIN locations l ON p.location_id = l.id WHERE l.name = 'Main Office' ORDER BY p.id LIMIT 1")).id;

describe('Device types', () => {
  it('stores Arabic and English names; the internal name follows the English one', async () => {
    const agent = await admin();
    const res = await agent.post('/api/device-types').send({ name_en: 'Label Printer', name_ar: 'طابعة ملصقات', category: 'main' });
    assert.strictEqual(res.status, 201, JSON.stringify(res.body));
    assert.strictEqual(res.body.name, 'label printer');
    assert.strictEqual(res.body.name_ar, 'طابعة ملصقات');
    const upd = await agent.put(`/api/device-types/${res.body.id}`).send({ name_en: 'Badge Printer', name_ar: 'طابعة كروت' });
    assert.strictEqual(upd.body.name, 'badge printer');
    assert.strictEqual(upd.body.name_ar, 'طابعة كروت');
  });

  it('keeps a manual order', async () => {
    const agent = await admin();
    const list = (await agent.get('/api/device-types')).body;
    const reversed = list.map((t) => t.id).reverse();
    assert.strictEqual((await agent.put('/api/device-types/order').send({ ids: reversed })).status, 200);
    assert.deepStrictEqual((await agent.get('/api/device-types')).body.map((t) => t.id), reversed);
    assert.strictEqual((await agent.put('/api/device-types/order').send({ ids: reversed.slice(1) })).status, 400);
  });

  it('defines extra fields that devices of that type must fill in', async () => {
    const agent = await admin();
    const type = (await agent.post('/api/device-types').send({
      name_en: 'UPS unit',
      name_ar: 'يو بي إس',
      fields: [
        { label_en: 'Capacity (VA)', label_ar: 'القدرة', kind: 'number', required: true },
        { label_en: 'Battery date', label_ar: 'تاريخ البطارية', kind: 'date' },
        { label_en: 'Phase', label_ar: 'الفاز', kind: 'select', options: 'single, three' },
      ],
    })).body;
    assert.deepStrictEqual(type.fields.map((f) => f.key), ['capacity_va', 'battery_date', 'phase']);
    assert.deepStrictEqual(type.fields[2].options, ['single', 'three']);

    const place = await mainPlace();
    const missing = await agent.post('/api/devices').send({ type: 'ups unit', place_id: place });
    assert.strictEqual(missing.status, 400);
    const badNumber = await agent.post('/api/devices').send({ type: 'ups unit', place_id: place, fields: { capacity_va: 'lots' } });
    assert.strictEqual(badNumber.status, 400);
    const badChoice = await agent.post('/api/devices').send({ type: 'ups unit', place_id: place, fields: { capacity_va: '1500', phase: 'two' } });
    assert.strictEqual(badChoice.status, 400);

    const ok = await agent.post('/api/devices').send({ type: 'ups unit', place_id: place, fields: { capacity_va: '1500', phase: 'three', battery_date: '2026-01-31' } });
    assert.strictEqual(ok.status, 201, JSON.stringify(ok.body));
    assert.deepStrictEqual(ok.body.specs, { capacity_va: '1500', battery_date: '2026-01-31', phase: 'three' });

    // Editing other details keeps the values; sending a field changes only that one.
    const edited = await agent.put(`/api/devices/${ok.body.id}`).send({ model: 'APC' });
    assert.strictEqual(edited.body.specs.capacity_va, '1500');
    const changed = await agent.put(`/api/devices/${ok.body.id}`).send({ fields: { phase: 'single' } });
    assert.strictEqual(changed.status, 200, JSON.stringify(changed.body));
    assert.strictEqual(changed.body.specs.phase, 'single');
    assert.strictEqual(changed.body.specs.capacity_va, '1500');

    // Renaming a field keeps its key, so stored values stay attached.
    const renamed = await agent.put(`/api/device-types/${type.id}`).send({ name_en: 'UPS unit', fields: type.fields.map((f) => ({ ...f, label_en: `${f.label_en}!` })) });
    assert.deepStrictEqual(renamed.body.fields.map((f) => f.key), ['capacity_va', 'battery_date', 'phase']);
  });

  it('rejects bad field definitions', async () => {
    const agent = await admin();
    const bad = async (fields) => assert.strictEqual((await agent.post('/api/device-types').send({ name_en: `T${Math.random()}`, fields })).status, 400, JSON.stringify(fields));
    await bad([{ kind: 'text' }]);
    await bad([{ label_en: 'x', kind: 'colour' }]);
    await bad([{ label_en: 'x', kind: 'select', options: '' }]);
    await bad('nope');
  });
});
