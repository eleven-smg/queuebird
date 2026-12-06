'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { shouldHarvest, classify, SURFACES } = require('../core/surface.js');

test('the chosen surfaces pass', () => {
  const cases = [
    ['/home', 'home'],
    ['/i/history', 'bookmarks'],
    ['/i/history/', 'bookmarks'],
    ['/i/history/likes', 'likes'],
    ['/winniegoonx/likes', 'likes'],
    ['/winniegoonx', 'profile'],
    ['/winniegoonx/media', 'profile'],
    ['/winniegoonx/with_replies', 'profile'],
    ['/search?q=x', 'search'],
    ['/i/lists/12345', 'list'],
    ['/i/communities/9876', 'community'],
    ['/winniegoonx/communities/9876', 'community'],
    ['https://x.com/i/history', 'bookmarks'],
  ];
  for (const [path, surface] of cases) {
    const result = shouldHarvest({ pathname: path });
    assert.deepEqual({ ok: result.ok, surface: result.surface }, { ok: true, surface }, path);
  }
});

test('pages nobody chose are refused', () => {
  for (const path of [
    '/settings',
    '/explore',
    '/notifications',
    '/messages',
    '/winniegoonx/status/1234567890',
    '/i/',
    '/i/web/status/123',
    '/',
    '/compose/post',
  ]) {
    const result = shouldHarvest({ pathname: path });
    assert.equal(result.ok, false, path);
    assert.equal(result.surface, null, path);
  }
});

test('anyPage is the explicit escape hatch', () => {
  const result = shouldHarvest({ pathname: '/settings', anyPage: true });
  assert.equal(result.ok, true);
  assert.equal(result.reason, 'any-page');
});

test('handles are validated against reserved words and shapes', () => {
  assert.equal(classify('/i/status/123').ok, false);
  assert.equal(classify('/home/extra').ok, false);
  assert.equal(classify('/not-a-handle').ok, false, 'hyphens are not handle characters');
  assert.equal(classify('/search/extra').surface, 'search', 'search sub-pages still search');
});

test('invalid input is refused without throwing', () => {
  assert.equal(shouldHarvest(null).ok, false);
  assert.equal(shouldHarvest({}).ok, false);
  assert.equal(shouldHarvest({ pathname: 42 }).ok, false);
  assert.equal(shouldHarvest({ pathname: 'home' }).ok, false, 'must start with /');
  assert.equal(classify(null).ok, false);
});

test('the surface list is frozen and complete', () => {
  assert.deepEqual([...SURFACES], ['home', 'bookmarks', 'likes', 'profile', 'search', 'list', 'community']);
});
