// Full floor-map workflow through the UI: add a map, place devices, link, specs, components,
// multi-select move with undo, and Excel / PDF / Word exports.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { login, openTab, watchErrors, openMap: openMapByName } = require('./helpers');

const PLAN = path.join(__dirname, 'fixtures', 'plan.png');
const MAP_NAME = 'E2E Ground floor';

test.describe.configure({ mode: 'serial' });

async function openMap(page) {
  await openTab(page, 'maps');
  const existing = (await (await page.request.get('/api/maps')).json()).some((m) => m.name === MAP_NAME);
  if (!existing) {
    await page.locator('.fm-top .add-btn').click();
    const form = page.locator('#fm-map-form');
    // A place without a map: add one first so the test does not depend on seed data.
    const places = await (await page.request.get('/api/places')).json();
    const maps = await (await page.request.get('/api/maps')).json();
    if (!places.some((p) => !maps.some((m) => m.place_id === p.id))) {
      await page.request.post('/api/places', { data: { location_id: places[0].location_id, name: `E2E place ${Date.now()}` } });
      await page.locator('.fm-modal .cancel-btn').click();
      await page.locator('.fm-top .add-btn').click();
    }
    await form.locator('input').first().fill(MAP_NAME);
    await form.locator('input[type="file"]').setInputFiles(PLAN);
    await page.locator('.fm-modal-footer .add-btn').click();
  }
  await expect(page.locator('.fm-modal')).toHaveCount(0);
  await openMapByName(page, MAP_NAME);
  await expect.poll(() => page.locator('.fm-canvas img').evaluate((i) => i.naturalWidth)).toBeGreaterThan(0);
}

async function clickMapAt(page, fx, fy) {
  const box = await page.locator('.fm-canvas').boundingBox();
  await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
}

async function addDevice(page, type, label, fx, fy) {
  await page.locator('.fm-bar .add-btn').click();
  const form = page.locator('#fm-device-form');
  await form.locator('select').first().selectOption(type);
  await form.locator('input').first().fill(label);
  await page.locator('.fm-modal-footer .add-btn').click();
  await expect(page.locator('.fm-hint')).toBeVisible();
  await clickMapAt(page, fx, fy);
  await expect(page.locator(`.fm-pin[aria-label="${label}"]`)).toBeVisible();
}

const pinCenter = async (page, label) => {
  const b = await page.locator(`.fm-pin[aria-label="${label}"]`).boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

test('add a map and place devices on it', async ({ page }) => {
  const watch = watchErrors(page);
  await login(page, 'admin');
  await openMap(page);
  await addDevice(page, 'pc', 'E2E Reception PC', 0.2, 0.3);
  await addDevice(page, 'printer', 'E2E Reception printer', 0.26, 0.3);
  await addDevice(page, 'internet point', 'E2E Wall socket', 0.2, 0.4);
  watch.check();
});

test('link, specs, internet source and components', async ({ page }) => {
  await login(page, 'admin');
  await openMap(page);

  // Printer depends on the nearest PC.
  await page.locator('.fm-row-btn', { hasText: 'E2E Reception printer' }).click();
  await page.locator('.fm-sec .fm-row .cancel-btn', { hasText: 'E2E Reception PC' }).click();
  await expect(page.locator('.fm-sec .fm-list')).toContainText('E2E Reception PC');

  // PC: specs + internet source.
  await page.locator('.fm-row-btn', { hasText: 'E2E Reception PC' }).click();
  await page.locator('.fm-acts .cancel-btn').first().click();
  const form = page.locator('#fm-device-form');
  await form.locator('fieldset').nth(0).locator('select').nth(0).selectOption('cable');
  await form.locator('fieldset').nth(0).locator('select').nth(1).selectOption({ label: 'E2E Wall socket' });
  await form.locator('fieldset').nth(1).locator('button', { hasText: 'Common properties' }).click();
  await form.locator('.fm-spec').nth(0).locator('input').nth(1).fill('Core i5');
  await form.locator('.fm-spec').nth(1).locator('input').nth(1).fill('8 GB');
  await page.locator('.fm-modal-footer .add-btn').click();
  await expect(page.locator('.fm-side .fm-card').first()).toContainText('Core i5');
  await expect(page.locator('.fm-side .fm-card').first()).toContainText('Cable');
  await expect(page.locator('.fm-side .fm-card').first()).toContainText('E2E Reception printer'); // dependent

  // Component installed on the PC, then removed back to the inventory.
  await page.locator('.fm-side .fm-card').first().locator('button', { hasText: 'New component' }).click();
  await page.locator('#fm-comp-form input').first().fill('RAM');
  await page.locator('#fm-comp-form input').nth(1).fill('8GB DDR4');
  await page.locator('.fm-modal-footer .add-btn').click();
  await expect(page.locator('.fm-side .fm-card').first()).toContainText('8GB DDR4');
  await page.locator('.fm-side .fm-card').first().locator('button', { hasText: 'Remove' }).first().click();
  await page.locator('.fm-tabs button').nth(1).click();
  await expect(page.locator('.fm-side')).toContainText('In inventory');
});

test('box-select several devices, move them together, then undo', async ({ page }) => {
  await login(page, 'admin');
  await openMap(page);
  const before = await (await page.request.get(`/api/maps/${await currentMapId(page)}`)).json();
  const pos = (data, label) => data.devices.find((d) => d.label === label);

  await page.locator('.fm-seg button').nth(1).click(); // "Select" mode
  const a = await pinCenter(page, 'E2E Reception PC');
  const b = await pinCenter(page, 'E2E Reception printer');
  await page.mouse.move(Math.min(a.x, b.x) - 25, Math.min(a.y, b.y) - 25);
  await page.mouse.down();
  await page.mouse.move(Math.max(a.x, b.x) + 25, Math.max(a.y, b.y) + 25, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('.fm-selbar')).toContainText('2');

  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x + 60, a.y + 40, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('.fm-toast')).toBeVisible();

  const moved = await (await page.request.get(`/api/maps/${await currentMapId(page)}`)).json();
  for (const label of ['E2E Reception PC', 'E2E Reception printer']) {
    expect(pos(moved, label).map_x).toBeGreaterThan(pos(before, label).map_x);
  }

  await page.locator('.fm-bar button', { hasText: 'Undo' }).click();
  await expect.poll(async () => pos(await (await page.request.get(`/api/maps/${await currentMapId(page)}`)).json(), 'E2E Reception PC').map_x)
    .toBeCloseTo(pos(before, 'E2E Reception PC').map_x, 3);
});

async function currentMapId(page) {
  const maps = await (await page.request.get('/api/maps')).json();
  return maps.find((m) => m.name === MAP_NAME).id;
}

for (const [label, ext, magic] of [['Excel', 'xlsx', 'PK'], ['PDF', 'pdf', '%PDF'], ['Word', 'docx', 'PK']]) {
  test(`export ${label}`, async ({ page }) => {
    await login(page, 'admin');
    await openMap(page);
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 45_000 }),
      page.locator('.fm-export button', { hasText: label }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(new RegExp(`\\.${ext}$`));
    const file = await download.path();
    const buf = fs.readFileSync(file);
    expect(buf.length).toBeGreaterThan(1000);
    expect(buf.slice(0, magic.length).toString()).toBe(magic);
  });
}

test('export in Arabic keeps Arabic text', async ({ page }) => {
  await login(page, 'admin', 'ar');
  await openMap(page);
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 45_000 }),
    page.locator('.fm-export button', { hasText: 'Word' }).click(),
  ]);
  const JSZip = require('jszip');
  const zip = await JSZip.loadAsync(fs.readFileSync(await download.path()));
  const xml = await zip.file('word/document.xml').async('string');
  expect(xml).toContain('الأجهزة');
  expect(xml).toContain('w:bidi');
});

test('admin imports a maps package (.zip) from the UI', async ({ page }) => {
  const JSZip = require('jszip');
  const zip = new JSZip();
  zip.file('floor-maps/data.json', JSON.stringify({
    maps: [{ id: 'a', name: 'Imported floor', building: 'E2E Imported building', floor: '2', img: 'maps/a.png' }],
    devices: [{ mapId: 'a', type: 'pc', x: 0.3, y: 0.3 }, { mapId: 'a', type: 'cam', x: 0.6, y: 0.4 }],
  }));
  zip.file('floor-maps/maps/a.png', fs.readFileSync(PLAN));
  const buffer = await zip.generateAsync({ type: 'nodebuffer' });

  await login(page, 'admin');
  await openTab(page, 'maps');
  await page.locator('.fm-import input[type="file"]').setInputFiles({ name: 'maps.zip', mimeType: 'application/zip', buffer });
  await expect(page.locator('.fm-toast')).toContainText('Imported 1 map(s) and 2 device(s)');
  await openMapByName(page, 'Imported floor');
  await expect(page.locator('.fm-pin')).toHaveCount(2);

  // Importing the same package again skips the existing map.
  await page.locator('.fm-import input[type="file"]').setInputFiles({ name: 'maps.zip', mimeType: 'application/zip', buffer });
  await expect(page.locator('.fm-toast')).toContainText('1 existing map(s) skipped');
});

test('draw a room name on the map and find it from the search box', async ({ page }) => {
  const watch = watchErrors(page);
  await login(page, 'admin');
  await openMap(page);
  const room = `Room ${Date.now() % 100000}`;
  await page.locator('.fm-bar button[aria-pressed]', { hasText: /^(Draw|رسم)$/ }).click();
  await page.locator('.fm-drawbar .fm-seg button').nth(3).click(); // Text
  await clickMapAt(page, 0.4, 0.4);
  await page.locator('#fm-label-form input').first().fill(room);
  await page.locator('.fm-modal-footer .add-btn').click();
  await expect(page.locator('.fm-shapes text', { hasText: room })).toBeVisible();
  await page.locator('.fm-drawbar .add-btn').click();

  await page.locator('.fm-find input').fill(room);
  await page.locator('.fm-found button', { hasText: room }).click();
  await expect(page.locator('.fm-shape.is-focus text', { hasText: room })).toBeVisible();
  watch.check();
});
