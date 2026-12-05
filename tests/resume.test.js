'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const resume = require('../core/resume.js');

function ids(count) {
  return Array.from({ length: count }, (_, index) => String(100 + index));
}

test('without a checkpoint it takes N ids from the top', () => {
  const result = resume.planNext({ ids: ids(10), count: 3 });
  assert.equal(result.ok, true);
  assert.deepEqual(result.ids, ['100', '101', '102']);
  assert.equal(result.startIndex, 0);
  assert.equal(result.take, 3);
  assert.equal(result.remaining, 7);
  assert.equal(result.found, true);
  assert.equal(result.nextCheckpoint, '102');
  assert.equal(result.done, false);
});

test('with a checkpoint it starts immediately after it', () => {
  const result = resume.planNext({ ids: ids(10), checkpoint: '102', count: 3 });
  assert.deepEqual(result.ids, ['103', '104', '105']);
  assert.equal(result.startIndex, 3);
  assert.equal(result.nextCheckpoint, '105');
});

test('the last occurrence of a duplicated checkpoint wins', () => {
  const result = resume.planNext({
    ids: ['100', '101', '102', '101', '103'],
    checkpoint: '101',
    count: 2,
  });
  assert.deepEqual(result.ids, ['103']);
  assert.equal(result.startIndex, 4);
});

test('a checkpoint that is not on the page restarts at the top and says so', () => {
  const result = resume.planNext({ ids: ids(5), checkpoint: '999', count: 2 });
  assert.deepEqual(result.ids, ['100', '101']);
  assert.equal(result.found, false);
  assert.equal(result.startIndex, 0);
});

test('reaching the end returns done with the checkpoint unchanged', () => {
  const result = resume.planNext({ ids: ids(3), checkpoint: '102', count: 50 });
  assert.deepEqual(result.ids, []);
  assert.equal(result.take, 0);
  assert.equal(result.done, true);
  assert.equal(result.nextCheckpoint, '102');
  assert.equal(result.remaining, 0);
});

test('there is no maximum count', () => {
  const result = resume.planNext({ ids: ids(500), count: 5000 });
  assert.equal(result.ok, true);
  assert.equal(result.take, 500);
  assert.equal(result.done, true);
});

test('count is validated', () => {
  assert.equal(resume.planNext({ ids: ids(3), count: 0 }).reason, resume.INVALID_COUNT);
  assert.equal(resume.planNext({ ids: ids(3), count: 1.5 }).reason, resume.INVALID_COUNT);
  assert.equal(resume.planNext({ ids: ids(3) }).reason, resume.INVALID_COUNT);
});

test('ids and checkpoint are validated', () => {
  assert.equal(resume.planNext(null).reason, resume.INVALID_IDS);
  assert.equal(resume.planNext({ ids: 'nope', count: 1 }).reason, resume.INVALID_IDS);
  assert.equal(resume.planNext({ ids: ['100', ''], count: 1 }).reason, resume.INVALID_ID);
  assert.equal(
    resume.planNext({ ids: ids(2), checkpoint: '  ', count: 1 }).reason,
    resume.INVALID_CHECKPOINT
  );
});

test('ids are trimmed and the input is not mutated', () => {
  const input = [' 100 ', '101'];
  const result = resume.planNext({ ids: input, count: 1 });
  assert.deepEqual(result.ids, ['100']);
  assert.deepEqual(input, [' 100 ', '101']);
});

test('advance keeps the previous checkpoint on an invalid id', () => {
  assert.equal(resume.advance('100', '101'), '101');
  assert.equal(resume.advance('100', ''), '100');
  assert.equal(resume.advance(null, '  '), null);
});

test('shouldStop only stops on an explicit true signal', () => {
  assert.equal(resume.shouldStop({ signals: { stopped: true } }), true);
  assert.equal(resume.shouldStop({ signals: { stopped: false } }), false);
  assert.equal(resume.shouldStop({ signals: {} }), false);
  assert.equal(resume.shouldStop(null), false);
});
