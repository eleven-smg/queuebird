'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const analytics = require('../core/analytics.js');

// 2026-12-01T00:00:00Z is a Tuesday.
const TUE_00 = Date.UTC(2026, 11, 1, 0, 0, 0);
const HOUR = 60 * 60 * 1000;

function post(overrides) {
  return {
    id: '1001',
    at: TUE_00 + 18 * HOUR,
    likes: 100,
    reposts: 10,
    replies: 5,
    views: 2000,
    media: 'none',
    ...overrides,
  };
}

test('parsePosts: empty is ok, junk and bad fields are refused', () => {
  assert.deepEqual(analytics.parsePosts(undefined), { ok: true, posts: [], reason: 'ok' });
  assert.equal(analytics.parsePosts('nope').reason, 'invalid-posts');
  assert.equal(analytics.parsePosts([post({ id: 'abc' })]).reason, 'invalid-post');
  assert.equal(analytics.parsePosts([post({ at: 0 })]).reason, 'invalid-post');
  assert.equal(analytics.parsePosts([post({ likes: -1 })]).reason, 'invalid-post');
  assert.equal(analytics.parsePosts([post({ reposts: 1.5 })]).reason, 'invalid-post');
  assert.equal(analytics.parsePosts([post({ views: 'many' })]).reason, 'invalid-post');
  assert.equal(analytics.parsePosts([post({ media: 'x'.repeat(25) })]).reason, 'invalid-post');
  assert.equal(analytics.parsePosts([post({ views: null })]).posts[0].views, null);
  assert.equal(analytics.parsePosts([post({ media: undefined })]).posts[0].media, 'none');
  const dup = analytics.parsePosts([post({ id: '5' }), post({ id: '5', likes: 9 })]);
  assert.equal(dup.ok, true);
  assert.equal(dup.posts.length, 1);
  assert.equal(dup.posts[0].likes, 100);
});

test('parsePosts: hostile getters fail closed without throwing', () => {
  const hostile = {
    get id() {
      throw new Error('boom');
    },
  };
  const parsed = analytics.parsePosts([hostile]);
  assert.equal(parsed.ok, false);
  assert.equal(parsed.reason, 'invalid-post');
});

test('parsePosts: refuses more than the maximum', () => {
  const many = [];
  for (let index = 0; index < analytics.MAX_POSTS + 1; index += 1) {
    many.push(post({ id: String(index + 1) }));
  }
  assert.equal(analytics.parsePosts(many).reason, 'too-many-posts');
});

test('engagement is likes + reposts + replies, views excluded', () => {
  assert.equal(analytics.engagement(post({ likes: 100, reposts: 10, replies: 5, views: 9999 })), 115);
  assert.equal(analytics.engagement(null), 0);
});

test('summarize: totals, average, best post and honest views', () => {
  const posts = [
    post({ id: '1', likes: 10, reposts: 1, replies: 1, views: 100 }),
    post({ id: '2', likes: 50, reposts: 5, replies: 5, views: null }),
    post({ id: '3', likes: 30, reposts: 0, replies: 0, views: 300 }),
  ];
  const summary = analytics.summarize(posts);
  assert.equal(summary.ok, true);
  assert.equal(summary.count, 3);
  assert.equal(summary.likes, 90);
  assert.equal(summary.reposts, 6);
  assert.equal(summary.replies, 6);
  assert.equal(summary.views, 400);
  assert.equal(summary.viewsKnown, true);
  assert.equal(summary.avgEngagement, (12 + 60 + 30) / 3);
  assert.equal(summary.best.id, '2');

  const noViews = analytics.summarize([post({ views: null })]);
  assert.equal(noViews.views, null);
  assert.equal(noViews.viewsKnown, false);

  assert.equal(analytics.summarize([]).avgEngagement, 0);
  assert.equal(analytics.summarize([]).best, null);
  assert.equal(analytics.summarize('bad').ok, false);
});

test('bestPosts: threshold keeps likes >= min, default 5000, sorted with tie-break', () => {
  const posts = [
    post({ id: '1', likes: 4999, reposts: 0, replies: 0 }),
    post({ id: '2', likes: 5000, reposts: 0, replies: 0 }),
    post({ id: '3', likes: 10000, reposts: 0, replies: 0 }),
  ];
  const defaults = analytics.bestPosts(posts);
  assert.equal(defaults.ok, true);
  assert.equal(defaults.minLikes, 5000);
  assert.deepEqual(defaults.posts.map((p) => p.id), ['3', '2']);

  const low = analytics.bestPosts(posts, { minLikes: 1000 });
  assert.equal(low.posts.length, 3);

  const byLikes = analytics.bestPosts(posts, { minLikes: 0, sort: 'likes', limit: 1 });
  assert.deepEqual(byLikes.posts.map((p) => p.id), ['3']);

  const tie = analytics.bestPosts(
    [
      post({ id: '1', likes: 5, reposts: 0, replies: 0, at: TUE_00 }),
      post({ id: '2', likes: 5, reposts: 0, replies: 0, at: TUE_00 + HOUR }),
    ],
    { minLikes: 0 }
  );
  assert.deepEqual(tie.posts.map((p) => p.id), ['2', '1']);

  assert.equal(analytics.bestPosts(posts, { minLikes: -1 }).reason, 'invalid-options');
  assert.equal(analytics.bestPosts(posts, { sort: 'views' }).ok, true);
  assert.equal(analytics.bestPosts(posts, { sort: 'bogus' }).reason, 'invalid-options');
  assert.equal(analytics.bestPosts(posts, { limit: 0 }).reason, 'invalid-options');
});

test('bestPosts: sort by views puts unknown views last', () => {
  const posts = [
    post({ id: '1', views: null, likes: 1 }),
    post({ id: '2', views: 50, likes: 1 }),
    post({ id: '3', views: 500, likes: 1 }),
  ];
  const sorted = analytics.bestPosts(posts, { minLikes: 0, sort: 'views' });
  assert.deepEqual(sorted.posts.map((p) => p.id), ['3', '2', '1']);
});

test('heatmap: buckets by shifted local day and hour without touching host timezone', () => {
  // Tuesday 18:00 UTC, offset 0 -> Tuesday 18.
  const one = analytics.heatmap([post({ at: TUE_00 + 18 * HOUR, likes: 100 })], 0);
  assert.equal(one.ok, true);
  assert.equal(one.grid[2][18].count, 1);
  assert.equal(one.grid[2][18].avg, 115);
  assert.deepEqual(one.peak, { day: 2, hour: 18, avg: 115, total: 115, count: 1 });
  assert.equal(one.count, 1);

  // Offset +120 (east of UTC): Tuesday 23:00 UTC becomes Wednesday 01:00.
  const shifted = analytics.heatmap([post({ at: TUE_00 + 23 * HOUR })], 120);
  assert.equal(shifted.grid[3][1].count, 1);
  assert.equal(shifted.grid[2][23].count, 0);

  // Offset as a function receives each post's timestamp.
  const viaFn = analytics.heatmap([post({ at: TUE_00 + 23 * HOUR })], (at) => (at === TUE_00 + 23 * HOUR ? 120 : 0));
  assert.equal(viaFn.grid[3][1].count, 1);

  // Negative offset: Monday 23:00 UTC becomes Monday 18:00 at -300.
  const west = analytics.heatmap([post({ at: TUE_00 - HOUR })], -300);
  assert.equal(west.grid[1][18].count, 1);
});

test('heatmap: average per cell and peak tie-break', () => {
  const posts = [
    post({ id: '1', at: TUE_00 + 10 * HOUR, likes: 100, reposts: 0, replies: 0 }),
    post({ id: '2', at: TUE_00 + 10 * HOUR + 30 * 60 * 1000, likes: 300, reposts: 0, replies: 0 }),
    post({ id: '3', at: TUE_00 + 11 * HOUR, likes: 200, reposts: 0, replies: 0 }),
  ];
  const map = analytics.heatmap(posts, 0);
  assert.equal(map.grid[2][10].count, 2);
  assert.equal(map.grid[2][10].avg, 200);
  assert.equal(map.grid[2][11].avg, 200);
  // Equal average: the higher total wins (Tuesday 10 has total 400).
  assert.equal(map.peak.day, 2);
  assert.equal(map.peak.hour, 10);
  assert.equal(map.max, 200);

  const empty = analytics.heatmap([], 0);
  assert.equal(empty.ok, true);
  assert.equal(empty.peak, null);
  assert.equal(empty.max, 0);

  assert.equal(analytics.heatmap([post()], 9999).reason, 'invalid-options');
  assert.equal(analytics.heatmap([post()], () => NaN).reason, 'invalid-options');
});

test('bestTimes: ranked by average, then total, then earlier slot', () => {
  const posts = [
    post({ id: '1', at: TUE_00 + 10 * HOUR, likes: 300, reposts: 0, replies: 0 }),
    post({ id: '2', at: TUE_00 + 11 * HOUR, likes: 200, reposts: 0, replies: 0 }),
    post({ id: '3', at: TUE_00 + 11 * HOUR + 30 * 60 * 1000, likes: 200, reposts: 0, replies: 0 }),
  ];
  const times = analytics.bestTimes(posts, 0, 2);
  assert.equal(times.ok, true);
  assert.equal(times.times.length, 2);
  assert.equal(times.times[0].hour, 10);
  assert.equal(times.times[0].avg, 300);
  assert.equal(times.times[0].dayName, 'Tuesday');
  assert.equal(times.times[1].hour, 11);
  assert.equal(times.times[1].avg, 200);
  assert.equal(times.times[1].count, 2);
  assert.equal(analytics.bestTimes(posts, 0, 0).reason, 'invalid-options');
});

test('toCsv: header, oldest first, empty views cell, quoted media', () => {
  const posts = [
    post({ id: '2', at: TUE_00 + 18 * HOUR, likes: 20, reposts: 2, replies: 1, views: 300, media: 'photo' }),
    post({ id: '1', at: TUE_00 + 1 * HOUR, likes: 10, reposts: 0, replies: 0, views: null, media: 'a,b' }),
  ];
  const csv = analytics.toCsv(posts, 0);
  assert.equal(csv.ok, true);
  assert.equal(csv.rows, 2);
  const lines = csv.csv.trim().split('\r\n');
  assert.equal(lines[0], 'id,posted_at,day,hour,likes,reposts,replies,views,media,engagement');
  assert.equal(lines[1], '1,2026-12-01T01:00:00.000Z,Tuesday,01,10,0,0,,"a,b",10');
  assert.equal(lines[2], '2,2026-12-01T18:00:00.000Z,Tuesday,18,20,2,1,300,photo,23');
  assert.equal(analytics.toCsv([post()], 9999).reason, 'invalid-options');
  assert.equal(analytics.toCsv([], 0).rows, 0);
});
