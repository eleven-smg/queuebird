'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const dm = require('../core/dm-reply.js');

const NOW = 1_800_000_000_000;
const MINUTE = 60 * 1000;

const rules = [
  {
    name: 'Greeting',
    match: 'contains',
    keywords: ['hello', 'hi'],
    sender: 'any',
    template: 'Hi {{sender}}, thanks for the message.',
  },
];

function message(overrides) {
  return {
    id: '1001',
    threadId: '900',
    sender: 'alice',
    text: 'hello there',
    at: NOW - 5 * MINUTE,
    inbound: true,
    ...overrides,
  };
}

test('decideReplies: answers one incoming message and labels the reply', () => {
  const result = dm.decideReplies({
    messages: [message()],
    rules,
    log: dm.emptyLog(),
    now: NOW,
  });
  assert.equal(result.ok, true);
  assert.equal(result.plan.length, 1);
  assert.equal(result.plan[0].messageId, '1001');
  assert.equal(result.plan[0].threadId, '900');
  assert.equal(result.plan[0].ruleId, 'greeting');
  assert.equal(result.plan[0].text, 'Hi alice, thanks for the message.\n\n(Automated reply)');
  assert.equal(result.counts.planned, 1);
  assert.equal(result.reason, 'ok');
});

test('decideReplies: never answers its own outbound message', () => {
  const result = dm.decideReplies({
    messages: [message({ inbound: false })],
    rules,
    log: dm.emptyLog(),
    now: NOW,
  });
  assert.equal(result.ok, true);
  assert.equal(result.plan.length, 0);
  assert.equal(result.counts.outbound, 1);
  assert.equal(result.reason, 'no-inbound');
});

test('decideReplies: only the newest inbound message per thread is eligible', () => {
  const result = dm.decideReplies({
    messages: [
      message({ id: '1001', at: NOW - 30 * MINUTE }),
      message({ id: '1002', at: NOW - 5 * MINUTE }),
    ],
    rules,
    log: dm.emptyLog(),
    now: NOW,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.plan.map((item) => item.messageId), ['1002']);
  assert.equal(result.counts.superseded, 1);
});

test('decideReplies: never answers the same message twice', () => {
  const log = {
    version: 1,
    entries: [{ messageId: '1001', threadId: '900', sender: 'alice', ruleId: 'greeting', at: NOW - 2 * MINUTE }],
  };
  const result = dm.decideReplies({
    messages: [message()],
    rules,
    log,
    now: NOW,
  });
  assert.equal(result.plan.length, 0);
  assert.equal(result.counts.alreadyReplied, 1);
  assert.equal(result.reason, 'already-replied');
});

test('decideReplies: a thread cooldown blocks a second answer in the window', () => {
  const log = {
    version: 1,
    entries: [{ messageId: '0999', threadId: '900', sender: 'alice', ruleId: 'greeting', at: NOW - 10 * MINUTE }],
  };
  const blocked = dm.decideReplies({
    messages: [message({ id: '1001' })],
    rules,
    log,
    now: NOW,
    cooldownMs: 30 * MINUTE,
  });
  assert.equal(blocked.plan.length, 0);
  assert.equal(blocked.counts.cooldown, 1);
  assert.equal(blocked.reason, 'cooldown');

  const allowed = dm.decideReplies({
    messages: [message({ id: '1001' })],
    rules,
    log,
    now: NOW,
    cooldownMs: 5 * MINUTE,
  });
  assert.equal(allowed.plan.length, 1);
});

test('decideReplies: the hourly cap counts earlier replies and stops at the limit', () => {
  const entries = [];
  for (let index = 0; index < 3; index += 1) {
    entries.push({
      messageId: String(2000 + index),
      threadId: String(800 + index),
      sender: 'bob',
      ruleId: 'greeting',
      at: NOW - (10 + index) * MINUTE,
    });
  }
  const log = { version: 1, entries };
  const messages = [
    message({ id: '1001', threadId: '901', sender: 'alice' }),
    message({ id: '1002', threadId: '902', sender: 'carol' }),
  ];
  const result = dm.decideReplies({ messages, rules, log, now: NOW, maxPerHour: 4 });
  assert.equal(result.ok, true);
  assert.equal(result.plan.length, 1);
  assert.equal(result.counts.overCap, 1);
  assert.equal(dm.repliesLastHour(log, NOW), 3);
});

test('decideReplies: old messages and unmatched text are left alone', () => {
  const stale = dm.decideReplies({
    messages: [message({ at: NOW - 48 * 60 * MINUTE })],
    rules,
    log: dm.emptyLog(),
    now: NOW,
  });
  assert.equal(stale.plan.length, 0);
  assert.equal(stale.counts.stale, 1);

  const noRule = dm.decideReplies({
    messages: [message({ text: 'unrelated question' })],
    rules,
    log: dm.emptyLog(),
    now: NOW,
  });
  assert.equal(noRule.plan.length, 0);
  assert.equal(noRule.counts.noRule, 1);
  assert.equal(noRule.reason, 'no-rule');
});

test('decideReplies: a follows-me rule needs positive evidence', () => {
  const followers = [
    {
      name: 'Followers',
      match: 'any',
      sender: 'follows-me',
      template: 'Thanks for following.',
    },
  ];
  const unknown = dm.decideReplies({
    messages: [message({ followsMe: false })],
    rules: followers,
    log: dm.emptyLog(),
    now: NOW,
  });
  assert.equal(unknown.plan.length, 0);

  const known = dm.decideReplies({
    messages: [message({ followsMe: true })],
    rules: followers,
    log: dm.emptyLog(),
    now: NOW,
  });
  assert.equal(known.plan.length, 1);
});

test('decideReplies: invalid input and a corrupt log fail closed', () => {
  const base = { messages: [message()], rules, log: dm.emptyLog(), now: NOW };
  assert.equal(dm.decideReplies(null).reason, 'invalid-input');
  assert.equal(dm.decideReplies({ ...base, messages: 'nope' }).reason, 'invalid-messages');
  assert.equal(
    dm.decideReplies({ ...base, messages: [message({ inbound: 'yes' })] }).reason,
    'invalid-messages'
  );
  assert.equal(dm.decideReplies({ ...base, log: { entries: 'nope' } }).reason, 'invalid-log');
  assert.equal(dm.decideReplies({ ...base, now: 0 }).reason, 'invalid-now');
  assert.equal(dm.decideReplies({ ...base, maxPerHour: 99 }).reason, 'invalid-cap');
  assert.equal(dm.decideReplies({ ...base, cooldownMs: -1 }).reason, 'invalid-cooldown');
  assert.equal(dm.decideReplies({ ...base, maxAgeMs: 1 }).reason, 'invalid-age');
  assert.equal(dm.decideReplies({ ...base, rules: [{ name: 'x' }] }).reason, 'invalid-match');
});

test('appendReplies: records once, ignores duplicates and keeps the log bounded', () => {
  const plan = [{ messageId: '1001', threadId: '900', sender: 'alice', ruleId: 'greeting' }];
  const first = dm.appendReplies(dm.emptyLog(), plan, NOW);
  assert.equal(first.entries.length, 1);
  assert.equal(first.entries[0].at, NOW);
  assert.equal(first.entries[0].sender, 'alice');

  const second = dm.appendReplies(first, plan, NOW + MINUTE);
  assert.equal(second.entries.length, 1);

  let log = dm.emptyLog();
  for (let index = 0; index < dm.MAX_LOG + 5; index += 1) {
    log = dm.appendReplies(
      log,
      [{ messageId: String(3000 + index), threadId: '900', sender: 'bob', ruleId: 'greeting' }],
      NOW + index
    );
  }
  assert.equal(log.entries.length, dm.MAX_LOG);
  assert.equal(log.entries[log.entries.length - 1].messageId, String(3000 + dm.MAX_LOG + 4));
});

test('appendReplies: rejects bad plans without throwing', () => {
  assert.equal(dm.appendReplies(dm.emptyLog(), 'nope', NOW), null);
  assert.equal(dm.appendReplies(dm.emptyLog(), [{ messageId: 'x' }], NOW), null);
  assert.equal(dm.appendReplies(dm.emptyLog(), [], 0), null);
  assert.equal(dm.appendReplies({ entries: 'bad' }, [], NOW), null);
});
