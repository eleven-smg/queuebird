'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const adapter = require('../extension/src/publish-adapter.js');

test('handleFromHref accepts a profile path and rejects reserved routes', () => {
  assert.equal(adapter.handleFromHref('/alice'), 'alice');
  assert.equal(adapter.handleFromHref('/Alice/with_replies'), 'alice');
  assert.equal(adapter.handleFromHref('/a_b_1?x=1'), 'a_b_1');
  for (const href of ['/home', '/i/status/1', '/', '', null, 42, '/two words']) {
    assert.equal(adapter.handleFromHref(href), null, String(href));
  }
});

test('detectedHandleFromDom prefers the profile link and falls back to the switcher', () => {
  const selectors = {
    profileLink: 'a[aria-label="Profile"]',
    accountSwitcher: 'button[aria-label="Account menu"]',
  };
  const linked = {
    querySelector(selector) {
      if (selector === selectors.profileLink) {
        return { getAttribute: () => '/alice' };
      }
      return null;
    },
  };
  assert.equal(adapter.detectedHandleFromDom(linked, selectors), 'alice');

  const switched = {
    querySelector(selector) {
      if (selector === selectors.profileLink) return null;
      if (selector === selectors.accountSwitcher) return { textContent: 'Alice @alice' };
      return null;
    },
  };
  assert.equal(adapter.detectedHandleFromDom(switched, selectors), 'alice');

  const empty = { querySelector: () => null };
  assert.equal(adapter.detectedHandleFromDom(empty, selectors), '');
  assert.equal(adapter.detectedHandleFromDom(null, selectors), '');
});

test('partsInZone formats the picker day and time in the profile zone', () => {
  const at = Date.UTC(2026, 11, 2, 9, 18);
  const parts = adapter.partsInZone(at, 'UTC');
  assert.deepEqual(parts, {
    year: 2026,
    month: 12,
    day: 2,
    hour: 9,
    minute: 18,
    second: 0,
  });
  assert.equal(adapter.dayLabel(parts), 'Wednesday, December 2, 2026');
  assert.equal(adapter.timeValue(parts), '09:18');
  assert.equal(adapter.clockLabel(parts), '9:18 AM');
  assert.equal(adapter.partsInZone(at, 'Not/AZone'), null);
  assert.equal(adapter.partsInZone(-1, 'UTC'), null);
});

test('dayLabelMatches ignores case and extra whitespace', () => {
  const parts = { year: 2026, month: 12, day: 2 };
  assert.equal(
    adapter.dayLabelMatches('  wednesday,   december 2, 2026 ', parts),
    true
  );
  assert.equal(adapter.dayLabelMatches('Thursday, December 3, 2026', parts), false);
});

test('parseChipLabel reads the live chip in 12-hour form', () => {
  assert.deepEqual(adapter.parseChipLabel('Will send on Wed, Dec 2, 2026 at 9:18 AM'), {
    year: 2026,
    month: 12,
    day: 2,
    hour: 9,
    minute: 18,
    second: 0,
  });
  assert.equal(
    adapter.parseChipLabel('Will send on Wed, Dec 2, 2026 at 9:18 PM').hour,
    21
  );
  assert.equal(
    adapter.parseChipLabel('Will send on Wed, Dec 2, 2026 at 12:05 AM').hour,
    0
  );
  for (const label of ['', 'Will send on soon', 'December 2', null, 42]) {
    assert.equal(adapter.parseChipLabel(label), null, String(label));
  }
});

test('parseMonthLabel reads the picker trigger', () => {
  assert.deepEqual(adapter.parseMonthLabel('December 2026'), { year: 2026, month: 12 });
  assert.deepEqual(adapter.parseMonthLabel('Sept 2027'), { year: 2027, month: 9 });
  assert.equal(adapter.parseMonthLabel('Next month'), null);
});

test('instantPair encodes equal wall-clock readings equally', () => {
  const parts = { year: 2026, month: 12, day: 2, hour: 9, minute: 18, second: 0 };
  const same = adapter.instantPair(parts, { ...parts });
  assert.equal(same.selected, same.intended);

  const later = adapter.instantPair(parts, { ...parts, hour: 10 });
  assert.notEqual(later.selected, later.intended);
  assert.equal(adapter.instantPair(null, parts), null);
});

test('nearestQuarter rounds to the 15-minute steps the picker offers', () => {
  const base = { year: 2026, month: 12, day: 2, second: 0 };
  assert.deepEqual(adapter.nearestQuarter({ ...base, hour: 9, minute: 18 }), {
    ...base,
    hour: 9,
    minute: 15,
  });
  assert.deepEqual(adapter.nearestQuarter({ ...base, hour: 9, minute: 8 }), {
    ...base,
    hour: 9,
    minute: 15,
  });
  assert.deepEqual(adapter.nearestQuarter({ ...base, hour: 9, minute: 7 }), {
    ...base,
    hour: 9,
    minute: 0,
  });
  assert.deepEqual(adapter.nearestQuarter({ ...base, hour: 9, minute: 38 }), {
    ...base,
    hour: 9,
    minute: 45,
  });
  assert.deepEqual(adapter.nearestQuarter({ ...base, hour: 9, minute: 22 }), {
    ...base,
    hour: 9,
    minute: 15,
  });
  assert.equal(adapter.nearestQuarter(null), null);
  assert.equal(adapter.nearestQuarter({ year: 2026 }), null);
});

test('nearestQuarter rolls the date when rounding past midnight', () => {
  assert.deepEqual(
    adapter.nearestQuarter({
      year: 2026,
      month: 12,
      day: 31,
      hour: 23,
      minute: 55,
      second: 0,
    }),
    { year: 2027, month: 1, day: 1, hour: 0, minute: 0, second: 0 }
  );
  assert.deepEqual(
    adapter.nearestQuarter({
      year: 2026,
      month: 3,
      day: 1,
      hour: 0,
      minute: 0,
      second: 0,
    }),
    { year: 2026, month: 3, day: 1, hour: 0, minute: 0, second: 0 }
  );
});

test('wallClockDeltaMs reports the shift the rounding caused', () => {
  const requested = { year: 2026, month: 12, day: 2, hour: 9, minute: 18, second: 0 };
  const applied = adapter.nearestQuarter(requested);
  assert.equal(adapter.wallClockDeltaMs(requested, applied), -3 * 60 * 1000);
  assert.equal(
    adapter.wallClockDeltaMs(
      { year: 2026, month: 12, day: 2, hour: 9, minute: 58, second: 0 },
      { year: 2026, month: 12, day: 2, hour: 10, minute: 0, second: 0 }
    ),
    2 * 60 * 1000
  );
  assert.equal(adapter.wallClockDeltaMs(null, applied), null);
});
