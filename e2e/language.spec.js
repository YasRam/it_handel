// Language checks: Arabic is complete and right-to-left, English stays English, the choice persists.
const { test, expect } = require('@playwright/test');
const { login, openTab, TABS } = require('./helpers');

// Words allowed to stay in Latin letters inside the Arabic UI (brands, file formats, data).
const ALLOWED_LATIN = /^(TaskFlow|Excel|PDF|Word|UPS|IP|DVR|NVR|Wi-Fi|PNG|JPEG|WebP|MB|English|admin|provider|user|viewer|Main|Office|Floor|npm|start|server|Ctrl|Shift|Z|GB|DDR4|SSD|HDD|e2e|x|map|Security)$/i;

async function visibleText(page) {
  return page.evaluate(() => {
    const out = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const n = walker.currentNode;
      const el = n.parentElement;
      if (!el || !n.textContent.trim()) continue;
      if (el.closest('script, style, noscript, [lang="en"], .fm-canvas, td, dd, option, .todo-text, .device-type-name, .role-badge-inline, .name-by-role, .location-badge, .fm-maps, .fm-row-btn, .fm-list, h2, h4, .fm-info strong')) continue;
      const s = getComputedStyle(el);
      if (s.display === 'none' || s.visibility === 'hidden') continue;
      out.push(n.textContent.trim());
    }
    return out;
  });
}

test.describe('language', () => {
  test('Arabic switches the page to right-to-left and is remembered', async ({ page }) => {
    await login(page, 'admin', 'en');
    await page.locator('.lang-switch button[lang="ar"]').click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    await expect(page.locator('[data-tab="maps"]')).toHaveText('خرائط الأدوار');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await page.locator('.lang-switch button[lang="en"]').click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.locator('[data-tab="maps"]')).toHaveText('Floor Maps');
  });

  for (const tab of TABS) {
    test(`${tab}: no untranslated English or raw keys in Arabic`, async ({ page }) => {
      await login(page, 'admin', 'ar');
      await openTab(page, tab);
      await page.waitForLoadState('networkidle');
      const texts = await visibleText(page);
      const rawKeys = texts.filter((t) => /^[a-z]+(\.[a-zA-Z_& /]+)+$/.test(t));
      expect(rawKeys, 'translation keys shown instead of text').toEqual([]);
      const english = texts
        .flatMap((t) => t.split(/[\s/:·—()،,"'«»+✓×→←▶▼⏱◉•|-]+/))
        .filter((w) => /^[A-Za-z]{2,}$/.test(w) && !ALLOWED_LATIN.test(w));
      expect([...new Set(english)], 'English words in the Arabic UI').toEqual([]);
    });
  }

  test('English UI has no Arabic and no raw keys', async ({ page }) => {
    await login(page, 'admin', 'en');
    for (const tab of TABS) {
      // eslint-disable-next-line no-await-in-loop
      await openTab(page, tab);
      // eslint-disable-next-line no-await-in-loop
      const texts = await visibleText(page);
      expect(texts.filter((t) => /[؀-ۿ]/.test(t)), tab).toEqual([]);
      expect(texts.filter((t) => /^[a-z]+(\.[a-zA-Z_]+)+$/.test(t)), tab).toEqual([]);
    }
  });
});
