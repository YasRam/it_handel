const { expect } = require('@playwright/test');

const USERS = {
  admin: ['admin', 'admin123'],
  provider: ['provider', 'provider123'],
  user: ['user', 'user123'],
  viewer: ['viewer', 'viewer123'],
};

/** Logs in through the UI in the given language ("en" or "ar"). */
async function login(page, role = 'admin', lang = 'en') {
  // Set the language once per test (not on every reload, so switching languages can be tested).
  await page.addInitScript((l) => {
    if (!window.sessionStorage.getItem('e2e-lang')) {
      window.localStorage.setItem('lang', l);
      window.sessionStorage.setItem('e2e-lang', '1');
    }
  }, lang);
  await page.goto('/');
  const [username, password] = USERS[role];
  await page.locator('input[autocomplete="username"]').fill(username);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('form.login-form button[type="submit"]').click();
  await expect(page.locator('.app-main')).toBeVisible();
}

/** Collects console errors and page crashes; call .check() at the end of a test. */
function watchErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    // 401 from /api/me before login is expected.
    if (/401 \(Unauthorized\)/.test(text)) return;
    // Third-party font CSS (and axe reading it cross-origin) is not an app error, and may be offline in CI.
    if (/fonts\.(googleapis|gstatic)\.com/.test(`${text} ${m.location()?.url || ''}`)) return;
    errors.push(`console: ${text}`);
  });
  return { errors, check: () => expect(errors, errors.join('\n')).toEqual([]) };
}

/** On small screens the side menu is closed behind a menu button: open it. */
async function openMenu(page) {
  const toggle = page.locator('.menu-toggle');
  if (await toggle.isVisible() && (await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
}

/** Opens a top-level section from the side menu by its data-tab key (independent of language). */
async function openTab(page, key) {
  await openMenu(page);
  await page.locator(`.app-tabs [data-tab="${key}"]`).click();
}

const TABS = ['todos', 'tickets', 'devices', 'maps', 'device-types', 'locations', 'users', 'activity', 'decommissioned', 'pending-requests'];

/**
 * Opens a floor map by name. Maps are listed per building, so switch buildings until its button shows.
 */
async function openMap(page, name) {
  const chip = page.locator('.fm-maps button', { hasText: name });
  const building = page.locator('.fm-building select');
  await page.locator('.fm-maps').waitFor();
  if (!(await chip.count()) && await building.count()) {
    const options = await building.locator('option').evaluateAll((els) => els.map((o) => o.value));
    for (const value of options) {
      // eslint-disable-next-line no-await-in-loop
      await building.selectOption(value);
      // eslint-disable-next-line no-await-in-loop
      if (await chip.count()) break;
    }
  }
  await chip.click();
}

module.exports = { USERS, TABS, login, watchErrors, openTab, openMenu, openMap };
