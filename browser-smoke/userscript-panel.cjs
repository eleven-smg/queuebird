'use strict';

// Optional: run explicitly with node --test browser-smoke/userscript-panel.cjs.
// The default Node suite does not load Playwright.
//
// Loads the real shipped userscript into Chromium with the GM_* surface a
// userscript manager provides. This is not Tampermonkey: it proves the panel
// builds, shows the version the manager reports, and that the readout is not a
// hardcoded copy. No X page, network request or account action is involved.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let chromium = null;
try {
  ({ chromium } = require('playwright'));
} catch (_) {
  // The suite is optional; the default `npm test` never loads this file.
}
const skip = chromium === null ? 'Playwright is not installed; see docs/TESTING.md' : false;

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src', 'x-bulk-scheduler.user.js'), 'utf8');

test('the shipped panel shows the version reported by the manager', { skip }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const errors = [];
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    page.on('pageerror', (error) => errors.push(String(error)));

    await page.setContent('<!doctype html><html lang="en"><head><title>host</title></head><body></body></html>');
    // addInitScript only applies to future navigations, so set the manager
    // surface directly on the loaded document before the script runs.
    await page.evaluate(() => {
      window.GM_info = { script: { version: '9.9.9-browser-check' } };
      window.GM_getValue = (key, fallback) => fallback;
      window.GM_setValue = () => {};
      window.GM_xmlhttpRequest = () => {};
    });
    await page.addScriptTag({ content: source });

    await page.waitForSelector('#xbs-panel', { timeout: 10000 });
    assert.equal(await page.textContent('#xbs-version'), 'v9.9.9-browser-check');
    assert.equal(await page.textContent('#xbs-panel b'), 'Queuebird');

    // The panel is a fixed overlay; at phone width it must stay inside the viewport.
    const box = await page.locator('#xbs-panel').boundingBox();
    assert.ok(box !== null);
    assert.ok(box.x >= 0 && box.x + box.width <= 390, `panel overflows: ${JSON.stringify(box)}`);

    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await browser.close();
  }
});
