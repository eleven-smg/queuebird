'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const model = require('../extension/dashboard/library-model.js');

const NOW = Date.UTC(2026, 11, 1, 9, 0, 0);

function observation(href, text, media, photoSrc) {
  return {
    href,
    text: text === undefined ? 'hello' : text,
    hasVideo: media === 'video',
    hasPhoto: media === 'photo',
    photoSrc: photoSrc === undefined ? null : photoSrc,
  };
}

function merge(overrides) {
  return model.mergeHarvest({
    record: null,
    observations: [
      observation('/alice/status/1001', 'video post', 'video'),
      observation('/bob/status/1002', 'photo post', 'photo'),
      observation('/carol/status/1003', 'text post'),
    ],
    handle: 'alice',
    now: NOW,
    ...overrides,
  });
}

test('mergeHarvest turns observations into a stored library', () => {
  const result = merge();

  assert.equal(result.ok, true);
  assert.equal(result.added, 3);
  assert.equal(result.duplicates, 0);
  assert.equal(result.unresolved, 0);
  assert.equal(result.value.version, 1);
  assert.equal(result.value.handle, 'alice');
  assert.equal(result.value.capturedAt, NOW);
  assert.deepEqual(result.value.harvest, { found: 3, duplicates: 0, unresolved: 0 });
  assert.deepEqual(
    result.value.items.map((item) => item.statusId),
    ['1001', '1002', '1003']
  );
  assert.equal(result.value.items[0].media, 'video');
  assert.equal(result.value.items[0].availability, 'available');
  assert.equal(result.value.items[0].url, 'https://x.com/alice/status/1001');
  assert.equal(result.value.items[2].availability, 'unknown');
  assert.equal(result.value.items[0].used, false);
});

test('mergeHarvest stores the rendered photo URL as a thumbnail', () => {
  const result = model.mergeHarvest({
    record: null,
    observations: [
      observation('/bob/status/1002', 'photo post', 'photo', 'https://pbs.twimg.com/media/abc?format=jpg'),
      observation('/bob/status/1003', 'bad src', 'photo', 'http://pbs.twimg.com/media/def'),
      observation('/alice/status/1001', 'video post', 'video', 'https://pbs.twimg.com/media/ghi'),
    ],
    handle: 'alice',
    now: NOW,
  });

  assert.equal(result.ok, true);
  assert.equal(result.value.items[0].thumb, 'https://pbs.twimg.com/media/abc?format=jpg');
  assert.equal(result.value.items[1].thumb, null);
  assert.equal(result.value.items[2].thumb, 'https://pbs.twimg.com/media/ghi');
});

test('a malformed stored thumbnail is dropped, not treated as a corrupt library', () => {
  const good = merge().value;
  const withBadThumb = {
    ...good,
    items: good.items.map((item, index) =>
      index === 0 ? { ...item, thumb: 'not-a-url' } : item
    ),
  };
  const parsed = model.parseLibrary(withBadThumb);
  assert.notEqual(parsed, null);
  assert.equal(parsed.items[0].thumb, null);
});

test('a second harvest keeps existing items and counts duplicates', () => {
  const first = merge();
  const second = model.mergeHarvest({
    record: first.value,
    observations: [
      observation('/alice/status/1001'),
      observation('/dave/status/1004', 'new'),
    ],
    handle: 'alice',
    now: NOW + 1000,
  });

  assert.equal(second.ok, true);
  assert.equal(second.added, 1);
  assert.equal(second.duplicates, 1);
  assert.deepEqual(
    second.value.items.map((item) => item.statusId),
    ['1001', '1002', '1003', '1004']
  );
  assert.equal(second.value.capturedAt, NOW + 1000);
});

test('duplicates inside one batch are counted, not stored twice', () => {
  const result = model.mergeHarvest({
    record: null,
    observations: [
      observation('/alice/status/1001'),
      observation('/alice/status/1001'),
    ],
    handle: 'alice',
    now: NOW,
  });

  assert.equal(result.added, 1);
  assert.equal(result.duplicates, 1);
  assert.equal(result.value.items.length, 1);
});

test('unparseable hrefs are reported, never invented', () => {
  const result = model.mergeHarvest({
    record: null,
    observations: [
      observation('/alice/status/not-a-number'),
      observation('https://example.com/alice/status/1001'),
      { href: null },
    ],
    handle: 'alice',
    now: NOW,
  });

  assert.equal(result.ok, true);
  assert.equal(result.added, 0);
  assert.equal(result.unresolved, 3);
  assert.deepEqual(result.value.items, []);
});

test('a corrupt stored library is refused, not overwritten', () => {
  const result = merge({ record: { version: 1, handle: 'alice', items: 'nope' } });

  assert.equal(result.ok, false);
  assert.equal(result.reason, model.CORRUPT_LIBRARY);
  assert.equal(result.value, null);
});

test('a library for another handle is refused', () => {
  const first = merge();
  const result = model.mergeHarvest({
    record: first.value,
    observations: [observation('/dave/status/1004')],
    handle: 'bob',
    now: NOW,
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, model.INVALID_HANDLE);
});

test('mergeHarvest refuses bad input without throwing', () => {
  assert.equal(merge({ observations: null }).reason, model.INVALID_OBSERVATIONS);
  assert.equal(merge({ now: NaN }).reason, model.INVALID_NOW);
  assert.equal(merge({ handle: '' }).reason, model.INVALID_HANDLE);
  assert.equal(model.mergeHarvest(null).reason, model.INVALID_INPUT);
});

test('parseLibrary is strict about shape', () => {
  const good = merge().value;
  assert.deepEqual(model.parseLibrary(good), good);

  assert.equal(model.parseLibrary(null), null);
  assert.equal(model.parseLibrary({ ...good, version: 2 }), null);
  assert.equal(model.parseLibrary({ ...good, handle: 'Not A Handle' }), null);
  assert.equal(model.parseLibrary({ ...good, items: [{}] }), null);
  assert.equal(
    model.parseLibrary({
      ...good,
      items: [{ ...good.items[0], availability: 'maybe' }],
    }),
    null
  );
});

test('buildLibraryState reports empty, ok and corrupt', () => {
  const empty = model.buildLibraryState({ record: null, handle: 'alice' });
  assert.equal(empty.state, model.EMPTY);
  assert.equal(empty.stats.collected, 0);

  const ok = model.buildLibraryState({ record: merge().value, handle: 'alice' });
  assert.equal(ok.state, model.OK);
  assert.deepEqual(ok.stats, {
    collected: 3,
    available: 2,
    unavailable: 0,
    unknown: 1,
    used: 0,
    unused: 3,
  });
  assert.equal(ok.harvest.found, 3);

  const corrupt = model.buildLibraryState({ record: { version: 1 }, handle: 'alice' });
  assert.equal(corrupt.state, model.CORRUPT);
  assert.equal(corrupt.reason, model.CORRUPT_LIBRARY);
});

test('regression: the read worker envelope is not a library record', () => {
  // readLibrary() resolves with the worker envelope {ok, value, revision,
  // reason}. buildLibraryState() must receive envelope.value — passing the
  // envelope itself parses as corrupt, so availableIds() returns [] and every
  // Post Now run ended with "the Library ran dry" while the UI showed items
  // (diagnosed live 2026-12-18, Run B).
  const envelope = { ok: true, value: merge().value, revision: 7, reason: 'ok' };

  const wrong = model.buildLibraryState({ record: envelope, handle: 'alice' });
  assert.equal(wrong.state, model.CORRUPT);
  assert.deepEqual(model.availableIds(wrong), []);

  const right = model.buildLibraryState({ record: envelope.value, handle: 'alice' });
  assert.equal(right.state, model.OK);
  assert.deepEqual(model.availableIds(right), ['1001', '1002', '1003']);
});

test('availableIds skips unavailable and used items', () => {
  const value = merge().value;
  value.items[1].availability = 'unavailable';
  value.items[2].used = true;

  const state = model.buildLibraryState({ record: value, handle: 'alice' });
  assert.deepEqual(model.availableIds(state), ['1001']);
});

test('libraryKey is per handle and lowercased', () => {
  assert.equal(model.libraryKey('Alice'), 'library:alice');
  assert.equal(model.libraryKey('@alice'), 'library:alice');
  assert.equal(model.libraryKey(''), null);
});

test('filterItems narrows by availability, media, used and query', () => {
  const record = merge().value;

  const available = model.filterItems(record.items, { availability: 'available' });
  assert.equal(available.ok, true);
  assert.deepEqual(available.items.map((item) => item.statusId), ['1001', '1002']);

  const videos = model.filterItems(record.items, { media: 'video' });
  assert.deepEqual(videos.items.map((item) => item.statusId), ['1001']);

  const none = model.filterItems(record.items, { media: 'none' });
  assert.deepEqual(none.items.map((item) => item.statusId), ['1003']);

  const unused = model.filterItems(record.items, { used: 'unused' });
  assert.equal(unused.items.length, 3);

  const query = model.filterItems(record.items, { query: 'PHOTO' });
  assert.deepEqual(query.items.map((item) => item.statusId), ['1002']);

  assert.equal(model.filterItems(record.items, {}).items.length, 3);
});

test('filterItems refuses an unknown filter instead of returning an empty list', () => {
  const record = merge().value;
  assert.equal(
    model.filterItems(record.items, { availability: 'maybe' }).reason,
    model.INVALID_FILTER
  );
  assert.equal(
    model.filterItems(record.items, { media: 'gif' }).reason,
    model.INVALID_FILTER
  );
  assert.equal(model.filterItems(record.items, { used: 'yes' }).reason, model.INVALID_FILTER);
  assert.equal(model.filterItems(record.items, { query: 5 }).reason, model.INVALID_FILTER);
  assert.equal(model.filterItems(null, {}).reason, model.INVALID_INPUT);
});

test('setUsed returns a new record and never mutates the input', () => {
  const record = merge().value;
  const before = JSON.stringify(record);

  const result = model.setUsed(record, '1002', true);
  assert.equal(result.ok, true);
  assert.equal(result.value.items[1].used, true);
  assert.equal(result.value.items[0].used, false);
  assert.equal(JSON.stringify(record), before);

  assert.equal(model.setUsed(record, '9999', true).reason, 'not-found');
  assert.equal(model.setUsed(record, '1002', 'yes').reason, model.INVALID_INPUT);
  assert.equal(model.setUsed({ version: 1 }, '1002', true).reason, model.CORRUPT_LIBRARY);
});

test('removeItem drops one id and leaves the rest in order', () => {
  const record = merge().value;
  const result = model.removeItem(record, '1002');

  assert.equal(result.ok, true);
  assert.deepEqual(result.value.items.map((item) => item.statusId), ['1001', '1003']);
  assert.equal(result.value.harvest.found, 3);
  assert.equal(model.removeItem(record, '9999').reason, 'not-found');
  assert.equal(model.removeItem(record, 'x').reason, model.INVALID_INPUT);
});

function wrapperObservation(ownHref, ownAuthor, embedHrefs, extra) {
  return {
    ...observation(ownHref, 'quoted text', 'video'),
    embedHrefs,
    socialContext: null,
    ...(extra || {}),
  };
}

test('a quote wrapper is stored as the original post with wrapper provenance', () => {
  const result = model.mergeHarvest({
    record: null,
    observations: [
      wrapperObservation('/me/status/100', 'me', ['/creator/status/200']),
    ],
    handle: 'me',
    now: NOW,
  });

  assert.equal(result.ok, true);
  assert.equal(result.added, 1);
  const item = result.value.items[0];
  assert.equal(item.statusId, '200');
  assert.equal(item.author, 'creator');
  assert.equal(item.url, 'https://x.com/creator/status/200');
  assert.deepEqual(item.wrapperOf, { id: '100', author: 'me' });
  assert.equal(item.text, 'quoted text');
  assert.equal(item.media, 'video');
});

test('an embedded link without an author falls back to the wrapper handle', () => {
  const result = model.mergeHarvest({
    record: null,
    observations: [wrapperObservation('/me/status/100', null, ['/i/web/status/200'])],
    handle: 'me',
    now: NOW,
  });

  assert.equal(result.ok, true);
  assert.equal(result.value.items[0].statusId, '200');
  assert.equal(result.value.items[0].author, 'me');
  assert.equal(result.value.items[0].url, 'https://x.com/me/status/200');
  assert.deepEqual(result.value.items[0].wrapperOf, { id: '100', author: 'me' });
});

test('ambiguous, own-only and malformed embeds keep the wrapper', () => {
  const result = model.mergeHarvest({
    record: null,
    observations: [
      wrapperObservation('/me/status/100', 'me', ['/a/status/201', '/b/status/202']),
      wrapperObservation('/me/status/102', 'me', ['/me/status/102']),
      { ...observation('/me/status/103', 'native'), embedHrefs: 'nope' },
      wrapperObservation('/me/status/104', 'me', [null, 42, 'https://evil.example/x/status/204']),
    ],
    handle: 'me',
    now: NOW,
  });

  assert.equal(result.ok, true);
  assert.equal(result.added, 4);
  assert.deepEqual(
    result.value.items.map((item) => item.statusId),
    ['100', '102', '103', '104']
  );
  for (const item of result.value.items) {
    assert.equal(item.wrapperOf, null);
    assert.equal(item.author, 'me');
  }
});

test('a wrapper of an already-stored original counts as a duplicate', () => {
  const first = model.mergeHarvest({
    record: null,
    observations: [observation('/creator/status/200', 'native original', 'video')],
    handle: 'me',
    now: NOW,
  });
  assert.equal(first.added, 1);

  const second = model.mergeHarvest({
    record: first.value,
    observations: [wrapperObservation('/me/status/100', 'me', ['/creator/status/200'])],
    handle: 'me',
    now: NOW + 1,
  });

  assert.equal(second.ok, true);
  assert.equal(second.added, 0);
  assert.equal(second.duplicates, 1);
  assert.deepEqual(second.value.items.map((item) => item.statusId), ['200']);
});

test('wrapperOf survives a storage round-trip and a malformed one degrades to null', () => {
  const record = model.mergeHarvest({
    record: null,
    observations: [wrapperObservation('/me/status/100', 'me', ['/creator/status/200'])],
    handle: 'me',
    now: NOW,
  }).value;

  const parsed = model.parseLibrary(record);
  assert.notEqual(parsed, null);
  assert.deepEqual(parsed.items[0].wrapperOf, { id: '100', author: 'me' });

  const damaged = {
    ...record,
    items: [
      { ...record.items[0], wrapperOf: { id: 'not an id', author: 'me' } },
      { ...record.items[0], statusId: '300', wrapperOf: 'garbage' },
    ],
  };
  const repaired = model.parseLibrary(damaged);
  assert.notEqual(repaired, null);
  assert.equal(repaired.items[0].wrapperOf, null);
  assert.equal(repaired.items[1].wrapperOf, null);
});

test('filterItems finds a stored wrapper item by its wrapper handle or id', () => {
  const record = model.mergeHarvest({
    record: null,
    observations: [wrapperObservation('/me/status/100', 'me', ['/creator/status/200'])],
    handle: 'me',
    now: NOW,
  }).value;

  assert.equal(model.filterItems(record.items, { query: 'me' }).items.length, 1);
  assert.equal(model.filterItems(record.items, { query: '100' }).items.length, 1);
  assert.equal(model.filterItems(record.items, { query: 'creator' }).items.length, 1);
  assert.equal(model.filterItems(record.items, { query: 'nobody' }).items.length, 0);
});
