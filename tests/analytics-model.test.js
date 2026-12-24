'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const model = require('../extension/dashboard/analytics-model.js');

// 2026-12-01T00:00:00Z is a Tuesday.
const TUE_00 = Date.UTC(2026, 11, 1, 0, 0, 0);
const HOUR = 60 * 60 * 1000;

function post(overrides) {
  return {
    id: '1001',
    at: TUE_00 + 18 * HOUR,
    likes: 6000,
    reposts: 20,
    replies: 5,
    views: 90000,
    media: 'none',
    ...overrides,
  };
}

test('storeKey normalizes handles and rejects junk', () => {
  assert.equal(model.storeKey('@Alice_1'), 'analytics:alice_1');
  assert.equal(model.storeKey('  bob '), 'analytics:bob');
  assert.equal(model.storeKey('bad-handle'), null);
  assert.equal(model.storeKey(''), null);
  assert.equal(model.storeKey(null), null);
  assert.equal(model.storeKey('a'.repeat(16)), null);
});

test('emptyState and readThreshold: default 5000, bounds enforced', () => {
  const state = model.emptyState('@Alice');
  assert.deepEqual(state, {
    version: 1,
    handle: 'alice',
    savedAt: null,
    threshold: 5000,
    posts: [],
  });
  assert.equal(model.DEFAULT_THRESHOLD, 5000);
  assert.equal(model.readThreshold(undefined).value, 5000);
  assert.equal(model.readThreshold(null).value, 5000);
  assert.equal(model.readThreshold('').value, 5000);
  assert.equal(model.readThreshold(0).value, 0);
  assert.equal(model.readThreshold('10000').value, 10000);
  assert.equal(model.readThreshold('2000000000').reason, 'invalid-threshold');
  assert.equal(model.readThreshold(-1).reason, 'invalid-threshold');
  assert.equal(model.readThreshold('lots').reason, 'invalid-threshold');
});

test('readState: missing is empty, corrupt and hostile records are refused', () => {
  assert.equal(model.readState(undefined, 'alice').reason, 'empty');
  assert.equal(model.readState(null, 'alice').reason, 'empty');

  const missingPosts = model.readState({ threshold: 100 }, 'alice');
  assert.equal(missingPosts.ok, true);
  assert.equal(missingPosts.state.threshold, 100);
  assert.deepEqual(missingPosts.state.posts, []);

  const good = model.readState(
    { posts: [post()], threshold: 5000, savedAt: TUE_00 },
    'alice'
  );
  assert.equal(good.ok, true);
  assert.equal(good.state.posts.length, 1);
  assert.equal(good.state.savedAt, TUE_00);

  assert.equal(model.readState('nope', 'alice').reason, 'corrupt-analytics');
  assert.equal(model.readState({ posts: 'x' }, 'alice').reason, 'corrupt-analytics');
  assert.equal(model.readState({ posts: [post({ likes: -5 })] }, 'alice').reason, 'corrupt-analytics');
  assert.equal(model.readState({ posts: [post()], threshold: -1 }, 'alice').reason, 'corrupt-analytics');
  assert.equal(model.readState({ posts: [post()], savedAt: 'today' }, 'alice').reason, 'corrupt-analytics');

  const hostile = {};
  Object.defineProperty(hostile, 'posts', {
    get() {
      throw new Error('boom');
    },
  });
  assert.equal(model.readState(hostile, 'alice').reason, 'corrupt-analytics');
});

test('parseScan: array, wrapped posts, empty and invalid input', () => {
  assert.equal(model.parseScan('not json').reason, 'invalid-json');
  assert.equal(model.parseScan({}).reason, 'invalid-json');
  assert.equal(model.parseScan('[]').reason, 'empty-scan');
  assert.equal(model.parseScan('{"posts":[]}').reason, 'empty-scan');
  assert.equal(model.parseScan('[{"id":"1"}]').reason, 'invalid-posts');
  assert.equal(model.parseScan('{"posts":"x"}').reason, 'invalid-posts');

  const list = model.parseScan(JSON.stringify([post(), post({ id: '1002' })]));
  assert.equal(list.ok, true);
  assert.equal(list.posts.length, 2);

  const wrapped = model.parseScan(JSON.stringify({ posts: [post()] }));
  assert.equal(wrapped.ok, true);
  assert.equal(wrapped.posts.length, 1);
});

test('offsetResolver and formatOffset: UTC, known zone, unknown zone', () => {
  const utc = model.offsetResolver('UTC');
  assert.equal(utc.resolved, true);
  assert.equal(utc.offset(TUE_00), 0);

  const berlin = model.offsetResolver('Europe/Berlin');
  assert.equal(berlin.resolved, true);
  // December: CET = UTC+1.
  assert.equal(berlin.offset(TUE_00), 60);
  // July: CEST = UTC+2.
  assert.equal(berlin.offset(Date.UTC(2026, 6, 1)), 120);

  const unknown = model.offsetResolver('Mars/Olympus');
  assert.equal(unknown.resolved, false);
  assert.equal(unknown.offset(TUE_00), 0);

  assert.equal(model.zoneOffsetMinutes('', TUE_00), null);
  assert.equal(model.zoneOffsetMinutes('UTC', 'nope'), null);

  assert.equal(model.formatOffset(0), 'UTC');
  assert.equal(model.formatOffset(120), 'UTC+02:00');
  assert.equal(model.formatOffset(-330), 'UTC-05:30');
  assert.equal(model.formatOffset(345), 'UTC+05:45');
  assert.equal(model.formatOffset(60), 'UTC+01:00');
  assert.equal(model.formatOffset('nope'), 'UTC');
});

test('buildReport: summary, threshold best posts, heatmap in the profile zone, csv', () => {
  const posts = [
    post({ id: '1', at: TUE_00 + 23 * HOUR, likes: 10, reposts: 1, replies: 1, views: 100 }),
    post({ id: '2', at: TUE_00 + 10 * HOUR, likes: 6000, reposts: 20, replies: 5, views: 90000 }),
    post({ id: '3', at: TUE_00 + 10 * HOUR + 30 * 60 * 1000, likes: 6000, reposts: 10, replies: 0, views: null }),
  ];
  const state = { posts, threshold: 5000 };

  const utc = model.buildReport(state, { timeZone: 'UTC' });
  assert.equal(utc.ok, true);
  assert.equal(utc.summary.count, 3);
  assert.equal(utc.summary.likes, 12010);
  assert.equal(utc.summary.views, 90100);
  assert.equal(utc.summary.viewsKnown, true);
  assert.equal(utc.threshold, 5000);
  assert.equal(utc.resolvedZone, true);
  assert.equal(utc.offsetLabel, 'UTC');
  // Two posts at Tuesday 10 UTC meet the 5000-like threshold, ordered by engagement.
  assert.deepEqual(utc.best.map((p) => p.id), ['2', '3']);
  assert.equal(utc.heatmap.grid[2][10].count, 2);
  assert.equal(utc.heatmap.grid[2][10].avg, (6025 + 6010) / 2);
  assert.equal(utc.heatmap.grid[2][23].count, 1);
  assert.equal(utc.bestTimes[0].hour, 10);
  assert.match(utc.csv, /^id,posted_at,day,hour,likes,reposts,replies,views,media,engagement\r\n/);
  assert.equal(utc.csvRows, 3);

  // Europe/Berlin in December (+60): Tuesday 23:00 UTC becomes Wednesday 00:00.
  const berlin = model.buildReport(state, { timeZone: 'Europe/Berlin' });
  assert.equal(berlin.ok, true);
  assert.equal(berlin.offsetLabel, 'UTC+01:00');
  assert.equal(berlin.heatmap.grid[3][0].count, 1);
  assert.equal(berlin.heatmap.grid[2][23].count, 0);
  assert.equal(berlin.heatmap.grid[2][11].count, 2);

  // A different threshold changes the best list, not the stored state.
  const low = model.buildReport(state, { threshold: 10, timeZone: 'UTC' });
  assert.equal(low.threshold, 10);
  assert.equal(low.best.length, 3);
  assert.equal(low.best[0].id, '2');

  // Unknown zone falls back to UTC honestly.
  const unknown = model.buildReport(state, { timeZone: 'Mars/Olympus' });
  assert.equal(unknown.ok, true);
  assert.equal(unknown.resolvedZone, false);
  assert.equal(unknown.offsetLabel, 'UTC');
  assert.equal(unknown.heatmap.grid[2][23].count, 1);

  // Threshold out of range is refused.
  assert.equal(model.buildReport(state, { threshold: -1 }).reason, 'invalid-threshold');

  // Empty state still builds an honest empty report.
  const empty = model.buildReport(model.emptyState('alice'), { timeZone: 'UTC' });
  assert.equal(empty.ok, true);
  assert.equal(empty.summary.count, 0);
  assert.equal(empty.summary.viewsKnown, false);
  assert.equal(empty.best.length, 0);
  assert.equal(empty.heatmap.peak, null);
  assert.equal(empty.csvRows, 0);

  // Views missing on every post: views stays null, not zero.
  const noViews = model.buildReport(
    { posts: [post({ views: null })], threshold: 0 },
    { timeZone: 'UTC' }
  );
  assert.equal(noViews.summary.views, null);
  assert.equal(noViews.summary.viewsKnown, false);
});

test('buildReport: DST-aware function offset buckets summer and winter correctly', () => {
  const state = {
    threshold: 0,
    posts: [
      post({ id: '1', at: Date.UTC(2026, 0, 5, 23, 0, 0) }), // winter: 23:00 UTC -> 00:00 CET
      post({ id: '2', at: Date.UTC(2026, 6, 5, 22, 0, 0) }), // summer: 22:00 UTC -> 00:00 CEST
    ],
  };
  const report = model.buildReport(state, { timeZone: 'Europe/Berlin' });
  assert.equal(report.ok, true);
  // Both land at hour 0 on their respective (shifted) local days.
  const hourZero = report.heatmap.grid.reduce(
    (total, row) => total + row[0].count,
    0
  );
  assert.equal(hourZero, 2);
});

test('buildReport: malformed posts are refused, not guessed', () => {
  assert.equal(model.buildReport({ posts: 'x' }, {}).reason, 'invalid-posts');
  assert.equal(model.buildReport({ posts: [post({ id: 'x' })] }, {}).reason, 'invalid-post');
  assert.equal(model.buildReport(null, {}).ok, true);
});

test('readState refuses an explicit version other than 1', () => {
  assert.equal(model.readState({ version: 2, posts: [] }, 'me').reason, model.CORRUPT);
  assert.equal(model.readState({ version: 1, posts: [] }, 'me').ok, true);
});
