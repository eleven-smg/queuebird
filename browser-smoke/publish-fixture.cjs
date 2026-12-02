'use strict';

// Optional: run explicitly with node --test browser-smoke/publish-fixture.cjs.
//
// This test loads the unpacked extension, serves a minimal X page that follows
// the 2026-12-01 composer/picker contract, and drives the whole
// dashboard -> worker -> content-script path. It is a fixture test, not proof
// against live X: the live run is tracked separately in #191.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let chromium = null;
try {
  ({ chromium } = require('playwright'));
} catch (_) {
  // The suite is optional; the default `npm test` never loads this file.
}
const skip = chromium === null ? 'Playwright is not installed; see docs/TESTING.md' : false;

const root = path.resolve(__dirname, '..');
const extension = path.join(root, 'extension');
const AT = Date.UTC(2026, 11, 2, 9, 18);

const FIXTURE = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Queuebird X fixture</title></head>
<body>
<a aria-label="Profile" href="/alice" id="profile-link">Profile</a>
<main>
  <form id="composer">
    <textarea id="editor" aria-label="What's happening?"></textarea>
    <button type="button" id="schedule-option" aria-label="Schedule post">Schedule</button>
    <button type="button" id="submit" disabled>Post</button>
  </form>
</main>
<div id="picker" role="dialog" hidden>
  <button type="button" data-slot="xds-menu-trigger">December 2026</button>
  <button type="button" aria-label="Previous month">Previous</button>
  <button type="button" aria-label="Next month">Next</button>
  <div role="grid">
    <button type="button" data-date="2026-12-01" aria-label="Tuesday, December 1, 2026">1</button>
    <button type="button" data-date="2026-12-02" aria-label="Wednesday, December 2, 2026">2</button>
    <button type="button" data-date="2026-12-03" aria-label="Thursday, December 3, 2026">3</button>
  </div>
  <input type="time" value="00:00">
  <div role="listbox" aria-label="Time" id="time-list" hidden></div>
  <button type="button" data-slot="xds-button" class="bg-btn-primary" id="picker-confirm">Schedule</button>
</div>
<button type="button" id="chip" hidden></button>
<script>
  (function () {
    var editor = document.getElementById('editor');
    var submit = document.getElementById('submit');
    var picker = document.getElementById('picker');
    var chip = document.getElementById('chip');
    var timeInput = picker.querySelector('input[type="time"]');
    var timeList = document.getElementById('time-list');
    var selectedDate = null;

    // The live picker keeps its own time state: writing input.value does not
    // move it, only choosing a listbox option does. This fixture copies that
    // behaviour so a synthetic set is not mistaken for a selected time.
    var state = { time: timeInput.value };

    function pad(value) {
      return (value < 10 ? '0' : '') + value;
    }

    for (var minutes = 0; minutes < 24 * 60; minutes += 15) {
      var option = document.createElement('div');
      var hour = Math.floor(minutes / 60);
      var minute = minutes % 60;
      option.setAttribute('role', 'option');
      option.setAttribute('data-time', pad(hour) + ':' + pad(minute));
      option.textContent =
        (hour % 12 === 0 ? 12 : hour % 12) + ':' + pad(minute) + ' ' +
        (hour < 12 ? 'AM' : 'PM');
      option.addEventListener('click', function () {
        state.time = this.getAttribute('data-time');
        timeInput.value = state.time;
        timeList.hidden = true;
      });
      timeList.appendChild(option);
    }

    timeInput.addEventListener('click', function () {
      timeList.hidden = false;
    });

    var scheduled = [];

    function updateSubmit() {
      submit.disabled = editor.value.trim().length === 0;
      submit.textContent = chip.hidden ? 'Post' : 'Schedule';
    }

    editor.addEventListener('input', updateSubmit);

    document.getElementById('schedule-option').addEventListener('click', function () {
      state.time = timeInput.value;
      picker.hidden = false;
      timeList.hidden = true;
    });

    Array.prototype.forEach.call(
      picker.querySelectorAll('[role="grid"] button'),
      function (button) {
        button.addEventListener('click', function () {
          selectedDate = button.getAttribute('data-date');
        });
      }
    );

    document.getElementById('picker-confirm').addEventListener('click', function () {
      if (!selectedDate) return;
      var date = new Date(selectedDate + 'T00:00:00Z');
      var parts = state.time.split(':');
      var hour = Number(parts[0]);
      var minute = Number(parts[1]);
      var ampm = hour < 12 ? 'AM' : 'PM';
      var h12 = hour % 12 || 12;
      var weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      var label = 'Will send on ' + weekdays[date.getUTCDay()] + ', ' +
        months[date.getUTCMonth()] + ' ' + date.getUTCDate() + ', ' +
        date.getUTCFullYear() + ' at ' + h12 + ':' +
        (minute < 10 ? '0' : '') + minute + ' ' + ampm;
      chip.textContent = label;
      chip.hidden = false;
      picker.hidden = true;
      if (window.__qbLateSubmit) {
        // X paints the chip a beat before the submit button re-renders, so the
        // button is briefly missing or still disabled. Model that gap.
        submit.disabled = true;
        submit.textContent = 'Post';
        setTimeout(updateSubmit, 300);
      } else {
        updateSubmit();
      }
    });

    submit.addEventListener('click', function () {
      if (submit.disabled) return;
      scheduled.push({ text: editor.value, chip: chip.textContent });
      window.__scheduled = scheduled;
      editor.value = '';
      chip.hidden = true;
      chip.textContent = '';
      selectedDate = null;
      updateSubmit();
    });

    window.__scheduled = scheduled;
  })();
</script>
</body>
</html>`;

const BOOK = {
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

const BASE = {
  type: 'queuebird:publish',
  text: 'A queued post',
  link: 'https://x.com/example/status/1001',
  at: AT,
  handle: 'alice',
  timezone: 'UTC',
  dryRun: false,
  confirm: 'publish @alice',
};

function watchErrors(page) {
  const errors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(String(error)));
  return errors;
}

function sendPublish(page, payload) {
  return page.evaluate(
    (message) =>
      new Promise((resolve) => {
        chrome.runtime.sendMessage(message, (response) => {
          void chrome.runtime.lastError;
          resolve(response);
        });
      }),
    payload
  );
}

async function openFixture(context) {
  const page = await context.newPage();
  await page.goto('https://x.com/queuebird-fixture');
  await page.waitForFunction(
    () => document.getElementById('queuebird-launcher') !== null,
    undefined,
    { timeout: 15000 }
  );
  return page;
}

async function setEditor(page, value) {
  await page.evaluate((text) => {
    const editor = document.getElementById('editor');
    editor.value = text;
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}

test('the guarded live publish path runs dashboard -> worker -> content script', { skip }, async (t) => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-live-publish-'));
  let context = null;
  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      headless: true,
      timezoneId: 'UTC',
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

    await worker.evaluate(async (value) => {
      await chrome.storage.local.set({ 'qb:profiles': { value, revision: 1 } });
    }, BOOK);

    await context.route('https://x.com/**', async (route) => {
      if (route.request().url() === 'https://x.com/queuebird-fixture') {
        await route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: FIXTURE,
        });
        return;
      }
      await route.fulfill({ status: 204, body: '' });
    });

    const xpage = await openFixture(context);

    const page = await context.newPage();
    const errors = watchErrors(page);
    await page.goto(`chrome-extension://${id}/dashboard/index.html`);
    await page.waitForFunction(
      () => document.querySelector('[data-status="account"] dd').textContent === '@alice',
      undefined,
      { timeout: 10000 }
    );

    await page.fill('[data-publish-identity]', 'alice');
    await page.locator('a[href="#publish"]').first().click();
    await page.fill('[data-publish-text]', 'A queued post');
    await page.fill('[data-publish-link]', 'https://x.com/example/status/1001');
    await page.fill('[data-publish-at]', '2026-12-02T09:18');
    await page.locator('[data-publish-preview]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-publish-badge]').textContent === 'preview',
      undefined,
      { timeout: 10000 }
    );

    assert.equal(await page.locator('[data-publish-live]').isDisabled(), true);
    await page.check('[data-publish-live-confirm]');
    await page.waitForFunction(
      () => document.querySelector('[data-publish-live]').disabled === false,
      undefined,
      { timeout: 10000 }
    );
    await page.locator('[data-publish-live]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-publish-badge]').textContent === 'live sent',
      undefined,
      { timeout: 15000 }
    );

    const first = await xpage.evaluate(() => ({
      text: document.getElementById('editor').value,
      chip: document.getElementById('chip').textContent,
      scheduled: window.__scheduled || [],
    }));
    assert.equal(first.scheduled.length, 1);
    assert.equal(first.scheduled[0].text, 'A queued post');
    assert.equal(first.text, '');
    assert.equal(first.chip, '');
    // The picker only offers 15-minute steps: 09:18 is scheduled at 09:15.
    assert.match(first.scheduled[0].chip, /^Will send on Wed, Dec 2, 2026 at 9:15 AM$/);

    // After a possible submit, a second live request is locked even with a
    // fresh confirmation string.
    const locked = await sendPublish(page, BASE);
    assert.deepEqual(locked, { ok: false, reason: 'locked', detectedHandle: 'alice' });
    assert.equal(await xpage.evaluate(() => (window.__scheduled || []).length), 1);

    // A foreign draft is the user's work: abort without inserting or opening
    // the picker.
    await xpage.reload();
    await xpage.waitForFunction(
      () => document.getElementById('queuebird-launcher') !== null,
      undefined,
      { timeout: 15000 }
    );
    await setEditor(xpage, 'Someone else wrote this');
    const foreign = await sendPublish(page, BASE);
    assert.equal(foreign.ok, false);
    assert.equal(foreign.reason, 'draft-present');
    assert.equal(
      await xpage.evaluate(() => document.getElementById('editor').value),
      'Someone else wrote this'
    );
    assert.equal(await xpage.evaluate(() => (window.__scheduled || []).length), 0);

    // Identity is checked in the content script, not only in the dashboard.
    await setEditor(xpage, '');
    await xpage.evaluate(() => {
      document.getElementById('profile-link').setAttribute('href', '/bob');
    });
    const mismatch = await sendPublish(page, BASE);
    assert.equal(mismatch.ok, false);
    assert.equal(mismatch.reason, 'identity-mismatch');
    assert.equal(mismatch.detectedHandle, 'bob');
    assert.equal(
      await xpage.evaluate(() => document.getElementById('editor').value),
      ''
    );
    assert.equal(await xpage.evaluate(() => (window.__scheduled || []).length), 0);

    // A live request without the confirmation never reaches the page.
    await xpage.evaluate(() => {
      document.getElementById('profile-link').setAttribute('href', '/alice');
    });
    const unconfirmed = await sendPublish(page, { ...BASE, confirm: '' });
    assert.equal(unconfirmed.ok, false);
    assert.equal(unconfirmed.reason, 'invalid-confirm');
    assert.equal(
      await xpage.evaluate(() => document.getElementById('editor').value),
      ''
    );

    // A provable pre-submit failure keeps the guard retryable with a new
    // confirmation. The text is already present on the retry, so it is not
    // inserted a second time.
    const missingDay = await sendPublish(page, {
      ...BASE,
      at: Date.UTC(2026, 11, 5, 9, 18),
    });
    assert.equal(missingDay.ok, false);
    assert.equal(missingDay.reason, 'day-not-found');
    assert.equal(
      await xpage.evaluate(() => document.getElementById('editor').value),
      'A queued post'
    );
    assert.equal(await xpage.evaluate(() => (window.__scheduled || []).length), 0);

    const retry = await sendPublish(page, BASE);
    assert.equal(retry.ok, true);
    assert.equal(retry.mode, 'live');
    assert.equal(retry.inserted, false);
    // 09:18 was scheduled at the nearest 15-minute slot and reported as such.
    assert.equal(retry.roundedByMs, -3 * 60 * 1000);
    assert.equal(retry.appliedAt, AT - 3 * 60 * 1000);
    assert.match(retry.chip, /at 9:15 AM$/);
    assert.equal(await xpage.evaluate(() => (window.__scheduled || []).length), 1);
    assert.equal(
      await xpage.evaluate(() => document.getElementById('editor').value),
      ''
    );

    const lockedAfterRetry = await sendPublish(page, BASE);
    assert.equal(lockedAfterRetry.ok, false);
    assert.equal(lockedAfterRetry.reason, 'locked');

    // X re-renders the chip before the submit button. A live run on 2026-12-02
    // returned submit-not-found with the chip already set, so the adapter must
    // wait for an enabled submit instead of reading the composer once.
    await xpage.reload();
    await xpage.waitForFunction(
      () => document.getElementById('queuebird-launcher') !== null,
      undefined,
      { timeout: 15000 }
    );
    await xpage.evaluate(() => {
      window.__qbLateSubmit = true;
    });
    const late = await sendPublish(page, BASE);
    assert.equal(late.ok, true);
    assert.equal(late.mode, 'live');
    assert.equal(late.submitted, true);
    assert.equal(late.roundedByMs, -3 * 60 * 1000);
    assert.match(late.chip, /at 9:15 AM$/);
    assert.equal(await xpage.evaluate(() => (window.__scheduled || []).length), 1);

    // Dry run never touches the composer, even with a complete payload.
    await xpage.reload();
    await xpage.waitForFunction(
      () => document.getElementById('queuebird-launcher') !== null,
      undefined,
      { timeout: 15000 }
    );
    const preview = await sendPublish(page, { ...BASE, dryRun: true, confirm: '' });
    assert.equal(preview.ok, true);
    assert.equal(preview.mode, 'preview');
    assert.equal(preview.submitted, false);
    assert.equal(
      await xpage.evaluate(() => document.getElementById('editor').value),
      ''
    );
    assert.equal(await xpage.evaluate(() => (window.__scheduled || []).length), 0);

    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
