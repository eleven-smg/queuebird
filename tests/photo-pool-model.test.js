'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const model = require('../extension/dashboard/photo-pool-model.js');
const core = require('../core/photo-pool.js');

const NOW = Date.UTC(2026, 11, 20, 10, 0, 0);

function item(id, media, overrides) {
  return {
    statusId: String(id),
    author: 'alice',
    url: `https://x.com/alice/status/${id}`,
    text: `post ${id}`,
    media,
    availability: 'available',
    used: false,
    thumb: null,
    ...overrides,
  };
}

function library(items) {
  return { state: 'ok', handle: 'alice', items };
}

test('storeKey normalises the handle and reads state strictly', () => {
  assert.equal(model.storeKey('@Alice'), 'photos:alice');
  assert.equal(model.storeKey('bad handle'), null);
  assert.equal(model.storeKey(null), null);

  const empty = model.readState(null, 'alice');
  assert.equal(empty.ok, true);
  assert.equal(empty.reason, 'empty');
  assert.equal(empty.state.mixPics, false);
  assert.equal(empty.state.photos.length, 0);

  const merged = core.mergePhotos({
    record: null,
    photos: [item(2001, 'photo')],
    handle: 'alice',
    now: NOW,
  }).value;
  const loaded = model.readState(merged, 'alice');
  assert.equal(loaded.ok, true);
  assert.equal(loaded.reason, 'ok');
  assert.equal(loaded.state.photos.length, 1);

  const wrong = model.readState(merged, 'bob');
  assert.equal(wrong.ok, false);
  assert.equal(wrong.reason, model.CORRUPT);
  const corrupt = model.readState({ version: 1, handle: 'alice', photos: 'nope' }, 'alice');
  assert.equal(corrupt.ok, false);
  assert.equal(corrupt.reason, model.CORRUPT);
  assert.equal(model.readState(null, 'bad handle').reason, model.INVALID_HANDLE);
});

test('readRatio accepts whole numbers 1 to 10 only', () => {
  assert.deepEqual(model.readRatio('3'), { ok: true, value: 3, reason: 'ok' });
  assert.deepEqual(model.readRatio(' 10 '), { ok: true, value: 10, reason: 'ok' });
  for (const bad of ['0', '11', '1.5', 'two', '', null, undefined, '-1']) {
    assert.equal(model.readRatio(bad).reason, model.INVALID_RATIO, String(bad));
  }
});

test('mergeFromLibrary copies only photo rows and dedupes them', () => {
  const source = library([
    item(1001, 'video'),
    item(1002, 'photo'),
    item(1003, null),
    item(1004, 'photo'),
  ]);
  const first = model.mergeFromLibrary({
    record: null,
    library: source,
    handle: 'alice',
    now: NOW,
  });
  assert.equal(first.ok, true);
  assert.equal(first.added, 2);
  assert.deepEqual(
    first.value.photos.map((photo) => photo.statusId),
    ['1002', '1004']
  );

  const second = model.mergeFromLibrary({
    record: first.value,
    library: library([item(1004, 'photo'), item(1005, 'photo')]),
    handle: 'alice',
    now: NOW + 1000,
  });
  assert.equal(second.ok, true);
  assert.equal(second.added, 1);
  assert.equal(second.duplicates, 1);
  assert.equal(second.value.photos.length, 3);
});

test('mergeFromLibrary refuses a corrupt stored pool and bad input', () => {
  const corrupt = model.mergeFromLibrary({
    record: { version: 1, handle: 'alice', photos: 'nope' },
    library: library([item(1002, 'photo')]),
    handle: 'alice',
    now: NOW,
  });
  assert.equal(corrupt.ok, false);
  assert.equal(corrupt.reason, core.CORRUPT_POOL);
  assert.equal(model.mergeFromLibrary(null).reason, model.INVALID_INPUT);
});

test('mergeFromLibrary carries the library thumbnail into the parked pool', () => {
  const source = library([
    item(1002, 'photo', { thumb: 'https://pbs.twimg.com/media/abc?format=jpg' }),
    item(1004, 'photo', { thumb: 'http://insecure.example/x.jpg' }),
  ]);
  const merged = model.mergeFromLibrary({
    record: null,
    library: source,
    handle: 'alice',
    now: NOW,
  });
  assert.equal(merged.ok, true);
  assert.equal(merged.value.photos[0].thumb, 'https://pbs.twimg.com/media/abc?format=jpg');
  assert.equal(merged.value.photos[1].thumb, null);
});

test('Mix Pics OFF composes links only and leaves parked photos out', () => {
  const lib = library([
    item(1001, 'video'),
    item(1002, 'photo'),
    item(1003, null),
    item(1004, 'video', { used: true }),
    item(1005, null, { availability: 'unavailable' }),
  ]);
  const pool = core.mergePhotos({
    record: null,
    photos: [item(2001, 'photo'), item(2002, 'photo')],
    handle: 'alice',
    now: NOW,
  }).value;

  const composed = model.composePlan({ library: lib, pool });
  assert.equal(composed.ok, true);
  assert.deepEqual(composed.ids, ['1001', '1003']);
  assert.equal(composed.links, 2);
  assert.equal(composed.mixed, 0);
  assert.equal(composed.parked, 2);
});

test('Mix Pics ON folds photos into the plan and skips used or unavailable photos', () => {
  const lib = library([
    item(1001, 'video'),
    item(1002, 'video'),
    item(1003, 'video'),
  ]);
  const pool = core.mergePhotos({
    record: null,
    photos: [
      item(2001, 'photo'),
      item(2002, 'photo', { used: true }),
      item(2003, 'photo', { availability: 'unavailable' }),
      item(2004, 'photo'),
    ],
    handle: 'alice',
    now: NOW,
  }).value;
  const toggled = core.setMix(pool, true).value;

  const composed = model.composePlan({ library: lib, pool: toggled });
  assert.equal(composed.ok, true);
  assert.deepEqual(composed.ids, ['1001', '2001', '1002', '2004', '1003']);
  assert.equal(composed.mixed, 2);
  assert.equal(composed.parked, 0);
  assert.equal(composed.cursor, 1);
});

test('the ratio argument spaces photos and a null corrupt pool means links only', () => {
  const lib = library([
    item(1001, 'video'),
    item(1002, 'video'),
    item(1003, 'video'),
  ]);
  const pool = core.setMix(
    core.mergePhotos({
      record: null,
      photos: [item(2001, 'photo'), item(2002, 'photo')],
      handle: 'alice',
      now: NOW,
    }).value,
    true
  ).value;

  const spaced = model.composePlan({ library: lib, pool, ratio: 2 });
  assert.equal(spaced.ok, true);
  assert.deepEqual(spaced.ids, ['1001', '1002', '2001', '1003', '2002']);

  const noPool = model.composePlan({
    library: lib,
    pool: null,
    mixPics: true,
    ratio: 1,
    cursor: 0,
  });
  assert.equal(noPool.ok, true);
  assert.deepEqual(noPool.ids, ['1001', '1002', '1003']);
  assert.equal(noPool.mixed, 0);
});

test('composePlan refuses malformed input and invalid ratio instead of guessing', () => {
  assert.equal(model.composePlan(null).ok, false);
  const badRatio = model.composePlan({
    library: library([item(1001, 'video')]),
    pool: null,
    mixPics: true,
    ratio: 0,
  });
  assert.equal(badRatio.ok, false);
  assert.equal(badRatio.reason, core.INVALID_RATIO);
});

test('rotation cursor advances through the pool between compositions', () => {
  const lib = library([item(1001, 'video'), item(1002, 'video')]);
  let pool = core.setMix(
    core.mergePhotos({
      record: null,
      photos: [item(2001, 'photo'), item(2002, 'photo')],
      handle: 'alice',
      now: NOW,
    }).value,
    true
  ).value;

  const first = model.composePlan({ library: lib, pool });
  assert.deepEqual(first.photoIds, ['2001', '2002']);
  pool = { ...pool, cursor: first.cursor };

  const second = model.composePlan({ library: lib, pool });
  assert.deepEqual(second.photoIds, ['2002', '2001']);
});
