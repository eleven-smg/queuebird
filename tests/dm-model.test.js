'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const model = require('../extension/dashboard/dm-model.js');

const NOW = 1_800_000_000_000;

function scanMessage(overrides) {
  return {
    id: '1001',
    threadId: '900',
    sender: 'alice',
    text: 'hello there',
    at: NOW - 5 * 60 * 1000,
    inbound: true,
    ...overrides,
  };
}

test('storeKey scopes to lowercase handle and refuses junk', () => {
  assert.equal(model.storeKey('@WinnieGoonX'), 'dm:winniegoonx');
  assert.equal(model.storeKey(''), null);
  assert.equal(model.storeKey('bad handle'), null);
  assert.equal(model.storeKey(null), null);
});

test('readState: missing is empty with defaults, corrupt is refused', () => {
  const missing = model.readState(null, 'me');
  assert.equal(missing.ok, true);
  assert.equal(missing.reason, 'empty');
  assert.deepEqual(missing.state.rules, []);
  assert.equal(missing.state.settings.maxPerHour, 20);
  assert.equal(model.readState({ rules: 'nope' }, 'me').reason, model.CORRUPT);
  assert.equal(model.readState({ rules: [], settings: { maxPerHour: 99 } }, 'me').reason, model.CORRUPT);
  assert.equal(model.readState({ rules: [], log: { entries: 'x' } }, 'me').reason, model.CORRUPT);
  assert.equal(
    model.readState({ rules: [{ name: 'x', match: 'bogus', template: 'hi' }] }, 'me').reason,
    model.CORRUPT
  );
});

test('readState: valid record round-trips rules, settings and log', () => {
  const record = {
    version: 1,
    rules: [
      { id: 'greeting', name: 'Greeting', match: 'contains', keywords: ['hello'], sender: 'any', template: 'Hi {{sender}}!' },
    ],
    settings: { maxPerHour: 5, cooldownMin: 10, maxAgeHours: 12 },
    log: { version: 1, entries: [{ messageId: '1001', threadId: '900', sender: 'alice', ruleId: 'greeting', at: NOW }] },
  };
  const parsed = model.readState(record, 'me');
  assert.equal(parsed.ok, true);
  assert.equal(parsed.reason, 'ok');
  assert.equal(parsed.state.rules.length, 1);
  assert.equal(parsed.state.rules[0].id, 'greeting');
  assert.equal(parsed.state.settings.maxPerHour, 5);
  assert.equal(parsed.state.log.entries.length, 1);
});

test('parseScan: JSON array or {messages} accepted, junk refused', () => {
  const array = model.parseScan(JSON.stringify([scanMessage()]));
  assert.equal(array.ok, true);
  assert.equal(array.messages.length, 1);
  assert.equal(array.messages[0].followsMe, false);

  const wrapped = model.parseScan(JSON.stringify({ messages: [scanMessage({ followsMe: true })] }));
  assert.equal(wrapped.ok, true);
  assert.equal(wrapped.messages[0].followsMe, true);

  assert.equal(model.parseScan('not json').reason, model.INVALID_JSON);
  assert.equal(model.parseScan('{}').reason, model.INVALID_SCAN);
  assert.equal(model.parseScan('[]').reason, model.EMPTY_SCAN);
  assert.equal(model.parseScan(JSON.stringify([{ id: 'x' }])).reason, model.INVALID_SCAN);
  assert.equal(model.parseScan(null).reason, model.INVALID_JSON);
});

test('parseScan: missing followsMe fails closed for follows-me rules', () => {
  const state = model.readState(
    {
      rules: [
        { name: 'Followers', match: 'any', sender: 'follows-me', template: 'Thanks!' },
      ],
    },
    'me'
  ).state;
  const scan = model.parseScan(JSON.stringify([scanMessage()]));
  assert.equal(scan.ok, true);
  const result = model.dryRun(state, scan.messages, NOW, '10:30');
  assert.equal(result.ok, true);
  assert.equal(result.plan.length, 0);
  assert.equal(result.counts.noRule, 1);
});

test('dryRun: answers an incoming message with the automated label and touches nothing', () => {
  const state = model.readState(
    {
      rules: [
        { name: 'Greeting', match: 'contains', keywords: ['hello'], template: 'Hi {{sender}}, thanks!' },
      ],
      settings: { maxPerHour: 10, cooldownMin: 30, maxAgeHours: 24 },
    },
    'me'
  ).state;
  const before = JSON.stringify(state);
  const scan = model.parseScan(JSON.stringify([scanMessage()]));
  const result = model.dryRun(state, scan.messages, NOW, '10:30');
  assert.equal(result.ok, true);
  assert.equal(result.plan.length, 1);
  assert.equal(result.plan[0].text, 'Hi alice, thanks!\n\n(Automated reply)');
  assert.equal(JSON.stringify(state), before);
});

test('dryRun: settings map to cooldown and age limits', () => {
  const state = model.readState(
    {
      rules: [{ name: 'Greeting', match: 'contains', keywords: ['hello'], template: 'Hi' }],
      settings: { maxPerHour: 10, cooldownMin: 0, maxAgeHours: 1 },
    },
    'me'
  ).state;
  const stale = model.dryRun(
    state,
    [scanMessage({ at: NOW - 2 * 60 * 60 * 1000 })],
    NOW,
    ''
  );
  assert.equal(stale.plan.length, 0);
  assert.equal(stale.counts.stale, 1);
});

test('summarize, keywordText, senderText and logRows describe the state', () => {
  const state = model.readState(
    {
      rules: [
        { name: 'A', match: 'contains', keywords: ['price', 'cost'], template: 'Hi' },
        { name: 'B', match: 'any', sender: 'follows-me', template: 'Thanks', enabled: false },
      ],
      log: {
        version: 1,
        entries: [
          { messageId: '1001', threadId: '900', sender: 'alice', ruleId: 'a', at: NOW - 1000 },
          { messageId: '1002', threadId: '901', sender: 'bob', ruleId: 'a', at: NOW },
        ],
      },
    },
    'me'
  ).state;
  assert.deepEqual(model.summarize(state), { rules: 2, enabled: 1, logged: 2 });
  assert.equal(model.keywordText(state.rules[0]), 'has price, cost');
  assert.equal(model.keywordText({ match: 'equals', keywords: ['hi'] }), '= hi');
  assert.equal(model.keywordText({ match: 'any' }), 'any message');
  assert.equal(model.senderText(state.rules[0]), 'anyone');
  assert.equal(model.senderText(state.rules[1]), 'people I follow back');
  const rows = model.logRows(state);
  assert.equal(rows[0].messageId, '1002');
  assert.equal(rows[1].messageId, '1001');
  assert.deepEqual(model.logRows({ log: { entries: 'x' } }), []);
});

test('readState and helpers survive hostile values', () => {
  const hostile = {
    get rules() {
      throw new Error('boom');
    },
  };
  assert.equal(model.readState(hostile, 'me').reason, model.CORRUPT);
  assert.deepEqual(model.summarize(null), { rules: 0, enabled: 0, logged: 0 });
  assert.equal(model.dryRun(null, [], NOW, '').plan.length, 0);
});

test('readState refuses an explicit version other than 1', () => {
  assert.equal(model.readState({ version: 2, rules: [] }, 'me').reason, model.CORRUPT);
  assert.equal(model.readState({ version: 1, rules: [] }, 'me').ok, true);
});
