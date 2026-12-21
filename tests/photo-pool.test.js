'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const pool = require('../core/photo-pool.js');

const NOW = Date.UTC(2026, 11, 20, 9, 0, 0);

function photo(id, overrides) {
  return {
    statusId: String(id),
    author: 'bob',
    url: `https://x.com/bob/status/${id}`,
    text: `photo ${id}`,
    media: 'photo',
    availability: 'available',
    used: false,
    thumb: null,
    ...overrides,
  };
}

function link(id) {
  return {
    statusId: String(id),
    author: 'alice',
    url: `https://x.com/alice/status/${id}`,
    text: `video ${id}`,
    media: 'video',
    availability: 'available',
    used: false,
  };
}

function merged(count, overrides) {
  return pool.mergePhotos({
    record: null,
    photos: Array.from({ length: count }, (_, index) => photo(2000 + index)),
    handle: 'alice',
    now: NOW,
    ...overrides,
  });
}

test('parsePool keeps a valid thumbnail URL and drops a malformed one', () => {
  const good = merged(1).value;
  const withThumb = photo(2001, { thumb: 'https://pbs.twimg.com/media/abc?format=jpg' });
  const kept = pool.parsePool({ ...good, photos: [withThumb] });
  assert.equal(kept.photos[0].thumb, 'https://pbs.twimg.com/media/abc?format=jpg');

  for (const bad of ['javascript:alert(1)', 'http://pbs.twimg.com/x', 'x'.repeat(501), 42]) {
    const dropped = pool.parsePool({ ...good, photos: [photo(2001, { thumb: bad })] });
    assert.equal(dropped.photos[0].thumb, null, String(bad));
  }
});

test('emptyPool builds a parked pool with Mix Pics off by default', () => {
  assert.deepEqual(pool.emptyPool('@Alice'), {
    version: 1,
    handle: 'alice',
    capturedAt: null,
    mixPics: false,
    mixRatio: 1,
    cursor: 0,
    photos: [],
  });
  assert.equal(pool.emptyPool('bad handle'), null);
  assert.equal(pool.emptyPool(null), null);
});

test('mergePhotos adds photos, dedupes and counts invalid items', () => {
  const result = pool.mergePhotos({
    record: null,
    photos: [
      photo(2001),
      photo(2001),
      photo(2002, { text: 'second' }),
      { ...photo(2003), media: 'video' },
      null,
    ],
    handle: '@Alice',
    now: NOW,
  });

  assert.equal(result.ok, true);
  assert.equal(result.added, 2);
  assert.equal(result.duplicates, 1);
  assert.equal(result.invalid, 2);
  assert.equal(result.truncated, false);
  assert.equal(result.value.handle, 'alice');
  assert.equal(result.value.capturedAt, NOW);
  assert.equal(result.value.mixPics, false);
  assert.equal(result.value.mixRatio, 1);
  assert.deepEqual(
    result.value.photos.map((item) => item.statusId),
    ['2001', '2002']
  );

  const second = pool.mergePhotos({
    record: result.value,
    photos: [photo(2002), photo(2009)],
    handle: 'alice',
    now: NOW + 1000,
  });
  assert.equal(second.ok, true);
  assert.equal(second.added, 1);
  assert.equal(second.duplicates, 1);
  assert.deepEqual(
    second.value.photos.map((item) => item.statusId),
    ['2001', '2002', '2009']
  );
  assert.equal(second.value.capturedAt, NOW + 1000);
});

test('mergePhotos refuses a corrupt pool or another handle and never overwrites', () => {
  const first = merged(1);
  const corrupt = pool.mergePhotos({
    record: { ...first.value, photos: 'nope' },
    photos: [photo(2002)],
    handle: 'alice',
    now: NOW,
  });
  assert.equal(corrupt.ok, false);
  assert.equal(corrupt.reason, pool.CORRUPT_POOL);
  assert.equal(corrupt.value, null);

  const wrong = pool.mergePhotos({
    record: first.value,
    photos: [photo(2002)],
    handle: 'carol',
    now: NOW,
  });
  assert.equal(wrong.ok, false);
  assert.equal(wrong.reason, pool.INVALID_HANDLE);

  assert.equal(pool.mergePhotos(null).reason, pool.INVALID_INPUT);
  assert.equal(
    pool.mergePhotos({ record: null, photos: 'nope', handle: 'alice', now: NOW }).reason,
    pool.INVALID_PHOTOS
  );
  assert.equal(
    pool.mergePhotos({ record: null, photos: [], handle: 'alice', now: 0 }).reason,
    pool.INVALID_NOW
  );
});

test('the parked pool stops at 500 photos and reports truncation', () => {
  const full = merged(500);
  assert.equal(full.ok, true);
  assert.equal(full.value.photos.length, 500);
  const over = pool.mergePhotos({
    record: full.value,
    photos: [photo(9001)],
    handle: 'alice',
    now: NOW + 1,
  });
  assert.equal(over.ok, true);
  assert.equal(over.added, 0);
  assert.equal(over.truncated, true);
  assert.equal(over.reason, pool.POOL_FULL);
  assert.equal(over.value.photos.length, 500);
});

test('a 501-photo incoming list is capped at 500 without dropping silently', () => {
  const many = Array.from({ length: 501 }, (_, index) => photo(3000 + index));
  const result = pool.mergePhotos({ record: null, photos: many, handle: 'alice', now: NOW });
  assert.equal(result.ok, true);
  assert.equal(result.value.photos.length, 500);
  assert.equal(result.truncated, true);
});

test('parsePool is strict about shape, ranges and duplicate ids', () => {
  const good = merged(2).value;
  assert.ok(pool.parsePool(good));

  assert.equal(pool.parsePool({ ...good, version: 2 }), null);
  assert.equal(pool.parsePool({ ...good, handle: 'Bad Handle' }), null);
  assert.equal(pool.parsePool({ ...good, mixRatio: 0 }), null);
  assert.equal(pool.parsePool({ ...good, mixRatio: 11 }), null);
  assert.equal(pool.parsePool({ ...good, mixPics: 'yes' }), null);
  assert.equal(pool.parsePool({ ...good, cursor: -1 }), null);
  assert.equal(
    pool.parsePool({ ...good, photos: [photo(2001), photo(2001)] }),
    null
  );
  assert.equal(pool.parsePool({ ...good, photos: [photo(2001, { media: 'video' })] }), null);

  const hostile = {};
  Object.defineProperty(hostile, 'version', {
    get() {
      throw new Error('boom');
    },
  });
  assert.equal(pool.parsePool(hostile), null);
});

test('setMix and setRatio keep the rest of the pool and validate input', () => {
  const base = merged(2).value;
  const on = pool.setMix(base, true);
  assert.equal(on.ok, true);
  assert.equal(on.value.mixPics, true);
  assert.equal(on.value.photos.length, 2);
  assert.equal(base.mixPics, false);

  assert.equal(pool.setMix(base, 'yes').reason, pool.INVALID_MIX);
  assert.equal(pool.setMix(null, true).reason, pool.CORRUPT_POOL);

  const ratio = pool.setRatio({ ...on.value, cursor: 1 }, 3);
  assert.equal(ratio.ok, true);
  assert.equal(ratio.value.mixRatio, 3);
  assert.equal(ratio.value.cursor, 0);
  assert.equal(ratio.value.mixPics, true);

  assert.equal(pool.setRatio(base, 0).reason, pool.INVALID_RATIO);
  assert.equal(pool.setRatio(base, 11).reason, pool.INVALID_RATIO);
  assert.equal(pool.setRatio(base, 1.5).reason, pool.INVALID_RATIO);
});

test('setCursor advances the rotation and validates input', () => {
  const base = pool.setMix(merged(2).value, true).value;
  const moved = pool.setCursor(base, 1);
  assert.equal(moved.ok, true);
  assert.equal(moved.value.cursor, 1);
  assert.equal(moved.value.mixPics, true);
  assert.equal(moved.value.photos.length, 2);
  assert.equal(base.cursor, 0);

  for (const cursor of [-1, 1.5, '1', null]) {
    assert.equal(pool.setCursor(base, cursor).reason, pool.INVALID_CURSOR, String(cursor));
  }
  assert.equal(pool.setCursor(null, 1).reason, pool.CORRUPT_POOL);
});

test('setUsed, removePhoto and clearPhotos update the parked list', () => {
  const base = merged(3).value;
  const used = pool.setUsed(base, '2000', true);
  assert.equal(used.ok, true);
  assert.equal(used.value.photos[0].used, true);
  assert.equal(used.value.photos[1].used, false);
  assert.equal(pool.setUsed(base, '9999', true).reason, pool.NOT_FOUND);
  assert.equal(pool.setUsed(base, '2000', 'yes').reason, pool.INVALID_INPUT);

  const removed = pool.removePhoto({ ...base, cursor: 2 }, '2000');
  assert.equal(removed.ok, true);
  assert.deepEqual(
    removed.value.photos.map((item) => item.statusId),
    ['2001', '2002']
  );
  assert.equal(removed.value.cursor, 0);
  assert.equal(pool.removePhoto(base, '9999').reason, pool.NOT_FOUND);

  const cleared = pool.clearPhotos(pool.setMix(base, true).value);
  assert.equal(cleared.ok, true);
  assert.equal(cleared.value.photos.length, 0);
  assert.equal(cleared.value.cursor, 0);
  assert.equal(cleared.value.capturedAt, null);
  assert.equal(cleared.value.mixPics, true);
});

test('Mix Pics OFF keeps photos parked and leaves the link order unchanged', () => {
  const links = [link(1001), link(1002), link(1003)];
  const photos = [photo(2001), photo(2002)];
  const result = pool.fold({ links, photos, mixPics: false, ratio: 1, cursor: 1 });

  assert.equal(result.ok, true);
  assert.deepEqual(result.items, links);
  assert.equal(result.mixed, 0);
  assert.equal(result.parked, 2);
  assert.deepEqual(result.photoIds, []);
  assert.equal(result.cursor, 1);
});

test('Mix Pics ON interleaves one photo per link at ratio 1 and includes every photo', () => {
  const links = Array.from({ length: 20 }, (_, index) => link(1001 + index));
  const photos = Array.from({ length: 10 }, (_, index) => photo(2001 + index));
  const result = pool.fold({ links, photos, mixPics: true, ratio: 1, cursor: 0 });

  assert.equal(result.ok, true);
  assert.equal(result.items.length, 30);
  assert.equal(result.mixed, 10);
  assert.equal(result.parked, 0);
  assert.equal(result.items[0].statusId, '1001');
  assert.equal(result.items[1].statusId, '2001');
  assert.equal(result.items[2].statusId, '1002');
  assert.equal(result.items[3].statusId, '2002');
  assert.equal(result.items[20].statusId, '1011');
  assert.equal(result.items[29].statusId, '1020');
  assert.equal(result.cursor, 1);
  assert.deepEqual(
    result.photoIds,
    photos.map((item) => item.statusId)
  );
});

test('the mix ratio spaces photos between links and appends leftovers', () => {
  const links = [link(1001), link(1002), link(1003), link(1004), link(1005)];
  const photos = [photo(2001), photo(2002), photo(2003)];
  const result = pool.fold({ links, photos, mixPics: true, ratio: 2, cursor: 0 });

  assert.equal(result.ok, true);
  assert.deepEqual(
    result.items.map((item) => item.statusId),
    ['1001', '1002', '2001', '1003', '1004', '2002', '1005', '2003']
  );
  assert.equal(result.mixed, 3);
  assert.equal(result.parked, 0);
});

test('fold skips used and unavailable photos and rotates the starting photo', () => {
  const links = [link(1001), link(1002), link(1003), link(1004)];
  const photos = [
    photo(2001),
    photo(2002, { used: true }),
    photo(2003, { availability: 'unavailable' }),
    photo(2004),
  ];
  const first = pool.fold({ links, photos, mixPics: true, ratio: 1, cursor: 0 });
  assert.equal(first.ok, true);
  assert.equal(first.mixed, 2);
  assert.deepEqual(first.photoIds, ['2001', '2004']);
  assert.equal(first.cursor, 1);

  const second = pool.fold({ links, photos, mixPics: true, ratio: 1, cursor: first.cursor });
  assert.equal(second.ok, true);
  assert.deepEqual(second.photoIds, ['2004', '2001']);
  assert.equal(second.cursor, 0);
});

test('fold with no links still returns all eligible photos, and no photos returns links', () => {
  const photos = [photo(2001), photo(2002)];
  const noLinks = pool.fold({ links: [], photos, mixPics: true, ratio: 3, cursor: 0 });
  assert.equal(noLinks.ok, true);
  assert.deepEqual(noLinks.items, photos);
  assert.equal(noLinks.mixed, 2);

  const links = [link(1001)];
  const noPhotos = pool.fold({ links, photos: [], mixPics: true, ratio: 3, cursor: 0 });
  assert.equal(noPhotos.ok, true);
  assert.deepEqual(noPhotos.items, links);
  assert.equal(noPhotos.mixed, 0);
  assert.equal(noPhotos.cursor, 0);
});

test('fold refuses malformed options instead of mixing partial input', () => {
  const links = [link(1001)];
  const photos = [photo(2001)];
  assert.equal(pool.fold(null).reason, pool.INVALID_INPUT);
  assert.equal(
    pool.fold({ links: 'nope', photos, mixPics: true, ratio: 1 }).reason,
    pool.INVALID_LINKS
  );
  assert.equal(
    pool.fold({ links, photos: 'nope', mixPics: true, ratio: 1 }).reason,
    pool.INVALID_PHOTOS
  );
  assert.equal(
    pool.fold({ links, photos, mixPics: 'yes', ratio: 1 }).reason,
    pool.INVALID_MIX
  );
  assert.equal(
    pool.fold({ links, photos, mixPics: true, ratio: 0 }).reason,
    pool.INVALID_RATIO
  );
  assert.equal(
    pool.fold({ links, photos, mixPics: true, ratio: 1, cursor: -1 }).reason,
    pool.INVALID_CURSOR
  );
  assert.equal(
    pool.fold({ links, photos: [{ statusId: '1' }], mixPics: true, ratio: 1 }).reason,
    pool.INVALID_PHOTO
  );
});
