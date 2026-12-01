'use strict';

// Optional: run explicitly with node --test browser-smoke/smoke.cjs.
// The default Node suite does not load Playwright or launch a browser.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let chromium = null;
try {
  ({ chromium } = require('playwright'));
} catch (_) {
  // The suite is optional; the default `npm test` never loads this file.
}
const skip = chromium === null
  ? 'Playwright is not installed; see docs/TESTING.md'
  : false;

const { parseStatusUrl } = require('../core/url.js');

const root = path.resolve(__dirname, '..');
const fixture = pathToFileURL(path.join(root, 'tests/fixtures/harvest.html')).href;
const shell = pathToFileURL(path.join(root, 'docs/prototype/shell.html')).href;
let browser;

before(async () => {
  if (chromium === null) return;
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
});

after(async () => {
  if (browser) await browser.close();
});

async function withPage(options, fn) {
  const context = await browser.newContext(options);
  const blocked = [];
  try {
    await context.route('**/*', (route) => {
      if (route.request().url().startsWith('file:')) return route.continue();
      blocked.push(route.request().url());
      return route.abort();
    });
    const page = await context.newPage();
    await fn(page);
    assert.deepEqual(blocked, [], 'fixture must not make external requests');
  } finally {
    await context.close();
  }
}

test('synthetic harvest fixture exercises the real URL parser on literal hrefs', { skip }, async () => {
  await withPage({}, async (page) => {
    await page.goto(fixture);
    const hrefs = await page.locator('article a').evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('href'))
    );
    const results = hrefs.map(parseStatusUrl);
    assert.deepEqual(results.filter((item) => item.ok).map((item) => item.id),
      ['1001', '1002', '1001', '1002']);
    assert.equal(results.filter((item) => !item.ok).length, 2);
    assert.equal(new Set(results.filter((item) => item.ok).map((item) => item.id)).size, 2);
    assert.equal(await page.locator('.quoted a').count(), 1);
  });
});

for (const width of [360, 1440]) {
  test(`prototype navigation works at ${width}px`, { skip }, async () => {
    await withPage({ viewport: { width, height: 900 } }, async (page) => {
      await page.goto(shell);
      assert.equal(await page.locator('.workspace:visible').count(), 1);
      assert.equal(await page.locator('#accounts').isVisible(), true);
      await page.locator('[data-workspace-link][href="#library"]').click();
      assert.equal(await page.locator('#library').isVisible(), true);
      assert.equal(await page.locator('.workspace:visible').count(), 1);
      assert.equal(await page.locator('[data-workspace-link][href="#library"]').getAttribute('aria-current'), 'page');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'library-heading');
      assert.match(await page.locator('#workspace-announcer').textContent(), /library workspace shown/i);
      await page.locator('[data-workspace-link][href="#library"]').focus();
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.evaluate(() => document.activeElement.getAttribute('href')), '#plan');
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('#plan').isVisible(), true);
      assert.equal(await page.evaluate(() => document.activeElement.id), 'plan-heading');
    });
  });
}

test('prototype workspaces remain readable without JavaScript', { skip }, async () => {
  await withPage({ javaScriptEnabled: false }, async (page) => {
    await page.goto(shell);
    assert.equal(await page.locator('.workspace:visible').count(), 7);
  });
});

const liveFixture = pathToFileURL(path.join(root, 'tests/fixtures/harvest-live.html')).href;
const coreBundle = path.join(root, 'dist/queuebird-core.js');

test('the bundled core harvest collector reads a live-shape DOM', { skip }, async () => {
  await withPage({}, async (page) => {
    await page.goto(liveFixture);
    await page.addScriptTag({ path: coreBundle });
    const result = await page.evaluate(() => {
      const set = window.QueuebirdCore.selectors.DEFAULT_SELECTORS.harvest;
      return window.QueuebirdCore.harvest.collect(document, { selectors: set });
    });

    assert.equal(result.ok, true);
    assert.equal(result.reason, 'ok');
    assert.equal(result.stats.articles, 4);
    assert.equal(result.stats.collected, 3);
    assert.equal(result.stats.unresolved, 1);
    assert.deepEqual(
      result.observations.map((item) => ({
        href: item.href,
        text: item.text,
        hasVideo: item.hasVideo,
        hasPhoto: item.hasPhoto,
      })),
      [
        { href: '/alice/status/2001', text: 'Plain text post about the queue.', hasVideo: false, hasPhoto: false },
        { href: '/bob/status/2002', text: 'A photo post.', hasVideo: false, hasPhoto: true },
        { href: '/carol/status/2003', text: 'A video post.', hasVideo: true, hasPhoto: false },
      ]
    );
  });
});
