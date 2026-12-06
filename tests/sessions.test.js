'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const sessions = require('../core/sessions.js');

test('an even day splits into equal sessions with the right capacity', () => {
  const result = sessions.sessionWindows({ perDay: 4, postsPerSession: 12 });
  assert.equal(result.ok, true);
  assert.equal(result.capacity, 48);
  assert.equal(result.windows.length, 4);
  assert.deepEqual(
    result.windows.map((w) => [w.start, w.end]),
    [[0, 360], [360, 720], [720, 1080], [1080, 1440]]
  );
});

test('the last session absorbs the rounding remainder', () => {
  const result = sessions.sessionWindows({
    windowStart: 1110, // 18:30
    windowEnd: 1380, // 23:00
    perDay: 4,
    postsPerSession: 12,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.windows.map((w) => [w.start, w.end]),
    [[1110, 1177], [1177, 1244], [1244, 1311], [1311, 1380]]
  );
  const covered = result.windows.reduce((sum, w) => sum + (w.end - w.start), 0);
  assert.equal(covered, 1380 - 1110);
});

test('every minute of the window belongs to exactly one session', () => {
  const result = sessions.sessionWindows({ windowStart: 30, windowEnd: 1439, perDay: 7, postsPerSession: 3 });
  assert.equal(result.ok, true);
  const seen = new Map();
  for (let minute = 30; minute < 1439; minute += 1) {
    const index = sessions.sessionAt(result.windows, minute);
    assert.notEqual(index, null);
    seen.set(index, (seen.get(index) || 0) + 1);
  }
  for (const count of seen.values()) assert.ok(count > 0);
});

test('sessionAt and sessionStart answer lookups', () => {
  const result = sessions.sessionWindows({ perDay: 4, postsPerSession: 12 });
  assert.equal(sessions.sessionAt(result.windows, 0), 0);
  assert.equal(sessions.sessionAt(result.windows, 359), 0);
  assert.equal(sessions.sessionAt(result.windows, 360), 1);
  assert.equal(sessions.sessionAt(result.windows, 1439), 3);
  assert.equal(sessions.sessionAt(result.windows, 1440), null);
  assert.equal(sessions.sessionStart(result.windows, 2), 720);
  assert.equal(sessions.sessionStart(result.windows, 4), null);
  assert.equal(sessions.sessionAt(null, 10), null);
});

test('a window too small for the sessions is refused', () => {
  const result = sessions.sessionWindows({ windowStart: 0, windowEnd: 3, perDay: 4, postsPerSession: 12 });
  assert.equal(result.ok, false);
  assert.equal(result.reason, sessions.INVALID_WINDOW);
});

test('invalid input is refused without throwing', () => {
  assert.equal(sessions.sessionWindows(null).reason, sessions.INVALID_INPUT);
  assert.equal(sessions.sessionWindows({ perDay: 0, postsPerSession: 12 }).reason, sessions.INVALID_PER_DAY);
  assert.equal(sessions.sessionWindows({ perDay: 1.5, postsPerSession: 12 }).reason, sessions.INVALID_PER_DAY);
  assert.equal(sessions.sessionWindows({ perDay: 4, postsPerSession: 0 }).reason, sessions.INVALID_POSTS);
  assert.equal(sessions.sessionWindows({ perDay: 4, postsPerSession: '12' }).reason, sessions.INVALID_POSTS);
  assert.equal(sessions.sessionWindows({ windowStart: 200, windowEnd: 100, perDay: 2, postsPerSession: 1 }).reason, sessions.INVALID_WINDOW);
  assert.equal(sessions.sessionWindows({ windowStart: -1, windowEnd: 100, perDay: 2, postsPerSession: 1 }).reason, sessions.INVALID_WINDOW);
  assert.equal(sessions.sessionWindows({ windowStart: 0, windowEnd: 1441, perDay: 2, postsPerSession: 1 }).reason, sessions.INVALID_WINDOW);
});
