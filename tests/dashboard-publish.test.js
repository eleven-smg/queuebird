'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const composer = require('../core/composer.js');
const model = require('../extension/dashboard/publish-model.js');

const AT = '2026-11-29T18:30';
const BASE = {
  text: '  A queued post  ',
  link: 'https://x.com/example/status/1001',
  at: AT,
  handle: '@Alice',
  timezone: 'Africa/Lagos',
};

test('an empty draft is empty, not invalid', () => {
  for (const input of [undefined, null, {}, { text: '   ' }, { link: '  ' }]) {
    const state = model.buildPublishState(input);
    assert.equal(state.ok, false);
    assert.equal(state.state, 'empty');
    assert.equal(state.preview, null);
  }
});

test('a missing or malformed time is invalid-at', () => {
  for (const at of [undefined, null, '', 'not a date', 42]) {
    const state = model.buildPublishState({ ...BASE, at });
    assert.equal(state.ok, false, JSON.stringify(at));
    assert.equal(state.state, 'invalid');
    assert.equal(state.reason, 'invalid-at');
  }
});

test('the core rejection reasons are passed through', () => {
  const noLink = model.buildPublishState({ ...BASE, link: '' });
  assert.equal(noLink.reason, 'invalid-link');

  const badLink = model.buildPublishState({ ...BASE, link: 'not-a-url' });
  assert.equal(badLink.reason, 'invalid-link');

  const noHandle = model.buildPublishState({ ...BASE, handle: '' });
  assert.equal(noHandle.reason, 'invalid-handle');

  const noTimezone = model.buildPublishState({ ...BASE, timezone: '' });
  assert.equal(noTimezone.reason, 'invalid-timezone');
});

test('a valid draft builds the same preview the core would submit', () => {
  const state = model.buildPublishState(BASE);
  const direct = composer.buildPublishPreview({
    text: BASE.text,
    link: BASE.link,
    at: Date.parse('2026-11-29T17:30:00Z'),
    handle: BASE.handle,
    timezone: BASE.timezone,
    dryRun: true,
  });

  assert.equal(state.ok, true, state.reason);
  assert.equal(state.state, 'ok');
  assert.deepEqual(state.preview, direct.preview);
  assert.equal(state.preview.action, 'preview');
  assert.equal(state.preview.dryRun, true);
  assert.equal(state.preview.text, '  A queued post  ');
  assert.equal(state.preview.handle, 'alice');
  assert.equal(state.preview.timezone, 'Africa/Lagos');
  assert.equal(state.preview.at, Date.parse('2026-11-29T17:30:00Z'));
  assert.equal(state.atIso, '2026-11-29T17:30:00.000Z');
});

test('parseWhenInZone resolves the wall time in the profile zone', () => {
  const utc = model.parseWhenInZone('2026-11-29T18:30', 'UTC');
  assert.equal(utc.ok, true, utc.reason);
  assert.equal(utc.at, Date.parse('2026-11-29T18:30:00Z'));

  const lagos = model.parseWhenInZone('2026-11-29T18:30', 'Africa/Lagos');
  assert.equal(lagos.ok, true, lagos.reason);
  assert.equal(lagos.at, Date.parse('2026-11-29T17:30:00Z'));

  const summer = model.parseWhenInZone('2026-07-01T12:00', 'America/New_York');
  assert.equal(summer.at, Date.parse('2026-07-01T16:00:00Z'));

  const winter = model.parseWhenInZone('2026-12-01T12:00', 'America/New_York');
  assert.equal(winter.at, Date.parse('2026-12-01T17:00:00Z'));
});

test('parseWhenInZone refuses a DST gap, a rolled date and a bad zone', () => {
  const gap = model.parseWhenInZone('2026-03-08T02:30', 'America/New_York');
  assert.equal(gap.ok, false);
  assert.equal(gap.reason, 'invalid-at');

  const rolled = model.parseWhenInZone('2026-02-31T10:00', 'UTC');
  assert.equal(rolled.ok, false);
  assert.equal(rolled.reason, 'invalid-at');

  const zone = model.parseWhenInZone('2026-11-29T18:30', 'Not/AZone');
  assert.equal(zone.ok, false);
  assert.equal(zone.reason, 'invalid-timezone');

  const blank = model.parseWhenInZone('2026-11-29T18:30', '');
  assert.equal(blank.ok, false);
  assert.equal(blank.reason, 'invalid-timezone');
});

test('buildPublishState never mutates its input', () => {
  const input = { ...BASE };
  const copy = { ...input };
  model.buildPublishState(input);
  assert.deepEqual(input, copy);
});

test('formatWhen labels the instant in the profile timezone', () => {
  const preview = { at: Date.parse('2026-11-29T18:30:00Z'), timezone: 'UTC' };
  const label = model.formatWhen(preview);
  assert.match(label, /2026/);
  assert.match(label, /18:30/);
  assert.equal(model.formatWhen(null), null);
});

test('parseWhen accepts datetime-local and rejects blank input', () => {
  assert.equal(model.parseWhen(AT), Date.parse(AT));
  assert.equal(model.parseWhen(''), null);
  assert.equal(model.parseWhen('  '), null);
  assert.equal(model.parseWhen('nope'), null);
});
