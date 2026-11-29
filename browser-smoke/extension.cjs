'use strict';

// Optional: run explicitly with node --test browser-smoke/extension.cjs.
// The default Node suite does not load Playwright or launch a browser.
//
// The second test loads the unpacked MV3 extension in Chromium. Extensions need
// the full browser (`channel: 'chromium'`), not the headless shell, and a
// Chromium build that supports `--headless=new`. When that is unavailable the
// test skips instead of failing, so it stays optional like smoke.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let chromium = null;
try {
  ({ chromium } = require('playwright'));
} catch (_) {
  // The suite is optional; the default `npm test` never loads this file.
}
const skip = chromium === null ? 'Playwright is not installed; see docs/TESTING.md' : false;

const root = path.resolve(__dirname, '..');
const dashboard = path.join(root, 'extension', 'dashboard', 'index.html');
const extension = path.join(root, 'extension');

function watchErrors(page) {
  const errors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(String(error)));
  return errors;
}

async function assertShell(page) {
  assert.equal(await page.title(), 'Queuebird');
  assert.equal(await page.locator('[data-workspace-link]').count(), 7);
  assert.equal(await page.locator('.workspace:visible').count(), 1);
  assert.equal(await page.locator('#accounts').isVisible(), true);

  await page.locator('[data-workspace-link][href="#cleanup"]').click();
  assert.equal(await page.locator('#cleanup').isVisible(), true);
  assert.equal(await page.locator('.workspace:visible').count(), 1);
  assert.equal(
    await page.locator('[data-workspace-link][href="#cleanup"]').getAttribute('aria-current'),
    'page'
  );
  assert.equal(await page.evaluate(() => document.activeElement.id), 'cleanup-heading');
}

test('the generated dashboard shell renders and navigates from file://', { skip }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors = watchErrors(page);

    await page.goto(pathToFileURL(dashboard).href);
    await assertShell(page);

    // No extension runtime on file://, so the page must say so instead of throwing.
    assert.equal(await page.getAttribute('body', 'data-queuebird-connected'), 'no');
    assert.match(await page.textContent('#queuebird-live-status'), /not connected|worker/i);
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await browser.close();
  }
});

test('the unpacked MV3 extension loads, answers a ping and renders its dashboard', { skip }, async (t) => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-extension-'));
  let context = null;
  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      headless: true,
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
  } catch (error) {
    t.skip(`cannot launch Chromium with extensions: ${error.message}`);
    return;
  }

  try {
    let worker = context.serviceWorkers()[0];
    if (!worker) {
      worker = await context.waitForEvent('serviceworker', { timeout: 20000 }).catch(() => null);
    }
    if (!worker) {
      t.skip('the extension service worker did not register in this browser build');
      return;
    }

    const id = new URL(worker.url()).host;
    assert.match(id, /^[a-p]{32}$/);

    const page = await context.newPage();
    const errors = watchErrors(page);
    await page.goto(`chrome-extension://${id}/dashboard/index.html`);
    await assertShell(page);

    await page.waitForFunction(
      () => document.body.getAttribute('data-queuebird-connected') === 'yes',
      undefined,
      { timeout: 10000 }
    );

    assert.equal(await page.getAttribute('body', 'data-queuebird-connected'), 'yes');

    // The worker hydrates asynchronously; the page must leave "Loading storage"
    // on its own, without a reload or a storage change.
    await page.waitForFunction(
      () => /stored key/i.test(document.getElementById('queuebird-live-status').textContent),
      undefined,
      { timeout: 10000 }
    );
    assert.match(await page.textContent('#queuebird-live-status'), /stored key/i);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('the Accounts workspace renders, switches and adds from the stored profile book', { skip }, async (t) => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-accounts-'));
  let context = null;
  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      headless: true,
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
  } catch (error) {
    t.skip(`cannot launch Chromium with extensions: ${error.message}`);
    return;
  }

  try {
    let worker = context.serviceWorkers()[0];
    if (!worker) {
      worker = await context.waitForEvent('serviceworker', { timeout: 20000 }).catch(() => null);
    }
    if (!worker) {
      t.skip('the extension service worker did not register in this browser build');
      return;
    }

    const id = new URL(worker.url()).host;

    // Seed a book directly, exactly as a previous session would have stored it.
    const book = {
      profiles: {
        alice: {
          handle: 'alice',
          displayName: 'Alice',
          timezone: 'Africa/Lagos',
          createdAt: null,
          warmupStage: 1,
          limits: { posts: 5, replies: 2, follows: 0 },
          status: 'active',
        },
        bob: {
          handle: 'bob',
          displayName: 'Bob',
          timezone: 'UTC',
          createdAt: null,
          warmupStage: 3,
          limits: { posts: 12, replies: 4, follows: 1 },
          status: 'active',
        },
      },
      order: ['alice', 'bob'],
      selected: 'bob',
    };
    await worker.evaluate(async (value) => {
      await chrome.storage.local.set({ 'qb:profiles': { value, revision: 1 } });
    }, book);

    const page = await context.newPage();
    const errors = watchErrors(page);
    await page.goto(`chrome-extension://${id}/dashboard/index.html`);
    await page.waitForFunction(
      () => document.body.getAttribute('data-queuebird-connected') === 'yes',
      undefined,
      { timeout: 10000 }
    );

    // The strip, stats and select come from the book, not the static markup.
    await page.waitForFunction(
      () => document.querySelector('[data-status="account"] dd').textContent === '@bob',
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.textContent('[data-profile="stage"]'), 'Stage 3');
    assert.equal(await page.textContent('[data-profile="status"]'), 'active');
    assert.equal(await page.textContent('[data-profile="timezone"]'), 'UTC');
    assert.equal(await page.textContent('[data-profile="cap"]'), '12 posts');
    assert.equal(await page.locator('[data-profile-select] option').count(), 3);
    assert.equal(await page.locator('[data-profile-select]').inputValue(), 'bob');

    // Switching writes the selected handle and updates the strip.
    await page.locator('[data-profile-select]').selectOption('alice');
    await page.waitForFunction(
      () => document.querySelector('[data-status="account"] dd').textContent === '@alice',
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.textContent('[data-profile="timezone"]'), 'Africa/Lagos');

    // Adding appends a profile and keeps the current selection.
    await page.fill('#profile-handle', 'carol');
    await page.locator('[data-profile-add] button[type="submit"]').click();
    await page.waitForFunction(
      () =>
        Array.from(document.querySelectorAll('[data-profile-select] option')).some(
          (option) => option.value === 'carol'
        ),
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.locator('[data-profile-select]').inputValue(), 'alice');
    assert.equal(await page.locator('[data-profile-select] option').count(), 4);

    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
