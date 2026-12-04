// Devices tab: an exported Excel file (English or Arabic headers) can be imported back.
const { test, expect } = require('@playwright/test');
const { login, openTab } = require('./helpers');

for (const lang of ['en', 'ar']) {
  test(`Excel export → import round trip (${lang})`, async ({ page }) => {
    await login(page, 'admin', lang);
    const places = await (await page.request.get('/api/places')).json();
    await page.request.post('/api/devices', {
      data: { type: 'laptop', model: `Round trip ${lang}`, serial_number: `RT-${lang}`, status: 'maintenance', place_id: places[0].id },
    });
    const count = async () => (await (await page.request.get('/api/devices')).json()).filter((d) => d.serial_number === `RT-${lang}`).length;
    expect(await count()).toBe(1);

    await openTab(page, 'devices');
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.export-btn').click()]);
    const file = await download.path();

    await page.locator('.import-btn input[type="file"]').setInputFiles({ name: 'devices.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: require('fs').readFileSync(file) });
    await expect.poll(count).toBe(2);
    const copy = (await (await page.request.get('/api/devices')).json()).filter((d) => d.serial_number === `RT-${lang}`)[1];
    expect(copy.model).toBe(`Round trip ${lang}`);
    expect(copy.status).toBe('maintenance');
  });
}
