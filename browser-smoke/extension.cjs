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
  assert.equal(await page.locator('[data-workspace-link]').count(), 10);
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

    // The add is written to the local audit log.
    let addedLog = null;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      addedLog = await worker.evaluate(async () => {
        const record = await chrome.storage.local.get('qb:log');
        return record['qb:log'];
      });
      if (
        addedLog &&
        addedLog.value.entries.some((entry) => /Added @carol/.test(entry.message))
      ) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(
      addedLog.value.entries.some((entry) => /Added @carol/.test(entry.message)),
      'the audit log should record the added profile'
    );

    // Profile settings edit the zone and caps of the active profile only.
    await page.locator('[data-profile-edit] summary').click();
    await page.fill('[data-profile-edit-timezone]', 'Europe/London');
    await page.fill('[data-profile-edit-posts]', '7');
    await page.fill('[data-profile-edit-replies]', '2');
    await page.fill('[data-profile-edit-follows]', '1');
    await page.locator('[data-profile-edit-form] button[type="submit"]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-profile="timezone"]').textContent === 'Europe/London',
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.textContent('[data-profile="cap"]'), '7 posts');
    assert.match(await page.textContent('#profile-edit-note'), /Saved @alice/);

    let edited = null;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      edited = await worker.evaluate(async () => {
        const record = await chrome.storage.local.get('qb:profiles');
        return record['qb:profiles'];
      });
      if (edited && edited.value.profiles.alice.timezone === 'Europe/London') break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.deepEqual(edited.value.profiles.alice.limits, {
      posts: 7,
      replies: 2,
      follows: 1,
    });
    assert.equal(edited.value.profiles.bob.timezone, 'UTC');

    // A bad zone is refused and the stored value is left alone.
    await page.fill('[data-profile-edit-timezone]', 'Not/AZone');
    await page.locator('[data-profile-edit-form] button[type="submit"]').click();
    await page.waitForFunction(
      () => /invalid-timezone/.test(document.getElementById('profile-edit-note').textContent),
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.textContent('[data-profile="timezone"]'), 'Europe/London');

    // Import merges a pasted export into the book, all-or-nothing.
    await page.locator('[data-profile-import] summary').click();
    const importPayload = JSON.stringify({
      version: 1,
      selected: 'dave',
      profiles: [
        {
          handle: 'dave',
          displayName: 'Dave',
          timezone: 'America/New_York',
          createdAt: null,
          warmupStage: 0,
          limits: { posts: 3, replies: 1, follows: 1 },
          status: 'active',
        },
      ],
    });
    await page.fill('[data-profile-import-text]', importPayload);
    await page.locator('[data-profile-import-form] button[type="submit"]').click();
    await page.waitForFunction(
      () =>
        Array.from(document.querySelectorAll('[data-profile-select] option')).some(
          (option) => option.value === 'dave'
        ),
      undefined,
      { timeout: 10000 }
    );
    assert.match(await page.textContent('#profile-import-note'), /Imported 1 profile/);
    assert.equal(await page.locator('[data-profile-select]').inputValue(), 'dave');

    let imported = null;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      imported = await worker.evaluate(async () => {
        const record = await chrome.storage.local.get('qb:profiles');
        return record['qb:profiles'];
      });
      if (imported && imported.value.profiles.dave) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.deepEqual(imported.value.profiles.dave.limits, {
      posts: 3,
      replies: 1,
      follows: 1,
    });

    // Re-importing an existing handle is refused and writes nothing.
    await page.fill(
      '[data-profile-import-text]',
      JSON.stringify({ version: 1, profiles: [{ handle: 'alice' }] })
    );
    await page.locator('[data-profile-import-form] button[type="submit"]').click();
    await page.waitForFunction(
      () =>
        /duplicate-import/.test(document.getElementById('profile-import-note').textContent),
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.locator('[data-profile-select]').inputValue(), 'dave');

    // Guardrails show the effective policy and preview a decision.
    await page.locator('[data-guardrails] summary').click();
    await page.waitForFunction(
      () => document.querySelectorAll('[data-guardrails-rows] tr').length === 4,
      undefined,
      { timeout: 10000 }
    );
    const firstRow = await page.locator('[data-guardrails-rows] tr').first().textContent();
    assert.match(firstRow, /posts/);
    assert.match(firstRow, /48/);
    assert.match(firstRow, /uncapped/);

    await page.selectOption('[data-guardrails-action]', 'posts');
    await page.fill('[data-guardrails-day]', '40');
    await page.fill('[data-guardrails-run]', '0');
    await page.locator('[data-guardrails-check] button[type="submit"]').click();
    await page.waitForFunction(
      () => /Allowed\. Remaining today: 8/.test(document.getElementById('guardrails-note').textContent),
      undefined,
      { timeout: 10000 }
    );

    await page.fill('[data-guardrails-day]', '48');
    await page.locator('[data-guardrails-check] button[type="submit"]').click();
    await page.waitForFunction(
      () => /Denied: day-cap/.test(document.getElementById('guardrails-note').textContent),
      undefined,
      { timeout: 10000 }
    );

    await page.selectOption('[data-guardrails-action]', 'likes');
    await page.fill('[data-guardrails-day]', '0');
    await page.fill('[data-guardrails-last]', '0');
    await page.locator('[data-guardrails-check] button[type="submit"]').click();
    await page.waitForFunction(
      () => /Denied: spacing/.test(document.getElementById('guardrails-note').textContent),
      undefined,
      { timeout: 10000 }
    );

    await page.fill('[data-guardrails-last]', '');
    await page.fill('[data-guardrails-failures]', '3');
    await page.selectOption('[data-guardrails-action]', 'posts');
    await page.locator('[data-guardrails-check] button[type="submit"]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-guardrails="breaker"]').textContent === 'open',
      undefined,
      { timeout: 10000 }
    );

    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('the Warm-up plan renders, saves and exports from the active profile', { skip }, async (t) => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-warmup-'));
  let context = null;
  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      headless: true,
      acceptDownloads: true,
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
    const today = new Date().toISOString().slice(0, 10);
    const book = {
      profiles: {
        alice: {
          handle: 'alice',
          displayName: 'Alice',
          timezone: 'UTC',
          createdAt: null,
          warmupStage: 1,
          limits: { posts: 6, replies: 0, follows: 0 },
          status: 'active',
        },
      },
      order: ['alice'],
      selected: 'alice',
    };
    const plan = {
      days: [
        { posts: 10, replies: 5, follows: 2 },
        { posts: 12, replies: 6, follows: 3 },
      ],
      startDate: today,
    };
    await worker.evaluate(
      async ({ book, plan }) => {
        await chrome.storage.local.set({
          'qb:profiles': { value: book, revision: 1 },
          'qb:warmup:alice': {
            value: { plan, performed: { posts: 4 } },
            revision: 1,
          },
        });
      },
      { book, plan }
    );

    const page = await context.newPage();
    const errors = watchErrors(page);
    await page.goto(`chrome-extension://${id}/dashboard/index.html`);
    await page.waitForFunction(
      () => document.body.getAttribute('data-queuebird-connected') === 'yes',
      undefined,
      { timeout: 10000 }
    );

    // The plan editor lives in a collapsed <details>; open it like a user would.
    await page.locator('[data-warmup] summary').click();

    // The editor and status come from the stored plan, capped by the profile.
    await page.waitForFunction(
      () => document.querySelector('[data-warmup="day"]').textContent === 'Day 1 of 2',
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.locator('[data-warmup-days]').inputValue(), '10,5,2\n12,6,3');
    assert.equal(await page.textContent('[data-warmup="posts"]'), '2');
    assert.equal(await page.textContent('[data-warmup="replies"]'), '5');
    assert.notEqual(await page.textContent('[data-warmup="level"]'), '-');

    // Saving replaces the plan and keeps the recorded usage.
    await page.fill('[data-warmup-days]', '12,6,3\n14,7,4');
    await page.locator('[data-warmup-save]').click();

    let stored = null;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      stored = await worker.evaluate(async () => {
        const record = await chrome.storage.local.get('qb:warmup:alice');
        return record['qb:warmup:alice'];
      });
      if (stored && stored.revision === 2) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    assert.equal(stored.revision, 2);
    assert.deepEqual(
      stored.value.plan.days.map((day) => [day.posts, day.replies, day.follows]),
      [
        [12, 6, 3],
        [14, 7, 4],
      ]
    );
    assert.equal(stored.value.performed.posts, 4);

    // Export produces a CSV named after the active profile.
    const downloadPromise = page.waitForEvent('download', { timeout: 5000 }).catch(() => null);
    await page.locator('[data-warmup-csv]').click();
    const download = await downloadPromise;
    assert.ok(download, 'a CSV download should start');
    assert.equal(download.suggestedFilename(), 'queuebird-warmup-alice.csv');

    // Manual check-off records one action locally and updates the allowance.
    assert.equal(await page.textContent('[data-warmup="follows"]'), '3');
    await page.locator('[data-warmup-record="posts"]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-warmup="posts"]').textContent === '1',
      undefined,
      { timeout: 10000 }
    );
    assert.match(await page.textContent('#warmup-note'), /Recorded 1 post for @alice/);

    await page.locator('[data-warmup-record="follows"]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-warmup="follows"]').textContent === '2',
      undefined,
      { timeout: 10000 }
    );

    let recorded = null;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      recorded = await worker.evaluate(async () => {
        const record = await chrome.storage.local.get('qb:warmup:alice');
        return record['qb:warmup:alice'];
      });
      if (recorded && recorded.value.performed.follows === 1) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(recorded.value.performed.posts, 5);
    assert.equal(recorded.value.performed.follows, 1);

    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('a fresh install can add the first profile and save its first plan', { skip }, async (t) => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-fresh-'));
  let context = null;
  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      headless: true,
      acceptDownloads: true,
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
    const page = await context.newPage();
    const errors = watchErrors(page);
    await page.goto(`chrome-extension://${id}/dashboard/index.html`);
    await page.waitForFunction(
      () => document.body.getAttribute('data-queuebird-connected') === 'yes',
      undefined,
      { timeout: 10000 }
    );

    // No stored book is an empty install, not an unreadable one.
    await page.waitForFunction(
      () => /No profiles yet/.test(document.getElementById('profile-note').textContent),
      undefined,
      { timeout: 10000 }
    );

    await page.fill('#profile-handle', 'alice');
    await page.locator('[data-profile-add] button[type="submit"]').click();
    await page.waitForFunction(
      () =>
        Array.from(document.querySelectorAll('[data-profile-select] option')).some(
          (option) => option.value === 'alice'
        ),
      undefined,
      { timeout: 20000 }
    );

    // Selecting the first profile writes the selection.
    await page.locator('[data-profile-select]').selectOption('alice');
    await page.waitForFunction(
      () => document.querySelector('[data-status="account"] dd').textContent === '@alice',
      undefined,
      { timeout: 10000 }
    );

    // With no warm-up record, the first plan writes revision 1.
    await page.locator('[data-warmup] summary').click();
    await page.fill('[data-warmup-days]', '5,3,1');
    await page.locator('[data-warmup-save]').click();

    let stored = null;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      stored = await worker.evaluate(async () => {
        const record = await chrome.storage.local.get('qb:warmup:alice');
        return record['qb:warmup:alice'];
      });
      if (stored && stored.revision === 1) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    assert.equal(stored.revision, 1);
    assert.equal(stored.value.plan.days.length, 1);
    assert.equal(stored.value.plan.days[0].posts, 5);
    assert.equal(stored.value.performed.posts, undefined);

    await page.waitForFunction(
      () => document.querySelector('[data-warmup="day"]').textContent === 'Day 1 of 1',
      undefined,
      { timeout: 10000 }
    );

    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('the Publish workspace builds, invalidates and clears a preview', { skip }, async (t) => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-publish-'));
  let context = null;
  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      headless: true,
      acceptDownloads: true,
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
    const book = {
      profiles: {
        alice: {
          handle: 'alice',
          displayName: 'Alice',
          timezone: 'UTC',
          createdAt: null,
          warmupStage: 1,
          limits: { posts: 6, replies: 0, follows: 0 },
          status: 'active',
        },
      },
      order: ['alice'],
      selected: 'alice',
    };
    await worker.evaluate(async (value) => {
      await chrome.storage.local.set({ 'qb:profiles': { value, revision: 1 } });
    }, book);

    const page = await context.newPage();
    const errors = watchErrors(page);
    await page.goto(`chrome-extension://${id}/dashboard/index.html`);
    await page.waitForFunction(
      () => document.querySelector('[data-status="account"] dd').textContent === '@alice',
      undefined,
      { timeout: 10000 }
    );

    // Identity is confirmed in Accounts before any preview can be built.
    await page.fill('[data-publish-identity]', 'alice');

    await page.locator('a[href="#publish"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#publish').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );

    await page.fill('[data-publish-text]', 'A queued post');
    await page.fill('[data-publish-link]', 'https://x.com/example/status/1001');
    await page.fill('[data-publish-at]', '2026-11-29T18:30');
    await page.locator('[data-publish-preview]').click();

    await page.waitForFunction(
      () => document.querySelector('[data-publish-badge]').textContent === 'preview',
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.textContent('[data-publish-handle]'), '@alice');
    assert.match(await page.textContent('[data-publish-when]'), /18:30/);
    assert.equal(await page.textContent('[data-publish-body]'), 'A queued post');
    assert.equal(
      await page.textContent('[data-publish-linkout]'),
      'https://x.com/example/status/1001'
    );
    assert.match(await page.textContent('#publish-note'), /Nothing was posted/);

    // Editing a field marks the built preview stale.
    await page.fill('[data-publish-text]', 'A changed post');
    await page.waitForFunction(
      () => document.querySelector('[data-publish-badge]').textContent === 'stale',
      undefined,
      { timeout: 10000 }
    );
    assert.match(await page.textContent('#publish-note'), /Rebuild the preview/);

    // A rejected link is named, not silently ignored.
    await page.fill('[data-publish-link]', 'not-a-url');
    await page.locator('[data-publish-preview]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-publish-badge]').textContent === 'invalid',
      undefined,
      { timeout: 10000 }
    );
    assert.match(await page.textContent('#publish-note'), /absolute http/);

    // Clear returns the card to its empty state.
    await page.locator('[data-publish-clear]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-publish-badge]').textContent === 'not built',
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.textContent('[data-publish-body]'), 'Build a preview to see the exact payload.');

    // The identity line checks the detected handle against the active profile.
    await page.locator('a[href="#accounts"]').first().click();
    await page.fill('[data-publish-identity]', 'alice');
    await page.waitForFunction(
      () => /confirmed @alice/.test(document.getElementById('publish-identity').textContent),
      undefined,
      { timeout: 10000 }
    );
    await page.fill('[data-publish-identity]', 'bob');
    await page.waitForFunction(
      () => /blocked \(identity-mismatch\)/.test(document.getElementById('publish-identity').textContent),
      undefined,
      { timeout: 10000 }
    );
    await page.fill('[data-publish-identity]', '');
    await page.waitForFunction(
      () => /enter the handle/.test(document.getElementById('publish-identity').textContent),
      undefined,
      { timeout: 10000 }
    );

    // A mismatched identity blocks a new preview even when the form is valid.
    await page.fill('[data-publish-identity]', 'bob');
    await page.locator('a[href="#publish"]').first().click();
    await page.fill('[data-publish-text]', 'A queued post');
    await page.fill('[data-publish-link]', 'https://x.com/example/status/1001');
    await page.locator('[data-publish-preview]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-publish-badge]').textContent === 'blocked',
      undefined,
      { timeout: 10000 }
    );
    assert.match(await page.textContent('#publish-note'), /different account/);

    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('the Cleanup workspace previews a pasted scan and blocks unverified saves', { skip }, async (t) => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-cleanup-'));
  let context = null;
  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      headless: true,
      acceptDownloads: true,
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
    const book = {
      profiles: {
        alice: {
          handle: 'alice',
          displayName: 'Alice',
          timezone: 'UTC',
          createdAt: null,
          warmupStage: 1,
          limits: { posts: 6, replies: 0, follows: 0 },
          status: 'active',
        },
      },
      order: ['alice'],
      selected: 'alice',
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

    // Cleanup is blocked until the account is confirmed.
    await page.locator('a[href="#cleanup"]').first().click();
    await page.fill('[data-cleanup-text]', '1001,unlike,2026-11-20');
    await page.locator('[data-cleanup-preview]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-cleanup-badge]').textContent === 'blocked',
      undefined,
      { timeout: 10000 }
    );
    assert.match(await page.textContent('#cleanup-note'), /Enter the handle/);

    await page.locator('a[href="#accounts"]').first().click();
    await page.fill('[data-publish-identity]', 'alice');
    await page.locator('a[href="#cleanup"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#cleanup').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );

    await page.fill(
      '[data-cleanup-text]',
      '1001,unlike,2026-11-20\n1002,unbookmark,\n1003,delete,1763683200000'
    );
    await page.locator('[data-cleanup-preview]').click();

    await page.waitForFunction(
      () => document.querySelector('[data-cleanup-badge]').textContent === 'dry run',
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.textContent('[data-cleanup="mode"]'), 'dry-run');
    assert.equal(await page.textContent('[data-cleanup="actions"]'), '2');
    assert.equal(await page.textContent('[data-cleanup="blocked"]'), '1');
    assert.equal(await page.textContent('[data-cleanup="next"]'), '1001 (unlike)');
    assert.match(await page.textContent('[data-cleanup-detail]'), /1002 \(unverified-save\)/);
    assert.match(await page.textContent('#cleanup-note'), /Nothing was removed/);

    // A malformed line names the line and does not preview a partial plan.
    await page.fill('[data-cleanup-text]', '1001,unlike');
    await page.locator('[data-cleanup-preview]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-cleanup-badge]').textContent === 'invalid',
      undefined,
      { timeout: 10000 }
    );
    assert.match(await page.textContent('#cleanup-note'), /Line 1.*id,kind,proof-date/);

    await page.locator('[data-cleanup-clear]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-cleanup-badge]').textContent === 'not built',
      undefined,
      { timeout: 10000 }
    );

    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('the Plan workspace builds a preview from pasted status ids and timing', { skip }, async (t) => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-plan-'));
  let context = null;
  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      headless: true,
      acceptDownloads: true,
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
    const book = {
      profiles: {
        alice: {
          handle: 'alice',
          displayName: 'Alice',
          timezone: 'UTC',
          createdAt: null,
          warmupStage: 1,
          limits: { posts: 6, replies: 0, follows: 0 },
          status: 'active',
        },
      },
      order: ['alice'],
      selected: 'alice',
    };
    await worker.evaluate(
      async ({ book }) => {
        await chrome.storage.local.set({
          'qb:profiles': { value: book, revision: 1 },
        });
      },
      { book }
    );

    const page = await context.newPage();
    const errors = watchErrors(page);
    await page.goto(`chrome-extension://${id}/dashboard/index.html`);
    await page.waitForFunction(
      () => document.body.getAttribute('data-queuebird-connected') === 'yes',
      undefined,
      { timeout: 10000 }
    );

    await page.locator('a[href="#plan"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#plan').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );

    // The zone follows the active profile.
    assert.equal(await page.inputValue('[data-plan-timezone]'), 'UTC');

    await page.fill(
      '[data-plan-items]',
      '1800000000000000001\n1800000000000000002,unavailable\n1800000000000000003'
    );
    await page.locator('[data-plan-build]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-plan-badge]').textContent === 'preview',
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.textContent('[data-plan="slots"]'), '2');
    assert.equal(await page.textContent('[data-plan="skipped"]'), '1');
    assert.equal(await page.textContent('[data-plan="conflicts"]'), '0');
    assert.equal(await page.locator('[data-plan-rows] tr').count(), 2);
    assert.match(await page.textContent('[data-plan-detail]'), /skipped as unavailable/);
    assert.match(await page.textContent('#plan-note'), /Nothing was scheduled/);

    // Changing timing marks the preview stale until it is rebuilt.
    await page.locator('#plan details.advanced summary', { hasText: 'Timing' }).click();
    await page.fill('[data-plan-gap]', '60');
    await page.waitForFunction(
      () => document.querySelector('[data-plan-badge]').textContent === 'stale',
      undefined,
      { timeout: 10000 }
    );

    // A malformed line is refused with its number, not partially previewed.
    await page.fill('[data-plan-items]', '1800000000000000001\nnot-an-id');
    await page.locator('[data-plan-build]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-plan-badge]').textContent === 'invalid',
      undefined,
      { timeout: 10000 }
    );
    assert.match(await page.textContent('#plan-note'), /Line 2.*digits/);

    await page.locator('[data-plan-clear]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-plan-badge]').textContent === 'not built',
      undefined,
      { timeout: 10000 }
    );

    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('the Settings workspace shows live facts and downloads value-free diagnostics', { skip }, async (t) => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-settings-'));
  let context = null;
  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      headless: true,
      acceptDownloads: true,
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
    const version = await worker.evaluate(() => chrome.runtime.getManifest().version);
    const book = {
      profiles: {
        alice: {
          handle: 'alice',
          displayName: 'Alice',
          timezone: 'Africa/Lagos',
          createdAt: null,
          warmupStage: 1,
          limits: { posts: 6, replies: 0, follows: 0 },
          status: 'active',
        },
      },
      order: ['alice'],
      selected: 'alice',
    };
    await worker.evaluate(
      async ({ book, now }) => {
        await chrome.storage.local.set({
          'qb:profiles': { value: book, revision: 1 },
          'qb:warmup:alice': {
            value: { plan: { days: [{ posts: 1, replies: 0, follows: 0 }], startDate: '2026-11-30' }, performed: {} },
            revision: 1,
          },
          'qb:log': {
            value: {
              limit: 300,
              nextSeq: 2,
              dropped: 0,
              entries: [
                {
                  seq: 1,
                  at: now,
                  type: 'profile-added',
                  level: 'info',
                  message: 'Added @alice',
                  data: null,
                },
              ],
            },
            revision: 1,
          },
        });
      },
      { book, now: Date.now() }
    );

    const page = await context.newPage();
    const errors = watchErrors(page);
    await page.goto(`chrome-extension://${id}/dashboard/index.html`);
    await page.waitForFunction(
      () => document.body.getAttribute('data-queuebird-connected') === 'yes',
      undefined,
      { timeout: 10000 }
    );

    await page.locator('a[href="#settings"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#settings').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );

    await page.waitForFunction(
      (expected) => document.querySelector('[data-settings="version"]').textContent === expected,
      version,
      { timeout: 10000 }
    );
    assert.equal(await page.textContent('[data-settings="channel"]'), 'unpacked extension');
    const legacyNotice = await page.locator('[data-legacy-notice]').textContent();
    assert.match(legacyNotice, /Legacy build notice:/);
    assert.match(legacyNotice, /extension-only/);
    assert.equal(await page.textContent('[data-settings="dry-run"]'), 'on (locked)');
    assert.equal(await page.textContent('[data-settings="profile"]'), '@alice');
    assert.equal(await page.textContent('[data-settings="timezone"]'), 'Africa/Lagos');
    assert.equal(await page.textContent('[data-settings="keys"]'), '3');

    // The stored audit log is shown and can be cleared.
    await page.locator('[data-audit] summary').click();
    await page.waitForFunction(
      () => /Added @alice/.test(document.querySelector('[data-audit-list]').textContent),
      undefined,
      { timeout: 10000 }
    );
    assert.match(await page.textContent('[data-audit-note]'), /1 entry/);
    await page.locator('[data-audit-clear]').click();
    await page.waitForFunction(
      () => /No activity yet/.test(document.querySelector('[data-audit-list]').textContent),
      undefined,
      { timeout: 10000 }
    );

    let clearedLog = null;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      clearedLog = await worker.evaluate(async () => {
        const record = await chrome.storage.local.get('qb:log');
        return record['qb:log'];
      });
      if (clearedLog && clearedLog.value.entries.length === 0) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(clearedLog.value.entries.length, 0);
    assert.equal(clearedLog.value.nextSeq, 2);

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('[data-settings-diagnostics]').click(),
    ]);
    const file = await download.path();
    const bundle = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(bundle.schema, 1);
    assert.equal(bundle.version, version);
    assert.equal(bundle.dryRun, true);
    assert.deepEqual(bundle.storage.keys, ['log', 'profiles', 'warmup:alice']);
    assert.deepEqual(bundle.log, { entries: 0, dropped: 0, levels: {}, types: {} });
    assert.equal(bundle.profiles.active, '@alice');
    assert.equal(JSON.stringify(bundle).includes('displayName'), false);
    assert.match(await page.textContent('#settings-note'), /Stored values were not included/);

    // A backup carries the values; restoring validates the whole file first.
    await page.locator('[data-backup] summary').click();
    const [backupDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('[data-backup-download]').click(),
    ]);
    const backupText = fs.readFileSync(await backupDownload.path(), 'utf8');
    const backup = JSON.parse(backupText);
    assert.equal(backup.kind, 'backup');
    assert.deepEqual(
      backup.entries.map((entry) => entry.key),
      ['log', 'profiles', 'warmup:alice']
    );
    assert.match(await page.textContent('[data-backup-note]'), /3 record\(s\)/);

    await page.fill('[data-backup-text]', backupText);
    await page.locator('[data-backup-restore]').click();
    await page.waitForFunction(
      () => /Restored 3 record\(s\)/.test(document.querySelector('[data-backup-note]').textContent),
      undefined,
      { timeout: 10000 }
    );

    await page.fill(
      '[data-backup-text]',
      JSON.stringify({ product: 'queuebird', kind: 'backup', schema: 2, entries: [] })
    );
    await page.locator('[data-backup-restore]').click();
    await page.waitForFunction(
      () => /Not restored: empty-backup/.test(document.querySelector('[data-backup-note]').textContent),
      undefined,
      { timeout: 10000 }
    );

    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('the Library renders harvested posts and sends available ids to Plan', { skip }, async (t) => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-library-'));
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
    const book = {
      profiles: {
        alice: {
          handle: 'alice',
          displayName: 'Alice',
          timezone: 'UTC',
          createdAt: null,
          warmupStage: 1,
          limits: { posts: 6, replies: 0, follows: 0 },
          status: 'active',
        },
      },
      order: ['alice'],
      selected: 'alice',
    };
    const library = {
      version: 1,
      handle: 'alice',
      capturedAt: Date.UTC(2026, 11, 1, 9, 0, 0),
      harvest: { found: 3, duplicates: 1, unresolved: 0 },
      items: [
        {
          statusId: '1001',
          author: 'alice',
          url: 'https://x.com/alice/status/1001',
          text: 'first video',
          media: 'video',
          availability: 'available',
          used: false,
        },
        {
          statusId: '1002',
          author: 'bob',
          url: 'https://x.com/bob/status/1002',
          text: 'second photo',
          media: 'photo',
          availability: 'unavailable',
          used: false,
        },
        {
          statusId: '1003',
          author: null,
          url: 'https://x.com/i/status/1003',
          text: 'third text',
          media: null,
          availability: 'unknown',
          used: true,
        },
      ],
    };

    await worker.evaluate(
      async ({ book, library }) => {
        await chrome.storage.local.set({
          'qb:profiles': { value: book, revision: 1 },
          'qb:library:alice': { value: library, revision: 1 },
        });
      },
      { book, library }
    );

    const page = await context.newPage();
    const errors = watchErrors(page);
    await page.goto(`chrome-extension://${id}/dashboard/index.html`);
    await page.waitForFunction(
      () => document.body.getAttribute('data-queuebird-connected') === 'yes',
      undefined,
      { timeout: 10000 }
    );

    // Sources reports the last harvest, not invented numbers.
    await page.locator('a[href="#sources"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#sources').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.textContent('[data-harvest="collected"]'), '3');
    assert.equal(await page.textContent('[data-harvest="duplicates"]'), '1');
    assert.equal(await page.textContent('[data-harvest="unresolved"]'), '0');

    // With no X tab, harvesting refuses instead of pretending.
    await page.click('[data-harvest-run]');
    await page.waitForFunction(
      () => /Open x.com in a tab first/.test(document.getElementById('harvest-note').textContent),
      undefined,
      { timeout: 10000 }
    );

    await page.locator('a[href="#library"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#library').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );

    assert.equal(await page.textContent('[data-library="collected"]'), '3');
    assert.equal(await page.textContent('[data-library="available"]'), '1');
    assert.equal(await page.textContent('[data-library="unknown"]'), '1');
    assert.equal(await page.textContent('[data-library="used"]'), '1');
    assert.equal(await page.locator('[data-library-rows] tr').count(), 3);
    assert.match(
      await page.textContent('[data-library-rows]'),
      /available[\s\S]*unavailable[\s\S]*unknown/
    );

    // Filters narrow the table without touching the stored library.
    await page.selectOption('[data-library-filter-availability]', 'available');
    await page.waitForFunction(
      () => document.querySelectorAll('[data-library-rows] tr').length === 1,
      undefined,
      { timeout: 10000 }
    );
    await page.selectOption('[data-library-filter-availability]', 'all');
    await page.waitForFunction(
      () => document.querySelectorAll('[data-library-rows] tr').length === 3,
      undefined,
      { timeout: 10000 }
    );

    // Marking used and removing write through the worker.
    await page.click('[data-library-toggle-used="1002"]');
    await page.waitForFunction(
      () => /Marked 1002 as used/.test(document.getElementById('library-note').textContent),
      undefined,
      { timeout: 10000 }
    );
    await page.click('[data-library-remove="1003"]');
    await page.waitForFunction(
      () => /Removed 1003/.test(document.getElementById('library-note').textContent),
      undefined,
      { timeout: 10000 }
    );

    // Only the unused, non-dead id is offered to Plan.
    await page.click('[data-library-to-plan]');
    await page.waitForFunction(
      () => document.querySelector('#plan').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.inputValue('[data-plan-items]'), '1001');

    // Clearing is a two-step action, then the stored library is empty.
    await page.locator('a[href="#library"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#library').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );
    await page.click('[data-library-clear]');
    assert.equal(await page.textContent('[data-library-clear]'), 'Confirm clear');
    await page.click('[data-library-clear]');
    await page.waitForFunction(
      () => /Library cleared/.test(document.getElementById('library-note').textContent),
      undefined,
      { timeout: 10000 }
    );

    const stored = await worker.evaluate(async () => {
      const record = await chrome.storage.local.get('qb:library:alice');
      return record['qb:library:alice'];
    });
    assert.equal(stored.value.items.length, 0);
    assert.equal(stored.value.handle, 'alice');
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('the parked photo pool stays out of Plan until Mix Pics is on and syncs with the Library', { skip }, async (t) => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-photos-'));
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
    // The thumbnail is decorative; answer it locally so the test never
    // depends on the network and a 404 never lands in the console log.
    const pixel = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
      'base64'
    );
    await context.route('https://pbs.twimg.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'image/png', body: pixel })
    );
    let worker = context.serviceWorkers()[0];
    if (!worker) {
      worker = await context.waitForEvent('serviceworker', { timeout: 20000 }).catch(() => null);
    }
    if (!worker) {
      t.skip('the extension service worker did not register in this browser build');
      return;
    }

    const id = new URL(worker.url()).host;
    const book = {
      profiles: {
        alice: {
          handle: 'alice',
          displayName: 'Alice',
          timezone: 'UTC',
          createdAt: null,
          warmupStage: 1,
          limits: { posts: 6, replies: 0, follows: 0 },
          status: 'active',
        },
      },
      order: ['alice'],
      selected: 'alice',
    };
    const library = {
      version: 1,
      handle: 'alice',
      capturedAt: Date.UTC(2026, 11, 1, 9, 0, 0),
      harvest: { found: 4, duplicates: 0, unresolved: 0 },
      items: [
        {
          statusId: '1001',
          author: 'alice',
          url: 'https://x.com/alice/status/1001',
          text: 'first video link',
          media: 'video',
          availability: 'available',
          used: false,
        },
        {
          statusId: '1002',
          author: 'bob',
          url: 'https://x.com/bob/status/1002',
          text: 'first parked photo',
          media: 'photo',
          availability: 'available',
          used: false,
          thumb: 'https://pbs.twimg.com/media/one.jpg',
        },
        {
          statusId: '1003',
          author: 'carol',
          url: 'https://x.com/carol/status/1003',
          text: 'second parked photo',
          media: 'photo',
          availability: 'available',
          used: false,
        },
        {
          statusId: '1004',
          author: 'dave',
          url: 'https://x.com/dave/status/1004',
          text: 'second text link',
          media: null,
          availability: 'available',
          used: false,
        },
      ],
    };
    const pool = {
      version: 1,
      handle: 'alice',
      capturedAt: Date.UTC(2026, 11, 1, 9, 5, 0),
      mixPics: false,
      mixRatio: 1,
      cursor: 0,
      photos: [
        {
          statusId: '1002',
          author: 'bob',
          url: 'https://x.com/bob/status/1002',
          text: 'first parked photo',
          media: 'photo',
          availability: 'available',
          used: false,
          thumb: 'https://pbs.twimg.com/media/one.jpg',
        },
        {
          statusId: '1003',
          author: 'carol',
          url: 'https://x.com/carol/status/1003',
          text: 'second parked photo',
          media: 'photo',
          availability: 'available',
          used: false,
          thumb: null,
        },
      ],
    };

    await worker.evaluate(
      async ({ book, library, pool }) => {
        await chrome.storage.local.set({
          'qb:profiles': { value: book, revision: 1 },
          'qb:library:alice': { value: library, revision: 1 },
          'qb:photos:alice': { value: pool, revision: 1 },
        });
      },
      { book, library, pool }
    );

    const readPool = () =>
      worker.evaluate(async () => {
        const record = await chrome.storage.local.get('qb:photos:alice');
        return record['qb:photos:alice'];
      });
    const readLibrary = () =>
      worker.evaluate(async () => {
        const record = await chrome.storage.local.get('qb:library:alice');
        return record['qb:library:alice'];
      });

    const page = await context.newPage();
    const errors = watchErrors(page);
    await page.goto(`chrome-extension://${id}/dashboard/index.html`);
    await page.waitForFunction(
      () => document.body.getAttribute('data-queuebird-connected') === 'yes',
      undefined,
      { timeout: 10000 }
    );

    // Collect photos is opt-in: Sources starts with the box unticked.
    await page.locator('a[href="#sources"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#sources').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.locator('[data-harvest-photos]').isChecked(), false);

    // The Library shows the parked panel and the photo rows stay in the table.
    await page.locator('a[href="#library"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#library').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );
    await page.waitForFunction(
      () => document.querySelectorAll('[data-photos-rows] tr').length === 2,
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.locator('[data-library-rows] tr').count(), 4);
    assert.equal(await page.textContent('[data-library="photos"]'), '2');
    assert.equal(await page.textContent('[data-photos="count"]'), '2');
    assert.equal(await page.textContent('[data-photos="limit"]'), '500');
    assert.equal(await page.textContent('[data-photos="mix"]'), 'off');
    assert.equal(await page.textContent('[data-photos-badge]'), 'Mix Pics off');
    assert.equal(await page.locator('[data-photos-mix]').isChecked(), false);
    assert.equal(await page.inputValue('[data-photos-ratio]'), '1');
    assert.equal(
      await page.getAttribute('[data-photos-rows] tr img', 'src'),
      'https://pbs.twimg.com/media/one.jpg'
    );
    const parkedText = await page.textContent('[data-photos-rows]');
    assert.match(parkedText, /first parked photo/);
    assert.match(parkedText, /second parked photo/);
    assert.match(parkedText, /available/);

    // Mix Pics OFF: Send to Plan hands over links only; the photos stay parked.
    await page.click('[data-library-to-plan]');
    await page.waitForFunction(
      () => document.querySelector('#plan').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.inputValue('[data-plan-items]'), '1001\n1004');
    assert.match(
      await page.textContent('#library-note'),
      /2 parked photo\(s\) kept out \(Mix Pics is off\)/
    );
    let stored = await readPool();
    assert.equal(stored.value.mixPics, false);
    assert.equal(stored.value.cursor, 0);

    // Mix Pics ON: photos fold in between links and the rotation advances.
    await page.locator('a[href="#library"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#library').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );
    await page.locator('[data-photos-mix]').check();
    await page.waitForFunction(
      () => /Mix Pics on/.test(document.getElementById('photos-note').textContent),
      undefined,
      { timeout: 10000 }
    );
    await page.waitForFunction(
      () => document.querySelector('[data-photos="mix"]').textContent === 'on',
      undefined,
      { timeout: 10000 }
    );
    stored = await readPool();
    assert.equal(stored.value.mixPics, true);
    assert.equal(stored.value.cursor, 0);

    await page.click('[data-library-to-plan]');
    await page.waitForFunction(
      () => document.querySelector('#plan').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.inputValue('[data-plan-items]'), '1001\n1002\n1004\n1003');
    stored = await readPool();
    assert.equal(stored.value.cursor, 1);

    // Ratio 2: one photo after every two links, leftovers appended; the ratio
    // change resets the rotation cursor.
    await page.locator('a[href="#library"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#library').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );
    await page.fill('[data-photos-ratio]', '2');
    await page.locator('[data-photos-ratio]').dispatchEvent('change');
    await page.waitForFunction(
      () => /One photo after every 2 link/.test(document.getElementById('photos-note').textContent),
      undefined,
      { timeout: 10000 }
    );
    stored = await readPool();
    assert.equal(stored.value.mixRatio, 2);
    assert.equal(stored.value.cursor, 0);

    await page.click('[data-library-to-plan]');
    await page.waitForFunction(
      () => document.querySelector('#plan').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.inputValue('[data-plan-items]'), '1001\n1004\n1002\n1003');

    // Pool actions sync used flags into the Library record.
    await page.locator('a[href="#library"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#library').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );
    await page.waitForFunction(
      () => document.querySelectorAll('[data-photos-rows] tr').length === 2,
      undefined,
      { timeout: 10000 }
    );
    await page.click('[data-photos-toggle-used="1002"]');
    await page.waitForFunction(
      () => /Marked photo 1002 as used/.test(document.getElementById('photos-note').textContent),
      undefined,
      { timeout: 10000 }
    );
    // The Library record is saved right after the pool; wait until it lands
    // instead of racing the transient note line.
    let storedLibrary = null;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      storedLibrary = await readLibrary();
      const photo = storedLibrary.value.items.filter((item) => item.statusId === '1002')[0];
      if (photo && photo.used === true) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    stored = await readPool();
    assert.equal(stored.value.photos.filter((item) => item.statusId === '1002')[0].used, true);
    assert.equal(
      storedLibrary.value.items.filter((item) => item.statusId === '1002')[0].used,
      true
    );

    await page.click('[data-photos-remove="1003"]');
    await page.waitForFunction(
      () => /Removed photo 1003/.test(document.getElementById('photos-note').textContent),
      undefined,
      { timeout: 10000 }
    );
    await page.waitForFunction(
      () => document.querySelectorAll('[data-photos-rows] tr').length === 1,
      undefined,
      { timeout: 10000 }
    );
    stored = await readPool();
    assert.deepEqual(
      stored.value.photos.map((item) => item.statusId),
      ['1002']
    );
    storedLibrary = await readLibrary();
    assert.equal(
      storedLibrary.value.items.filter((item) => item.statusId === '1003')[0].used,
      true
    );
    assert.equal(await page.textContent('[data-library="photos"]'), '1');

    // Clearing is a two-step action and marks the parked photos used.
    await page.click('[data-photos-clear]');
    assert.equal(await page.textContent('[data-photos-clear]'), 'Confirm clear parked photos');
    await page.click('[data-photos-clear]');
    await page.waitForFunction(
      () => /Parked photo pool cleared/.test(document.getElementById('photos-note').textContent),
      undefined,
      { timeout: 10000 }
    );
    stored = await readPool();
    assert.equal(stored.value.photos.length, 0);
    assert.equal(stored.value.capturedAt, null);
    storedLibrary = await readLibrary();
    assert.equal(
      storedLibrary.value.items.filter((item) => item.statusId === '1002')[0].used,
      true
    );
    assert.equal(
      storedLibrary.value.items.filter((item) => item.statusId === '1001')[0].used,
      false
    );
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('the DM Bot workspace saves rules, dry-runs a pasted scan and never sends', { skip }, async (t) => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-dm-'));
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
    const book = {
      profiles: {
        alice: {
          handle: 'alice',
          displayName: 'Alice',
          timezone: 'UTC',
          createdAt: null,
          warmupStage: 1,
          limits: { posts: 6, replies: 0, follows: 0 },
          status: 'active',
        },
      },
      order: ['alice'],
      selected: 'alice',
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

    await page.locator('a[href="#dm"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#dm').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.locator('[data-dm-live-start]').isDisabled(), true);
    assert.equal(await page.locator('[data-dm-live-stop]').isDisabled(), true);

    // Save a rule from the form.
    await page.fill('[data-dm-rule-name]', 'Greeting');
    await page.fill('[data-dm-rule-keywords]', 'hello');
    await page.fill('[data-dm-rule-template]', 'Hi {{sender}}, thanks for the message.');
    await page.locator('[data-dm-rule-save]').click();
    await page.waitForFunction(
      () => /Saved rule/.test(document.getElementById('dm-rule-note').textContent),
      undefined,
      { timeout: 10000 }
    );
    // The note appears before the refresh that repaints the stats; wait for
    // the repaint instead of racing it.
    await page.waitForFunction(
      () =>
        document.querySelector('[data-dm="rules"]').textContent === '1' &&
        document.querySelector('[data-dm="enabled"]').textContent === '1',
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.textContent('[data-dm="rules"]'), '1');
    assert.equal(await page.textContent('[data-dm="enabled"]'), '1');
    assert.match(await page.textContent('[data-dm-rule-rows]'), /Greeting/);
    assert.match(await page.textContent('[data-dm-rule-rows]'), /has hello/);

    // A bad placeholder is refused and changes nothing.
    await page.fill('[data-dm-rule-name]', 'Bad');
    await page.fill('[data-dm-rule-keywords]', 'x');
    await page.fill('[data-dm-rule-template]', 'Hi {{bogus}}');
    await page.locator('[data-dm-rule-save]').click();
    await page.waitForFunction(
      () => /placeholder/.test(document.getElementById('dm-rule-note').textContent),
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.textContent('[data-dm="rules"]'), '1');

    // Clear the form and dry-run a pasted scan.
    await page.fill('[data-dm-rule-name]', '');
    await page.fill('[data-dm-rule-keywords]', '');
    await page.fill('[data-dm-rule-template]', '');
    const now = Date.now();
    const scan = [
      {
        id: '1001',
        threadId: '900',
        sender: 'alice',
        text: 'hello there',
        at: now - 5 * 60 * 1000,
        inbound: true,
      },
      {
        id: '1002',
        threadId: '901',
        sender: 'bob',
        text: 'unrelated',
        at: now - 4 * 60 * 1000,
        inbound: true,
      },
    ];
    await page.fill('[data-dm-scan]', JSON.stringify(scan));
    await page.locator('[data-dm-dryrun]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-dm-plan-badge]').textContent === '1 planned',
      undefined,
      { timeout: 10000 }
    );
    const planText = await page.textContent('[data-dm-plan-rows]');
    assert.match(planText, /@alice/);
    assert.match(planText, /\(Automated reply\)/);
    assert.match(await page.textContent('#dm-note'), /Dry run only/);
    assert.doesNotMatch(planText, /@bob/);

    // Nothing was logged or sent.
    assert.equal(await page.textContent('[data-dm="logged"]'), '0');
    const stored = await worker.evaluate(async () => {
      const record = await chrome.storage.local.get('qb:dm:alice');
      return record['qb:dm:alice'];
    });
    assert.equal(stored.value.rules.length, 1);
    assert.equal(stored.value.log.entries.length, 0);

    // The rule survives a reload; disable and remove work.
    await page.reload();
    await page.waitForFunction(
      () => document.body.getAttribute('data-queuebird-connected') === 'yes',
      undefined,
      { timeout: 10000 }
    );
    await page.locator('a[href="#dm"]').first().click();
    await page.waitForFunction(
      () => /Greeting/.test(document.querySelector('[data-dm-rule-rows]').textContent),
      undefined,
      { timeout: 10000 }
    );
    await page.locator('[data-dm-rule-toggle]').first().click();
    await page.waitForFunction(
      () => document.querySelector('[data-dm="enabled"]').textContent === '0',
      undefined,
      { timeout: 10000 }
    );
    await page.locator('[data-dm-rule-remove]').first().click();
    await page.waitForFunction(
      () => document.querySelector('[data-dm="rules"]').textContent === '0',
      undefined,
      { timeout: 10000 }
    );

    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('the Analytics workspace builds a report from a pasted scan, applies a threshold and exports CSV', { skip }, async (t) => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-analytics-'));
  let context = null;
  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      headless: true,
      acceptDownloads: true,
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
    const book = {
      profiles: {
        alice: {
          handle: 'alice',
          displayName: 'Alice',
          timezone: 'UTC',
          createdAt: null,
          warmupStage: 1,
          limits: { posts: 6, replies: 0, follows: 0 },
          status: 'active',
        },
      },
      order: ['alice'],
      selected: 'alice',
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

    await page.locator('a[href="#analytics"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#analytics').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.locator('[data-analytics-fetch]').isDisabled(), true);
    assert.equal(await page.locator('[data-analytics-stop]').isDisabled(), true);

    const tue10 = Date.UTC(2026, 11, 1, 10, 0, 0);
    const scan = [
      { id: '1001', at: tue10, likes: 6000, reposts: 20, replies: 5, views: 90000 },
      { id: '1002', at: tue10 + 30 * 60 * 1000, likes: 6000, reposts: 10, replies: 0, views: null },
      { id: '1003', at: tue10 + 8 * 60 * 60 * 1000, likes: 10, reposts: 1, replies: 1, views: 100 },
    ];
    await page.fill('[data-analytics-scan]', JSON.stringify(scan));
    await page.fill('[data-analytics-threshold]', '5000');
    await page.locator('[data-analytics-build]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-analytics="count"]').textContent === '3',
      undefined,
      { timeout: 10000 }
    );

    assert.equal(await page.textContent('[data-analytics="engagement"]'), '12047');
    assert.equal(await page.textContent('[data-analytics="avg"]'), '4015.7');
    assert.equal(await page.textContent('[data-analytics="views"]'), '90100');
    assert.equal(await page.textContent('[data-analytics-saved]'), 'saved');
    assert.equal(await page.textContent('[data-analytics-best-badge]'), '2 of 3');
    const bestText = await page.textContent('[data-analytics-best-rows]');
    assert.match(bestText, /#1001/);
    assert.match(bestText, /#1002/);
    assert.doesNotMatch(bestText, /#1003/);
    assert.equal(await page.textContent('[data-analytics-zone]'), 'UTC');
    const cell = await page.evaluate(() => {
      const tds = document.querySelectorAll('[data-analytics-heatmap] tr')[2].querySelectorAll('td');
      return { count: tds[10].getAttribute('data-count'), avg: tds[10].getAttribute('data-avg') };
    });
    assert.deepEqual(cell, { count: '2', avg: '6017.5' });
    const timesText = await page.textContent('[data-analytics-times-rows]');
    assert.match(timesText, /Tuesday/);
    assert.match(timesText, /10:00/);
    assert.match(await page.textContent('#analytics-note'), /Saved 3 posts/);

    // Lower the threshold: all three posts qualify.
    await page.fill('[data-analytics-threshold]', '10');
    await page.locator('[data-analytics-apply]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-analytics-best-badge]').textContent === '3 of 3',
      undefined,
      { timeout: 10000 }
    );
    assert.match(await page.textContent('#analytics-note'), /Threshold set to 10 likes/);

    // A malformed scan is refused and changes nothing.
    await page.fill('[data-analytics-scan]', 'not json');
    await page.locator('[data-analytics-build]').click();
    await page.waitForFunction(
      () => /not valid JSON/.test(document.getElementById('analytics-note').textContent),
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.textContent('[data-analytics="count"]'), '3');

    // CSV export downloads a real file with a header and one row per post.
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 10000 }),
      page.locator('[data-analytics-csv]').click(),
    ]);
    assert.equal(download.suggestedFilename(), 'queuebird-analytics-alice.csv');
    const csvPath = await download.path();
    const csv = fs.readFileSync(csvPath, 'utf8');
    const lines = csv.trim().split('\r\n');
    assert.equal(lines[0], 'id,posted_at,day,hour,likes,reposts,replies,views,media,engagement');
    assert.equal(lines.length, 4);

    const stored = await worker.evaluate(async () => {
      const record = await chrome.storage.local.get('qb:analytics:alice');
      return record['qb:analytics:alice'];
    });
    assert.equal(stored.value.posts.length, 3);
    assert.equal(stored.value.threshold, 10);
    assert.equal(typeof stored.value.savedAt, 'number');

    // Reload: the saved report and threshold come back.
    await page.reload();
    await page.waitForFunction(
      () => document.body.getAttribute('data-queuebird-connected') === 'yes',
      undefined,
      { timeout: 10000 }
    );
    await page.locator('a[href="#analytics"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('[data-analytics="count"]').textContent === '3',
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.inputValue('[data-analytics-threshold]'), '10');
    assert.equal(await page.textContent('[data-analytics-best-badge]'), '3 of 3');

    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('a quote wrapper is stored and shown as the original post with its wrapper provenance', { skip }, async (t) => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-wrapper-'));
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
    const book = {
      profiles: {
        alice: {
          handle: 'alice',
          displayName: 'Alice',
          timezone: 'UTC',
          createdAt: null,
          warmupStage: 1,
          limits: { posts: 6, replies: 0, follows: 0 },
          status: 'active',
        },
      },
      order: ['alice'],
      selected: 'alice',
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

    // The built dashboard's vendor core resolves the wrapper end to end.
    const merged = await page.evaluate(() =>
      QueuebirdLibraryModel.mergeHarvest({
        record: null,
        observations: [
          {
            href: 'https://x.com/alice/status/100',
            text: 'quoted clip',
            hasVideo: true,
            hasPhoto: false,
            photoSrc: null,
            embedHrefs: ['https://x.com/creator/status/200'],
            socialContext: 'From creator',
          },
        ],
        handle: 'alice',
        now: Date.UTC(2026, 11, 22, 9, 0, 0),
      })
    );
    assert.equal(merged.ok, true);
    assert.equal(merged.added, 1);
    assert.equal(merged.value.items[0].statusId, '200');
    assert.equal(merged.value.items[0].author, 'creator');
    assert.equal(merged.value.items[0].url, 'https://x.com/creator/status/200');
    assert.deepEqual(merged.value.items[0].wrapperOf, { id: '100', author: 'alice' });

    // Seed that library, reload, and check the row shows the original plus provenance.
    await worker.evaluate(async (library) => {
      await chrome.storage.local.set({ 'qb:library:alice': { value: library, revision: 1 } });
    }, merged.value);
    await page.reload();
    await page.waitForFunction(
      () => document.body.getAttribute('data-queuebird-connected') === 'yes',
      undefined,
      { timeout: 10000 }
    );
    await page.locator('a[href="#library"]').first().click();
    await page.waitForFunction(
      () => document.querySelectorAll('[data-library-rows] tr').length === 1,
      undefined,
      { timeout: 10000 }
    );
    const rowText = await page.textContent('[data-library-rows]');
    assert.match(rowText, /@creator/);
    assert.match(rowText, /via wrapper @alice/);
    assert.equal(await page.locator('[data-library-wrapper-of="100"]').count(), 1);
    assert.equal(await page.locator('[data-library-toggle-used="200"]').count(), 1);

    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('the caption pool files captions per media, queues caption-only posts and rotates own media', { skip }, async (t) => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-captions-'));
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
    const book = {
      profiles: {
        alice: {
          handle: 'alice',
          displayName: 'Alice',
          timezone: 'UTC',
          createdAt: null,
          warmupStage: 1,
          limits: { posts: 6, replies: 0, follows: 0 },
          status: 'active',
        },
      },
      order: ['alice'],
      selected: 'alice',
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

    await page.locator('a[href="#plan"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#plan').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );

    // The new controls exist and start neutral.
    assert.equal(await page.inputValue('[data-postnow-caption-only]'), '0');
    assert.equal(await page.locator('[data-postnow-use-own-media]').isChecked(), false);

    // Save a pool with a weight, two media groups and a pinned clip name.
    await page.locator('#plan summary', { hasText: 'Caption pool' }).first().click();
    await page.fill(
      '[data-postnow-captions]',
      ['general line|2', 'photo line|photo', 'video line|video', 'clip-42 line||clip-42'].join('\n')
    );
    await page.locator('[data-postnow-save-captions]').click();
    await page.waitForFunction(
      () => /Saved 4 caption\(s\) for @alice/.test(document.getElementById('postnow-captions-note').textContent),
      undefined,
      { timeout: 10000 }
    );

    // A bad line is refused and changes nothing.
    await page.fill('[data-postnow-captions]', 'ok|not-a-number');
    await page.locator('[data-postnow-save-captions]').click();
    await page.waitForFunction(
      () => /whole number/.test(document.getElementById('postnow-captions-note').textContent),
      undefined,
      { timeout: 10000 }
    );

    // Save two own-media clips; the rotation line starts at zero used.
    await page.locator('#plan summary', { hasText: 'Own media rotation' }).first().click();
    await page.fill(
      '[data-postnow-own-media]',
      ['clip-a|/i/status/1', 'clip-b|/i/status/2'].join('\n')
    );
    await page.locator('[data-postnow-save-own-media]').click();
    await page.waitForFunction(
      () => /Saved 2 clip\(s\) for @alice/.test(document.getElementById('postnow-own-media-note').textContent),
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.textContent('[data-postnow-rotation]'), '0 of 2 used');

    // The stored record carries the media groups, the clip pin and the clips.
    const stored = await worker.evaluate(async () => {
      const record = await chrome.storage.local.get('qb:captions::alice');
      return record['qb:captions::alice'];
    });
    assert.equal(stored.value.version, 1);
    assert.equal(stored.value.pool.length, 4);
    assert.equal(stored.value.pool[1].media, 'photo');
    assert.equal(stored.value.pool[2].media, 'video');
    assert.equal(stored.value.pool[3].mediaKey, 'clip-42');
    assert.equal(stored.value.ownMedia.length, 2);
    assert.equal(stored.value.ownMedia[0].key, 'clip-a');

    // Reload: both boxes are refilled from storage and the rotation line survives.
    await page.reload();
    await page.waitForFunction(
      () => document.body.getAttribute('data-queuebird-connected') === 'yes',
      undefined,
      { timeout: 10000 }
    );
    await page.locator('a[href="#plan"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('[data-postnow-captions]').value.includes('photo line||photo'),
      undefined,
      { timeout: 10000 }
    );
    assert.match(await page.inputValue('[data-postnow-own-media]'), /clip-a\|\/i\/status\/1/);
    assert.equal(await page.textContent('[data-postnow-rotation]'), '0 of 2 used');

    // The built core resolves a media slot, a pinned clip and a caption-only slot.
    const plan = await page.evaluate(() => {
      const model = globalThis.QueuebirdCaptionModel;
      const core = globalThis.QueuebirdCore;
      const parsed = model.parsePoolText(document.querySelector('[data-postnow-captions]').value);
      const built = core['caption-pool'].buildPlan({
        captions: parsed.pool,
        count: 4,
        seed: 7,
        items: [{ media: 'photo' }, { media: 'video' }, { mediaKey: 'clip-42' }, { captionOnly: true }],
      });
      return { ok: built.ok, plan: built.plan };
    });
    assert.equal(plan.ok, true);
    assert.equal(plan.plan.length, 4);
    assert.equal(plan.plan[0].text, 'photo line');
    assert.equal(plan.plan[1].text, 'video line');
    assert.equal(plan.plan[2].text, 'clip-42 line');
    assert.equal(plan.plan[3].link, false);
    assert.equal(plan.plan[3].captionOnly, true);

    // Own-media rotation hands out unused clips first and reshuffles when spent.
    const rotation = await page.evaluate(() => {
      const core = globalThis.QueuebirdCore;
      const entries = [
        { key: 'clip-a', url: '/i/status/1', used: false },
        { key: 'clip-b', url: null, used: false },
      ];
      const first = core['caption-pool'].rotateOwnMedia({ entries, count: 1, seed: 3 });
      const second = core['caption-pool'].rotateOwnMedia({ entries: first.entries, count: 5, seed: 4 });
      const third = core['caption-pool'].rotateOwnMedia({ entries: second.entries, count: 2, seed: 5 });
      return {
        firstUsed: first.entries.filter((entry) => entry.used).length,
        shortPicks: second.picks.length,
        shortReshuffled: second.reshuffled,
        reshuffled: third.reshuffled,
        picks: third.picks.length,
      };
    });
    assert.equal(rotation.firstUsed, 1);
    // Fewer unused clips than asked for: it hands out what is left, no reshuffle.
    assert.equal(rotation.shortPicks, 1);
    assert.equal(rotation.shortReshuffled, false);
    // Every clip used: the whole list reshuffles and starts again.
    assert.equal(rotation.reshuffled, true);
    assert.equal(rotation.picks, 2);

    // Reset rotation marks every clip unused again.
    await page.locator('#plan summary', { hasText: 'Own media rotation' }).first().click();
    await page.locator('[data-postnow-reset-rotation]').click();
    await page.waitForFunction(
      () => /Rotation reset: all 2 clip/.test(document.getElementById('postnow-own-media-note').textContent),
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.textContent('[data-postnow-rotation]'), '0 of 2 used');

    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('the Cleanup workspace scans an open Likes tab, applies a rule and gates Execute', { skip }, async (t) => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-cleanup-scan-'));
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
    const book = {
      profiles: {
        alice: {
          handle: 'alice',
          displayName: 'Alice',
          timezone: 'UTC',
          createdAt: null,
          warmupStage: 1,
          limits: { posts: 6, replies: 0, follows: 0 },
          status: 'active',
        },
      },
      order: ['alice'],
      selected: 'alice',
    };
    const library = {
      version: 1,
      handle: 'alice',
      capturedAt: Date.UTC(2026, 11, 1, 9, 0, 0),
      harvest: { found: 2, duplicates: 0, unresolved: 0 },
      items: [
        {
          statusId: '1001',
          author: 'alice',
          url: 'https://x.com/alice/status/1001',
          text: 'first liked post',
          media: null,
          availability: 'available',
          used: false,
        },
        {
          statusId: '1002',
          author: 'bob',
          url: 'https://x.com/bob/status/1002',
          text: 'second liked post',
          media: 'photo',
          availability: 'unavailable',
          used: false,
        },
      ],
    };
    await worker.evaluate(
      async ({ book, library }) => {
        await chrome.storage.local.set({
          'qb:profiles': { value: book, revision: 1 },
          'qb:library:alice': { value: library, revision: 1 },
        });
      },
      { book, library }
    );

    // A local stand-in for an open Likes tab: no real X traffic. The content
    // script is injected by the extension because the URL matches x.com.
    const likesHtml = [
      '<!doctype html><html><head><title>Likes</title></head><body><main>',
      '<article data-testid="tweet">',
      '<a href="/alice/status/1001"><time datetime="2026-11-01T00:00:00.000Z">Nov 1</time></a>',
      '<div lang="en" dir="auto">first liked post</div>',
      '</article>',
      '<article data-testid="tweet">',
      '<a href="/bob/status/1002"><time datetime="2026-11-02T00:00:00.000Z">Nov 2</time></a>',
      '<div lang="en" dir="auto">second liked post</div>',
      '</article>',
      '<article data-testid="tweet">',
      '<a href="/carol/status/1003"><time datetime="2026-11-03T00:00:00.000Z">Nov 3</time></a>',
      '<div lang="en" dir="auto">third liked post</div>',
      '</article>',
      '</main></body></html>',
    ].join('');
    await context.route('https://x.com/i/history/likes', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: likesHtml })
    );

    const xpage = await context.newPage();
    await xpage.goto('https://x.com/i/history/likes');
    await xpage.waitForSelector('#queuebird-launcher', { timeout: 10000 });

    const page = await context.newPage();
    const errors = watchErrors(page);
    await page.goto(`chrome-extension://${id}/dashboard/index.html`);
    await page.waitForFunction(
      () => document.body.getAttribute('data-queuebird-connected') === 'yes',
      undefined,
      { timeout: 10000 }
    );

    // Confirm the acting account, then open Cleanup.
    await page.locator('a[href="#accounts"]').first().click();
    await page.fill('[data-publish-identity]', 'alice');
    await page.locator('a[href="#cleanup"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#cleanup').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );

    // No saved run yet; resume reports that instead of inventing progress.
    await page.click('[data-cleanup-resume]');
    await page.waitForFunction(
      () => /No saved cleanup run for @alice/.test(document.getElementById('cleanup-note').textContent),
      undefined,
      { timeout: 10000 }
    );

    // Open the rules panel, then skip the scroll loop on a static fixture.
    await page.locator('#cleanup details.advanced').evaluate((el) => {
      el.open = true;
    });
    await page.uncheck('[data-cleanup-scan-scroll]');
    assert.equal(await page.locator('[data-cleanup-execute]').isDisabled(), true);

    await page.click('[data-cleanup-scan]');
    await page.waitForFunction(
      () => document.querySelector('[data-cleanup-badge]').textContent === 'dry run',
      undefined,
      { timeout: 15000 }
    );
    assert.equal(await page.textContent('[data-cleanup="actions"]'), '2');
    assert.equal(await page.textContent('[data-cleanup="blocked"]'), '1');
    assert.equal(await page.textContent('[data-cleanup="next"]'), '1001 (unlike)');
    assert.match(await page.textContent('#cleanup-note'), /Scan complete: 2 actionable, 1 blocked/);
    const rows = await page.locator('[data-cleanup-rows] tr').allTextContents();
    assert.equal(rows.length, 3);
    assert.match(rows[0], /1001.*verified \(library\)/);
    assert.match(rows[1], /1002.*verified \(library\)/);
    assert.match(rows[2], /1003.*unverified \(blocked\)/);
    assert.match(await page.textContent('[data-cleanup-detail]'), /Scanned 3 post\(s\) on likes/);

    // Execute stays disabled until the live box is ticked and the exact typed
    // confirmation is entered; it is never clicked in this smoke (no real X).
    await page.check('[data-cleanup-live]');
    assert.equal(await page.locator('[data-cleanup-execute]').isDisabled(), true);
    await page.fill('[data-cleanup-confirm]', 'cleanup @bob');
    assert.equal(await page.locator('[data-cleanup-execute]').isDisabled(), true);
    await page.fill('[data-cleanup-confirm]', 'cleanup @alice');
    assert.equal(await page.locator('[data-cleanup-execute]').isDisabled(), false);
    await page.uncheck('[data-cleanup-live]');
    assert.equal(await page.locator('[data-cleanup-execute]').isDisabled(), true);

    // The dead-link rule only keeps the post the Library marks unavailable;
    // the two unknown/available posts are never treated as confirmed dead.
    await page.check('input[name="cleanup-rule"][value="linkDeadEmbed"]', { force: true });
    await page.click('[data-cleanup-scan]');
    await page.waitForFunction(
      () =>
        document.querySelector('[data-cleanup="actions"]').textContent === '1' &&
        document.querySelector('[data-cleanup-badge]').textContent === 'dry run',
      undefined,
      { timeout: 15000 }
    );
    assert.equal(await page.textContent('[data-cleanup="blocked"]'), '0');
    assert.match(await page.textContent('#cleanup-note'), /Scan complete: 1 actionable, 0 blocked/);
    const deadRows = await page.locator('[data-cleanup-rows] tr').allTextContents();
    assert.equal(deadRows.length, 1);
    assert.match(deadRows[0], /1002/);

    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('the General Queue adds, pulls across profiles, exports, imports, clears and feeds Cleanup save-proof', { skip }, async (t) => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-general-queue-'));
  let context = null;
  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      headless: true,
      acceptDownloads: true,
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
    const profile = (handle, displayName) => ({
      handle,
      displayName,
      timezone: 'UTC',
      createdAt: null,
      warmupStage: 1,
      limits: { posts: 6, replies: 0, follows: 0 },
      status: 'active',
    });
    const book = {
      profiles: { alice: profile('alice', 'Alice'), bob: profile('bob', 'Bob') },
      order: ['alice', 'bob'],
      selected: 'alice',
    };
    const item = (statusId, author, text, media, availability, used) => ({
      statusId,
      author,
      url: `https://x.com/${author || 'i'}/status/${statusId}`,
      text,
      media,
      availability,
      used,
    });
    const aliceLibrary = {
      version: 1,
      handle: 'alice',
      capturedAt: Date.UTC(2026, 11, 1, 9, 0, 0),
      harvest: { found: 3, duplicates: 0, unresolved: 0 },
      items: [
        item('1001', 'alice', 'first post', 'video', 'available', false),
        item('1002', 'bob', 'second post', 'photo', 'unknown', false),
        item('1003', 'alice', 'third post', 'photo', 'available', true),
      ],
    };
    const bobLibrary = {
      version: 1,
      handle: 'bob',
      capturedAt: Date.UTC(2026, 11, 2, 9, 0, 0),
      harvest: { found: 1, duplicates: 0, unresolved: 0 },
      items: [item('1001', 'alice', 'first post', 'video', 'available', false)],
    };

    await worker.evaluate(
      async ({ book, aliceLibrary, bobLibrary }) => {
        await chrome.storage.local.set({
          'qb:profiles': { value: book, revision: 1 },
          'qb:library:alice': { value: aliceLibrary, revision: 1 },
          'qb:library:bob': { value: bobLibrary, revision: 1 },
        });
      },
      { book, aliceLibrary, bobLibrary }
    );

    const page = await context.newPage();
    const errors = watchErrors(page);
    await page.goto(`chrome-extension://${id}/dashboard/index.html`);
    await page.waitForFunction(
      () => document.body.getAttribute('data-queuebird-connected') === 'yes',
      undefined,
      { timeout: 10000 }
    );

    await page.locator('a[href="#library"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#library').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );

    // No shared record yet: the panel says so honestly and offers no pull.
    assert.equal(await page.textContent('[data-gq-badge]'), 'empty');
    assert.equal(await page.textContent('[data-gq="total"]'), '0');
    assert.equal(await page.textContent('[data-gq="limit"]'), '2000');
    assert.equal(await page.locator('[data-gq-add]').isDisabled(), false);
    assert.equal(await page.locator('[data-gq-pull]').isDisabled(), true);
    assert.match(await page.textContent('[data-gq-rows]'), /The General queue is empty/);
    assert.match(
      await page.textContent('[data-gq-stagger]'),
      /Scheduling order: @alice from \+0d, @bob from \+7d\./
    );

    // Add the two unused Library ids under the niche tag.
    await page.selectOption('[data-gq-tag]', 'niche');
    await page.click('[data-gq-add]');
    await page.waitForFunction(
      () =>
        document.querySelector('[data-gq="total"]').textContent === '2' &&
        document.querySelector('[data-gq-badge]').textContent === 'shared',
      undefined,
      { timeout: 10000 }
    );
    assert.match(
      await page.textContent('#general-queue-note'),
      /Added 2 post\(s\) to the General queue under "niche"\./
    );
    assert.equal(await page.textContent('[data-gq="all"]'), '0');
    assert.equal(await page.textContent('[data-gq="niche"]'), '2');
    assert.equal(await page.textContent('[data-gq="longform"]'), '0');
    assert.equal(await page.locator('[data-gq-rows] tr').count(), 2);
    const addedRows = await page.locator('[data-gq-rows] tr').allTextContents();
    assert.match(addedRows[0], /1001.*niche.*@alice/);
    assert.match(addedRows[1], /1002.*niche.*@alice/);

    let stored = await worker.evaluate(async () => {
      const record = await chrome.storage.local.get('qb:general::shared');
      return record['qb:general::shared'];
    });
    assert.equal(stored.value.version, 1);
    assert.deepEqual(
      stored.value.items.map((entry) => [entry.statusId, entry.tag, entry.source]),
      [
        ['1001', 'niche', 'alice'],
        ['1002', 'niche', 'alice'],
      ]
    );

    // Adding again finds both already queued and changes nothing.
    await page.click('[data-gq-add]');
    await page.waitForFunction(
      () =>
        /Added 0 post\(s\) to the General queue under "niche"\. 2 already queued\./.test(
          document.getElementById('general-queue-note').textContent
        ),
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.textContent('[data-gq="total"]'), '2');
    assert.equal(await page.locator('[data-gq-rows] tr').count(), 2);

    // Export downloads a JSON copy of the shared queue.
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 10000 }),
      page.click('[data-gq-export]'),
    ]);
    assert.equal(download.suggestedFilename(), 'queuebird-general-queue.json');
    const exportedText = fs.readFileSync(await download.path(), 'utf8');
    const exported = JSON.parse(exportedText);
    assert.equal(exported.version, 1);
    assert.deepEqual(
      exported.items.map((entry) => [entry.statusId, entry.tag, entry.source]),
      [
        ['1001', 'niche', 'alice'],
        ['1002', 'niche', 'alice'],
      ]
    );
    await page.waitForFunction(
      () =>
        /Exported 2 queue entry\(ies\) to queuebird-general-queue\.json\./.test(
          document.getElementById('general-queue-note').textContent
        ),
      undefined,
      { timeout: 10000 }
    );

    // Bob already holds 1001, so pulling with any tag offers only 1002.
    await page.locator('a[href="#accounts"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#accounts').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );
    await page.selectOption('[data-profile-select]', 'bob');
    await page.waitForFunction(
      () =>
        document.querySelector('[data-status="account"] dd').textContent === '@bob' &&
        document.querySelector('[data-library="collected"]').textContent === '1',
      undefined,
      { timeout: 10000 }
    );
    await page.locator('a[href="#library"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#library').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.textContent('[data-gq="total"]'), '2');
    await page.click('[data-gq-pull]');
    await page.waitForFunction(
      () => document.querySelector('#plan').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.inputValue('[data-plan-items]'), '1002');
    assert.match(
      await page.textContent('#general-queue-note'),
      /Pulled 1 id\(s\) into Plan for @bob \(1 already held, 0 other tag\(s\) skipped\)\. Nothing was scheduled\./
    );

    // Pulling copied the id; the shared queue still holds both entries.
    stored = await worker.evaluate(async () => {
      const record = await chrome.storage.local.get('qb:general::shared');
      return record['qb:general::shared'];
    });
    assert.equal(stored.value.items.length, 2);

    // Back to alice: clear the shared queue with a two-step confirm.
    await page.locator('a[href="#accounts"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#accounts').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );
    await page.selectOption('[data-profile-select]', 'alice');
    await page.waitForFunction(
      () =>
        document.querySelector('[data-status="account"] dd').textContent === '@alice' &&
        document.querySelector('[data-library="collected"]').textContent === '3',
      undefined,
      { timeout: 10000 }
    );
    await page.locator('a[href="#library"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#library').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );
    await page.click('[data-gq-clear]');
    assert.equal(await page.textContent('[data-gq-clear]'), 'Confirm clear');
    await page.click('[data-gq-clear]');
    await page.waitForFunction(
      () =>
        document.querySelector('[data-gq="total"]').textContent === '0' &&
        document.querySelector('[data-gq-badge]').textContent === 'empty',
      undefined,
      { timeout: 10000 }
    );
    assert.match(
      await page.textContent('#general-queue-note'),
      /The shared General queue was cleared for every profile\./
    );
    stored = await worker.evaluate(async () => {
      const record = await chrome.storage.local.get('qb:general::shared');
      return record['qb:general::shared'];
    });
    assert.equal(stored.value.items.length, 0);

    // Import and merge restores the exported entries; a second import is all duplicates.
    await page.locator('[data-gq-import]').evaluate((el) => {
      el.closest('details').open = true;
    });
    await page.fill('[data-gq-import]', exportedText);
    await page.click('[data-gq-import-form] button[type="submit"]');
    await page.waitForFunction(
      () =>
        document.querySelector('[data-gq="total"]').textContent === '2' &&
        document.querySelector('[data-gq-badge]').textContent === 'shared',
      undefined,
      { timeout: 10000 }
    );
    assert.match(
      await page.textContent('#general-queue-note'),
      /Imported 2 new entry\(ies\); 0 already present\./
    );
    assert.equal(await page.inputValue('[data-gq-import]'), '');

    await page.fill('[data-gq-import]', exportedText);
    await page.click('[data-gq-import-form] button[type="submit"]');
    await page.waitForFunction(
      () =>
        /Imported 0 new entry\(ies\); 2 already present\./.test(
          document.getElementById('general-queue-note').textContent
        ),
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.textContent('[data-gq="total"]'), '2');
    stored = await worker.evaluate(async () => {
      const record = await chrome.storage.local.get('qb:general::shared');
      return record['qb:general::shared'];
    });
    assert.deepEqual(
      stored.value.items.map((entry) => entry.statusId),
      ['1001', '1002']
    );

    // Clear alice's Library: the Cleanup scan now proves saves from the General
    // Queue alone (tag is irrelevant to proof; membership is what counts).
    await page.click('[data-library-clear]');
    assert.equal(await page.textContent('[data-library-clear]'), 'Confirm clear');
    await page.click('[data-library-clear]');
    await page.waitForFunction(
      () => /Library cleared/.test(document.getElementById('library-note').textContent),
      undefined,
      { timeout: 10000 }
    );

    // A local stand-in for an open Likes tab (no real X traffic).
    const likesHtml = [
      '<!doctype html><html><head><title>Likes</title></head><body><main>',
      '<article data-testid="tweet">',
      '<a href="/alice/status/1001"><time datetime="2026-11-01T00:00:00.000Z">Nov 1</time></a>',
      '<div lang="en" dir="auto">first post</div>',
      '</article>',
      '<article data-testid="tweet">',
      '<a href="/bob/status/1002"><time datetime="2026-11-02T00:00:00.000Z">Nov 2</time></a>',
      '<div lang="en" dir="auto">second post</div>',
      '</article>',
      '<article data-testid="tweet">',
      '<a href="/carol/status/1003"><time datetime="2026-11-03T00:00:00.000Z">Nov 3</time></a>',
      '<div lang="en" dir="auto">third post</div>',
      '</article>',
      '</main></body></html>',
    ].join('');
    await context.route('https://x.com/i/history/likes', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: likesHtml })
    );
    const xpage = await context.newPage();
    await xpage.goto('https://x.com/i/history/likes');
    await xpage.waitForSelector('#queuebird-launcher', { timeout: 10000 });

    await page.locator('a[href="#accounts"]').first().click();
    await page.fill('[data-publish-identity]', 'alice');
    await page.locator('a[href="#cleanup"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#cleanup').classList.contains('is-active'),
      undefined,
      { timeout: 10000 }
    );
    await page.locator('#cleanup details.advanced').evaluate((el) => {
      el.open = true;
    });
    await page.uncheck('[data-cleanup-scan-scroll]');
    await page.click('[data-cleanup-scan]');
    await page.waitForFunction(
      () => document.querySelector('[data-cleanup-badge]').textContent === 'dry run',
      undefined,
      { timeout: 15000 }
    );
    assert.equal(await page.textContent('[data-cleanup="actions"]'), '2');
    assert.equal(await page.textContent('[data-cleanup="blocked"]'), '1');
    const cleanupRows = await page.locator('[data-cleanup-rows] tr').allTextContents();
    assert.equal(cleanupRows.length, 3);
    assert.match(cleanupRows[0], /1001.*verified \(general-queue\)/);
    assert.match(cleanupRows[1], /1002.*verified \(general-queue\)/);
    assert.match(cleanupRows[2], /1003.*unverified \(blocked\)/);
    assert.equal(await page.locator('[data-cleanup-execute]').isDisabled(), true);

    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
