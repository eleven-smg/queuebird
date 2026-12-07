'use strict';

// Optional: run explicitly with node --test browser-smoke/dashboard.cjs.
// The default Node suite does not load Playwright or launch a browser.
//
// Loads the generated dashboard page from disk (no extension context) and
// checks the controls a rebuild stage touched. `chrome` is undefined here, so
// everything that talks to the worker reports unreachable instead of failing;
// these tests only verify the local, no-network behaviour.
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

const root = path.resolve(__dirname, '..');
const dashboard = pathToFileURL(path.join(root, 'extension/dashboard/index.html')).href;
const planModel = require('../extension/dashboard/plan-model.js');

let browser;

before(async () => {
  if (chromium === null) return;
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
});

after(async () => {
  if (browser) await browser.close();
});

async function withPage(fn) {
  const context = await browser.newContext();
  const blocked = [];
  try {
    await context.route('**/*', (route) => {
      if (route.request().url().startsWith('file:')) return route.continue();
      blocked.push(route.request().url());
      return route.abort();
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await fn(page, errors);
    assert.deepEqual(blocked, [], 'the dashboard must not make external requests');
  } finally {
    await context.close();
  }
}

test('the Sources workspace carries the scroll-and-resume harvest controls', { skip }, async () => {
  await withPage(async (page) => {
    await page.goto(dashboard);
    await page.locator('[data-workspace-link][href="#sources"]').click();

    const limit = page.locator('[data-harvest-limit]');
    assert.equal(await limit.isVisible(), true);
    assert.equal(await limit.inputValue(), '50');
    assert.equal(await page.locator('[data-harvest-scroll]').isChecked(), true);
    assert.equal(await page.locator('[data-harvest-resume]').isChecked(), true);
  });
});

test('Shuffle ids reorders the plan list and reports the seed', { skip }, async () => {
  await withPage(async (page) => {
    await page.goto(dashboard);
    await page.locator('[data-workspace-link][href="#plan"]').click();

    const ids = ['1001', '1002', '1003', '1004', '1005,unavailable'];
    await page.locator('[data-plan-items]').fill(ids.join('\n'));

    // The seed lives inside the collapsed Timing panel; open it and set 7 so
    // the test proves the field is honoured rather than the default.
    await page.locator('details:has([data-plan-seed]) > summary').first().click();
    await page.locator('[data-plan-seed]').fill('7');
    await page.locator('[data-plan-shuffle]').click();

    const text = await page.locator('[data-plan-items]').inputValue();
    const expected = planModel.shuffleLines({ text: ids.join('\n'), seed: 7, authors: {} });
    assert.equal(expected.ok, true);
    assert.equal(text, expected.text);

    const note = await page.locator('#plan-note').textContent();
    assert.match(note, /Shuffled 5 ids with seed 7/);
    assert.match(note, /Rebuild the preview/);
  });
});

test('Shuffle ids refuses a list it cannot parse and changes nothing', { skip }, async () => {
  await withPage(async (page) => {
    await page.goto(dashboard);
    await page.locator('[data-workspace-link][href="#plan"]').click();

    const before = '1001\nnot-an-id';
    await page.locator('[data-plan-items]').fill(before);
    await page.locator('[data-plan-shuffle]').click();

    assert.equal(await page.locator('[data-plan-items]').inputValue(), before);
    const note = await page.locator('#plan-note').textContent();
    assert.match(note, /Line 2/);
  });
});

test('Shuffle ids asks for at least two ids', { skip }, async () => {
  await withPage(async (page) => {
    await page.goto(dashboard);
    await page.locator('[data-workspace-link][href="#plan"]').click();

    await page.locator('[data-plan-items]').fill('1001');
    await page.locator('[data-plan-shuffle]').click();

    assert.equal(await page.locator('[data-plan-items]').inputValue(), '1001');
    const note = await page.locator('#plan-note').textContent();
    assert.match(note, /at least two/);
  });
});

test('the like/save card stays locked until the confirmation', { skip }, async () => {
  await withPage(async (page) => {
    await page.goto(dashboard);
    await page.locator('[data-workspace-link][href="#sources"]').click();

    const start = page.locator('[data-like-start]');
    const stop = page.locator('[data-like-stop]');
    const confirm = page.locator('[data-like-confirm]');

    assert.equal(await start.isVisible(), true);
    assert.equal(await start.isEnabled(), false, 'start is disabled until confirmed');
    assert.equal(await stop.isEnabled(), false);

    await confirm.check();
    assert.equal(await start.isEnabled(), true, 'the confirmation enables the run');

    // Without an active profile the run refuses before touching anything.
    await start.click();
    const note = await page.locator('#like-note').textContent();
    assert.match(note, /Choose a profile first|Identity/);
    assert.equal(await start.isEnabled(), true, 'a refusal re-enables the run');
  });
});
