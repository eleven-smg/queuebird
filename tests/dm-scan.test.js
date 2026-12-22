'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { scanThreads, MAX_MESSAGES, MAX_THREADS, INVALID_INPUT } = require('../core/dm-scan.js');
const dmReply = require('../core/dm-reply.js');

function thread(overrides) {
  return {
    id: '111',
    isGroup: false,
    partner: 'alice',
    messages: [
      { id: '1001', text: 'hello', at: 1790000000000, inbound: true },
    ],
    ...overrides,
  };
}

test('scanThreads keeps a clean 1:1 conversation and the list the planner accepts', () => {
  const result = scanThreads({
    threads: [
      thread({
        messages: [
          { id: '1001', text: 'hi there', at: 1790000000000, inbound: true },
          { id: '1002', text: 'hello!', at: 1790000001000, inbound: false },
        ],
      }),
    ],
  });
  assert.equal(result.ok, true);
  assert.equal(result.messages.length, 2);
  assert.deepEqual(result.messages[0], {
    id: '1001',
    threadId: '111',
    sender: 'alice',
    text: 'hi there',
    at: 1790000000000,
    inbound: true,
    followsMe: false,
  });
  assert.equal(result.counts.inbound, 1);
  assert.equal(result.counts.outbound, 1);
  // The scan output must satisfy the strict planner input as-is.
  assert.notEqual(dmReply.readMessages(result.messages), null);
});

test('scanThreads fails closed on a group or unproven thread shape', () => {
  const result = scanThreads({ threads: [thread({ isGroup: true })] });
  assert.equal(result.ok, true);
  assert.equal(result.messages.length, 0);
  assert.equal(result.counts.threadsSkippedGroup, 1);
  assert.equal(result.counts.messagesDropped, 1);
  // isGroup left undefined is not a proven 1:1 either.
  const unproven = scanThreads({
    threads: [thread({ isGroup: undefined, partner: 'alice' })],
  });
  assert.equal(unproven.messages.length, 0);
  assert.equal(unproven.counts.threadsSkippedGroup, 1);
});

test('scanThreads skips a thread without a usable partner handle', () => {
  const result = scanThreads({ threads: [thread({ partner: 'not a handle!' })] });
  assert.equal(result.messages.length, 0);
  assert.equal(result.counts.threadsSkippedSender, 1);
  assert.equal(result.counts.messagesDropped, 1);
});

test('scanThreads skips a thread without a usable id and keeps the rest', () => {
  const result = scanThreads({
    threads: [thread({ id: 'abc' }), thread()],
  });
  assert.equal(result.messages.length, 1);
  assert.equal(result.counts.threadsSkippedShape, 1);
  assert.equal(result.counts.messagesDropped, 1);
});

test('scanThreads drops junk messages one by one and reports them', () => {
  const result = scanThreads({
    threads: [
      thread({
        messages: [
          { id: 'nope', text: 'x', at: 1790000000000, inbound: true }, // bad id
          { id: '1002', text: '   ', at: 1790000000000, inbound: true }, // empty text
          { id: '1003', text: 'x', at: 'yesterday', inbound: true }, // no absolute time
          { id: '1004', text: 'x', at: 1790000000000, inbound: 'yes' }, // unproven direction
          { id: '1005', text: 'real message', at: 1790000000000, inbound: true },
        ],
      }),
    ],
  });
  assert.equal(result.messages.length, 1);
  assert.equal(result.messages[0].id, '1005');
  assert.equal(result.counts.skippedNoId, 1);
  assert.equal(result.counts.skippedBadText, 1);
  assert.equal(result.counts.skippedBadTime, 1);
  assert.equal(result.counts.skippedBadDirection, 1);
  assert.equal(result.problems.length, 4);
  assert.deepEqual(
    result.problems.map((p) => p.reason),
    [
      'message-id-missing',
      'message-text-missing',
      'message-time-missing',
      'message-direction-unknown',
    ]
  );
});

test('scanThreads never invents a timestamp for a relative-only bubble', () => {
  const result = scanThreads({
    threads: [
      thread({ messages: [{ id: '1001', text: '2m', inbound: true }] }),
    ],
  });
  assert.equal(result.messages.length, 0);
  assert.equal(result.counts.skippedBadTime, 1);
});

test('scanThreads dedupes message ids across threads and inside one thread', () => {
  const result = scanThreads({
    threads: [
      thread(),
      thread({ id: '112', messages: [{ id: '1001', text: 'dup', at: 1790000000000, inbound: true }] }),
    ],
  });
  assert.equal(result.messages.length, 1);
  assert.equal(result.counts.duplicates, 1);
});

test('scanThreads trims text and caps it at the planner limit', () => {
  const long = 'a'.repeat(6000);
  const result = scanThreads({
    threads: [thread({ messages: [{ id: '1001', text: long, at: 1790000000000, inbound: true }] })],
  });
  assert.equal(result.messages[0].text.length, 5000);
});

test('scanThreads truncates at the message cap and reports it', () => {
  const messages = [];
  for (let i = 0; i < MAX_MESSAGES + 10; i += 1) {
    messages.push({ id: String(1000 + i), text: 'm' + i, at: 1790000000000 + i, inbound: true });
  }
  const result = scanThreads({ threads: [thread({ messages })] });
  assert.equal(result.messages.length, MAX_MESSAGES);
  assert.equal(result.counts.truncated, 10);
  assert.equal(result.counts.kept, MAX_MESSAGES);
});

test('scanThreads refuses a missing, oversized or non-array thread list', () => {
  for (const input of [undefined, null, {}, { threads: 'nope' }, { threads: new Array(MAX_THREADS + 1).fill(null) }]) {
    const result = scanThreads(input);
    assert.equal(result.ok, false);
    assert.equal(result.reason, INVALID_INPUT);
    assert.deepEqual(result.messages, []);
  }
});

test('scanThreads survives hostile getters without throwing', () => {
  const hostile = {
    get id() {
      throw new Error('nope');
    },
    get messages() {
      throw new Error('nope');
    },
  };
  const hostileEntry = {
    get id() {
      throw new Error('nope');
    },
  };
  const result = scanThreads({ threads: [hostile, thread({ messages: [hostileEntry] })] });
  assert.equal(result.ok, true);
  assert.equal(result.messages.length, 0);
  assert.ok(result.counts.threadsSkippedShape >= 1);
  assert.equal(result.counts.skippedNoId, 1);
});

test('scanThreads counts a scan that found nothing as ok-but-empty', () => {
  const result = scanThreads({ threads: [] });
  assert.equal(result.ok, true);
  assert.deepEqual(result.messages, []);
  assert.equal(result.counts.scanned, 0);
});
