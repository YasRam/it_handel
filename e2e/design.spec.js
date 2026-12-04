// Design checks in English and Arabic, on desktop and mobile:
// accessibility (axe), no horizontal overflow, readable tap targets, no runtime errors.
const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const { login, openTab, watchErrors, TABS } = require('./helpers');

for (const lang of ['en', 'ar']) {
  test.describe(`design (${lang})`, () => {
    test('login page is accessible', async ({ page }) => {
      await page.addInitScript((l) => window.localStorage.setItem('lang', l), lang);
      await page.goto('/');
      const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
      const serious = axe.violations.filter((v) => ['serious', 'critical'].includes(v.impact));
      expect(serious.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
    });

    for (const tab of TABS) {
      test(`${tab} tab: accessible, no overflow, no errors`, async ({ page }, testInfo) => {
        const watch = watchErrors(page);
        await login(page, 'admin', lang);
        await openTab(page, tab);
        await page.waitForLoadState('networkidle');

        // Nothing wider than the screen (a common RTL and mobile bug).
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, 'horizontal overflow in px').toBeLessThanOrEqual(1);

        // Buttons are large enough to tap (WCAG 2.2 target size: 24px).
        const small = await page.$$eval('button:not([disabled])', (els) => els
          .filter((b) => b.offsetParent !== null)
          .map((b) => ({ text: b.textContent.trim() || b.getAttribute('aria-label'), r: b.getBoundingClientRect() }))
          .filter(({ r }) => r.width > 0 && (r.width < 24 || r.height < 24))
          .map(({ text, r }) => `${text} ${Math.round(r.width)}x${Math.round(r.height)}`));
        expect(small).toEqual([]);

        const axe = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa'])
          .exclude('.fm-canvas') // the drawing itself is an image
          .analyze();
        const serious = axe.violations.filter((v) => ['serious', 'critical'].includes(v.impact));
        expect(serious.map((v) => `${v.id}: ${v.help} -> ${v.nodes.slice(0, 3).map((n) => `${n.target.join(' ')} ${n.any[0]?.data?.contrastRatio ? `(ratio ${n.any[0].data.contrastRatio}, ${n.any[0].data.fgColor} on ${n.any[0].data.bgColor})` : ''}`).join(' | ')}`)).toEqual([]);

        await testInfo.attach(`${tab}-${lang}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
        watch.check();
      });
    }
  });
}
