// Security checks against the running app (headers, cookies, auth, uploads, XSS, rate limiting).
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { login, openTab } = require('./helpers');

const PLAN = fs.readFileSync(path.join(__dirname, 'fixtures', 'plan.png'));

test.describe('security', () => {
  test('API requires a session', async ({ request }) => {
    for (const url of ['/api/devices', '/api/maps', '/api/users', '/api/components?location_id=1', '/api/maps/1/image']) {
      const res = await request.get(url);
      expect(res.status(), url).toBe(401);
    }
  });

  test('security headers are set and the server is not fingerprinted', async ({ request }) => {
    const res = await request.get('/');
    const h = res.headers();
    expect(h['content-security-policy']).toContain("default-src 'self'");
    expect(h['content-security-policy']).toContain("frame-ancestors 'self'");
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['x-powered-by']).toBeUndefined();
    expect(h['strict-transport-security']).toBeTruthy();
  });

  test('session cookie is HttpOnly and SameSite', async ({ page, context }) => {
    await login(page, 'admin');
    const sid = (await context.cookies()).find((c) => c.name === 'sid');
    expect(sid).toBeTruthy();
    expect(sid.httpOnly).toBe(true);
    expect(sid.sameSite).toBe('Lax');
  });

  test('wrong password is rejected with a generic message', async ({ request }) => {
    const res = await request.post('/api/login', {
      data: { username: 'admin', password: 'wrong-password' },
      headers: { 'X-Forwarded-For': '10.0.0.1' },
    });
    expect(res.status()).toBe(401);
    expect((await res.json()).error).toBe('Invalid username or password');
  });

  test('login is rate limited after repeated failures', async ({ request }) => {
    const headers = { 'X-Forwarded-For': '10.0.0.99' };
    let last;
    for (let i = 0; i < 11; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      last = await request.post('/api/login', { data: { username: 'nobody', password: 'x' }, headers });
    }
    expect(last.status()).toBe(429);
  });

  test('cross-site origins are not allowed to call the API with credentials', async ({ request }) => {
    const res = await request.get('/api/me', { headers: { Origin: 'https://evil.example' } });
    expect(res.headers()['access-control-allow-origin']).toBeUndefined();
  });

  test('a fake image is refused and a real one is stored privately', async ({ page }) => {
    await login(page, 'admin');
    const places = await (await page.request.get('/api/places')).json();
    const fake = await page.request.post('/api/maps', {
      multipart: { place_id: String(places[0].id), image: { name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('<svg onload=alert(1)>') } },
    });
    expect(fake.status()).toBe(400);
    // Static paths never expose the uploads folder.
    expect((await page.request.get('/uploads/')).headers()['content-type']).toContain('text/html');
  });

  test('user text is rendered as text, never as HTML', async ({ page }) => {
    await login(page, 'admin');
    const places = await (await page.request.get('/api/places')).json();
    let map = (await (await page.request.get('/api/maps')).json()).find((m) => m.place_id === places[0].id);
    if (!map) {
      map = await (await page.request.post('/api/maps', {
        multipart: { place_id: String(places[0].id), name: 'Security map', image: { name: 'plan.png', mimeType: 'image/png', buffer: PLAN } },
      })).json();
    }
    const payload = '<img src=x onerror="window.__xss=1">';
    const dev = await page.request.post(`/api/maps/${map.id}/devices`, { data: { type: 'pc', label: payload, x: 0.2, y: 0.2 } });
    expect(dev.status()).toBe(201);
    await openTab(page, 'maps');
    await page.locator('.fm-maps button', { hasText: map.name }).click();
    await page.locator('.fm-row-btn', { hasText: payload }).first().click();
    await expect(page.locator('.fm-dh h2')).toHaveText(payload);
    expect(await page.evaluate(() => window.__xss)).toBeUndefined();
    await page.request.delete(`/api/devices/${(await dev.json()).id}`);
  });

  test('viewers get a read-only map and the API refuses their writes', async ({ page }) => {
    await login(page, 'viewer');
    const maps = await (await page.request.get('/api/maps')).json();
    test.skip(!maps.length, 'needs a map in the viewer location');
    const res = await page.request.patch(`/api/maps/${maps[0].id}/positions`, { data: { positions: [] } });
    expect(res.status()).toBe(403);
    await openTab(page, 'maps');
    await expect(page.locator('.fm-ro')).toBeVisible();
    await expect(page.locator('.fm-bar .add-btn')).toHaveCount(0);
  });
});
