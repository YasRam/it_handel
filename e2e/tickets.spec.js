// Helpdesk end to end: a user reports a problem, support picks it up and resolves it, the user confirms
// and rates; internal notes stay hidden; the bell shows notifications; knowledge base, reports and settings open.
const path = require('path');
const { test, expect } = require('@playwright/test');
const { login, watchErrors, openTab, openMenu, openMap } = require('./helpers');

// Screenshots for a quick visual check (outside test-results, which Playwright clears on every run).
const shot = (name) => path.join(require('os').tmpdir(), 'it-handel-screens', `${name}.png`);

test.describe('helpdesk', () => {
  test('user opens a ticket, support resolves it, user confirms and rates', async ({ browser }) => {
    const title = `Printer jam ${Date.now()}`;

    // 1. The user opens a ticket with a photo.
    const userPage = await browser.newPage();
    const userErrors = watchErrors(userPage);
    await login(userPage, 'user');
    await openTab(userPage, 'tickets');
    await userPage.getByRole('button', { name: 'New ticket' }).click();
    const form = userPage.locator('#tk-new-form');
    await form.getByLabel('Title').fill(title);
    await form.getByLabel('Description').fill('Paper stuck in tray 2');
    await form.getByLabel('Category').selectOption('printer');
    await form.getByLabel('Priority').selectOption('high');
    await form.getByLabel('Attach files').setInputFiles(path.join(__dirname, 'fixtures', 'plan.png'));
    await userPage.getByRole('button', { name: 'Open ticket' }).click();
    const detail = userPage.locator('.tk-detail');
    await expect(detail.getByRole('heading', { name: title })).toBeVisible();
    await expect(detail.locator('.tk-file img')).toBeVisible();
    await expect(detail.locator('.tk-sla')).toBeVisible();
    await userPage.screenshot({ path: shot('ticket-user-new'), fullPage: true });
    const number = (await detail.locator('.tk-num').first().textContent()).trim();

    // 2. Support sees it as unassigned, takes it, writes an internal note and a reply, then resolves it.
    const staffPage = await browser.newPage();
    const staffErrors = watchErrors(staffPage);
    await login(staffPage, 'provider');
    await openTab(staffPage, 'tickets');
    await staffPage.locator('[data-queue="unassigned"]').click();
    await staffPage.locator('.tk-row', { hasText: title }).click();
    const sd = staffPage.locator('.tk-detail');
    await sd.getByRole('button', { name: 'Assign to me' }).click();
    await expect(sd.getByLabel('Assignee')).toHaveValue(/\d+/);
    await expect(sd.locator('.tk-pill.st-open').first()).toBeVisible();
    await sd.getByLabel('Internal note (support only)').check();
    await sd.getByRole('textbox', { name: /only support can see/ }).fill('Tray 2 roller is worn');
    await sd.getByRole('button', { name: 'Add note' }).click();
    await expect(sd.locator('.tk-msg.is-internal')).toContainText('Tray 2 roller');
    await sd.getByRole('textbox', { name: 'Write a reply…' }).fill('I am on my way.');
    await sd.getByRole('button', { name: 'Send' }).click();
    await expect(sd.locator('.tk-msg').last()).toContainText('I am on my way.');
    await sd.getByLabel('Status', { exact: true }).selectOption('resolved');
    await staffPage.locator('#tk-resolution').fill('Cleared the jam and replaced the roller');
    await staffPage.locator('.fm-modal').getByRole('button', { name: 'Resolved' }).click();
    await expect(sd.locator('.tk-resolution')).toContainText('replaced the roller');
    await staffPage.screenshot({ path: shot('ticket-staff-detail'), fullPage: true });

    // 3. The user gets notified, does not see the internal note, confirms and rates.
    await userPage.reload();
    await expect(userPage.locator('.tk-bell-n')).toBeVisible({ timeout: 25000 });
    await userPage.locator('.tk-bell-btn').click();
    await userPage.locator('.tk-bell-pop li button', { hasText: number }).first().click();
    const ud = userPage.locator('.tk-detail');
    await expect(ud.locator('.tk-msg', { hasText: 'I am on my way.' })).toBeVisible();
    await expect(ud.locator('.tk-msg.is-internal')).toHaveCount(0);
    await expect(ud).not.toContainText('roller is worn');
    await ud.getByRole('radio', { name: '5 stars' }).click();
    await expect(ud.getByRole('radio', { name: '5 stars' })).toHaveAttribute('aria-checked', 'true');
    await ud.getByRole('button', { name: 'Yes, it is fixed' }).click();
    await expect(ud.locator('.tk-pill.st-closed').first()).toBeVisible();

    userErrors.check();
    staffErrors.check();
  });

  test('a device on the floor map links to its tickets', async ({ page }) => {
    const errors = watchErrors(page);
    await login(page, 'admin');
    // A map of its own with one device, so the test does not depend on other tests.
    const location = (await (await page.request.get('/api/locations')).json())[0];
    const place = await (await page.request.post('/api/places', { data: { location_id: location.id, name: `Tickets map ${Date.now()}` } })).json();
    const fs = require('fs');
    const map = await (await page.request.post('/api/maps', {
      multipart: {
        place_id: String(place.id),
        name: `Tickets map ${place.id}`,
        image: { name: 'plan.png', mimeType: 'image/png', buffer: fs.readFileSync(path.join(__dirname, 'fixtures', 'plan.png')) },
      },
    })).json();
    await page.request.post(`/api/maps/${map.id}/devices`, { data: { type: 'pc', label: 'Ticket PC', x: 0.4, y: 0.4 } });
    await openTab(page, 'maps');
    await page.locator('.fm-maps button', { hasText: `Tickets map ${place.id}` }).click();
    const pin = page.locator('.fm-pin', { hasText: 'Ticket PC' });
    await pin.click();
    await page.getByRole('button', { name: 'Report a problem' }).click();
    const form = page.locator('#tk-new-form');
    await expect(form.getByLabel('Device')).not.toHaveValue('');
    await form.getByLabel('Title').fill('Device from the map');
    await page.getByRole('button', { name: 'Open ticket' }).click();
    await expect(page.locator('.tk-detail h2')).toHaveText('Device from the map');
    await openTab(page, 'maps');
    await page.locator('.fm-maps button', { hasText: `Tickets map ${place.id}` }).click();
    await expect(page.locator('.fm-pin', { hasText: 'Ticket PC' }).locator('.fm-pin-tk')).toHaveText('1');
    // "View tickets" lists the device's tickets.
    await page.locator('.fm-pin', { hasText: 'Ticket PC' }).click();
    await page.getByRole('button', { name: 'View tickets' }).click();
    await expect(page.locator('.tk-row')).toHaveCount(1);
    errors.check();
  });

  test('knowledge base, reports and settings open for admins', async ({ page }) => {
    const errors = watchErrors(page);
    await login(page, 'admin');
    await openTab(page, 'tickets');
    await page.locator('[data-tk-view="kb"]').click();
    await page.getByRole('button', { name: 'New article' }).click();
    await page.locator('#kb-form').getByLabel('Title').fill('Clear a paper jam');
    await page.locator('#kb-form').getByLabel('Article text').fill('Open tray 2 and pull the paper out gently.');
    await page.locator('.fm-modal').getByRole('button', { name: 'Save' }).click();
    await expect(page.locator('.fm-modal h3')).toHaveText('Clear a paper jam');
    await page.locator('.fm-modal').getByRole('button', { name: 'Close' }).click();

    await page.locator('[data-tk-view="reports"]').click();
    await expect(page.locator('.tk-kpi').first()).toBeVisible();
    await page.screenshot({ path: shot('ticket-reports'), fullPage: true });
    await page.locator('[data-tk-view="settings"]').click();
    await expect(page.getByRole('heading', { name: 'Service levels (SLA)' })).toBeVisible();
    await page.screenshot({ path: shot('ticket-settings'), fullPage: true });
    errors.check();
  });

  test('knowledge base suggests articles while a user types a title', async ({ page }) => {
    await login(page, 'admin');
    await page.request.post('/api/helpdesk/kb', { data: { title: 'Outlook keeps asking for password', body: 'Remove the saved credentials.' } });
    await openMenu(page);
    await page.locator('[data-action="logout"]').click();
    await login(page, 'user');
    await openTab(page, 'tickets');
    await page.getByRole('button', { name: 'New ticket' }).click();
    await page.locator('#tk-new-form').getByLabel('Title').fill('Outlook password prompt');
    await expect(page.locator('.tk-suggest')).toContainText('Outlook keeps asking');
  });

  test('Arabic helpdesk is right-to-left and translated', async ({ page }) => {
    await login(page, 'provider', 'ar');
    await openTab(page, 'tickets');
    await expect(page.locator('[data-tab="tickets"]')).toContainText('الدعم الفني');
    await expect(page.locator('[data-queue="unassigned"]')).toContainText('غير معيّنة');
    await page.screenshot({ path: shot('ticket-list-ar'), fullPage: true });
  });
});
