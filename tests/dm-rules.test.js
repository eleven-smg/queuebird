'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../core/dm-rules.js');

function sample(overrides) {
  return {
    name: 'Pricing question',
    match: 'contains',
    keywords: ['price', 'cost'],
    sender: 'any',
    template: 'Hi {{sender}}, thanks for asking. We will reply soon.',
    ...overrides,
  };
}

test('parseRules: empty and missing values produce an empty list', () => {
  assert.deepEqual(rules.parseRules(undefined), { ok: true, rules: [], reason: 'ok' });
  assert.deepEqual(rules.parseRules(null), { ok: true, rules: [], reason: 'ok' });
  assert.deepEqual(rules.parseRules([]), { ok: true, rules: [], reason: 'ok' });
});

test('parseRules: valid rule gets defaults and a stable id', () => {
  const parsed = rules.parseRules([sample({ id: undefined })]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.rules.length, 1);
  const rule = parsed.rules[0];
  assert.equal(rule.id, 'pricing-question');
  assert.equal(rule.enabled, true);
  assert.equal(rule.sender, 'any');
  assert.deepEqual(rule.keywords, ['price', 'cost']);
});

test('parseRules: any-match rule needs no keywords', () => {
  const parsed = rules.parseRules([sample({ match: 'any', keywords: undefined })]);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.rules[0].keywords, []);
});

test('parseRules: each bad field names itself', () => {
  const cases = [
    [{ name: '' }, 'invalid-name'],
    [{ match: 'regex' }, 'invalid-match'],
    [{ keywords: [] }, 'invalid-keywords'],
    [{ keywords: ['x'.repeat(61)] }, 'invalid-keywords'],
    [{ keywords: ['ok', 5] }, 'invalid-keywords'],
    [{ sender: 'followers' }, 'invalid-sender'],
    [{ template: '' }, 'invalid-template'],
    [{ template: 'Hi {{snder}}' }, 'invalid-template'],
    [{ template: 'x'.repeat(401) }, 'invalid-template'],
  ];
  for (const [overrides, reason] of cases) {
    const parsed = rules.parseRules([sample(overrides)]);
    assert.equal(parsed.ok, false, JSON.stringify(overrides));
    assert.equal(parsed.reason, reason);
  }
});

test('parseRules: duplicate names and more than ten rules are refused', () => {
  const dup = rules.parseRules([
    sample({ name: 'Same' }),
    sample({ name: 'same' }),
  ]);
  assert.equal(dup.ok, false);
  assert.equal(dup.reason, 'duplicate');

  const many = [];
  for (let index = 0; index < 11; index += 1) {
    many.push(sample({ name: 'Rule ' + index }));
  }
  const overflow = rules.parseRules(many);
  assert.equal(overflow.ok, false);
  assert.equal(overflow.reason, 'too-many-rules');
});

test('parseRules: hostile getters fail closed without throwing', () => {
  const hostile = {
    get name() {
      throw new Error('boom');
    },
  };
  const parsed = rules.parseRules([hostile]);
  assert.equal(parsed.ok, false);
  assert.equal(parsed.reason, 'invalid-rule');
});

test('addRule / updateRule / removeRule / moveRule keep the set valid', () => {
  let set = [];
  const added = rules.addRule(set, sample({ name: 'First' }));
  assert.equal(added.ok, true);
  set = added.rules;
  const added2 = rules.addRule(set, sample({ name: 'Second', match: 'equals', keywords: ['hi'] }));
  assert.equal(added2.ok, true);
  set = added2.rules;
  assert.equal(rules.addRule(set, sample({ name: 'first' })).reason, 'duplicate');

  const updated = rules.updateRule(set, 'first', { enabled: false, template: 'Hello {{sender}}' });
  assert.equal(updated.ok, true);
  assert.equal(updated.rules[0].enabled, false);
  assert.equal(updated.rules[0].template, 'Hello {{sender}}');

  const bad = rules.updateRule(set, 'first', { template: 'x {{bogus}}' });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'invalid-template');
  assert.deepEqual(bad.rules, set);

  const moved = rules.moveRule(set, 'second', -1);
  assert.equal(moved.ok, true);
  assert.equal(moved.rules[0].id, 'second');
  assert.equal(moved.moved, true);
  assert.equal(rules.moveRule(set, 'first', -1).moved, false);

  const removed = rules.removeRule(set, 'first');
  assert.equal(removed.ok, true);
  assert.equal(removed.removed, true);
  assert.equal(removed.rules.length, 1);
  assert.equal(rules.removeRule(set, 'nope').removed, false);
});

test('ruleMatches: any, contains, equals and the follows-me gate', () => {
  const any = { enabled: true, match: 'any', keywords: [], sender: 'any' };
  const contains = {
    enabled: true,
    match: 'contains',
    keywords: ['Price'],
    sender: 'any',
  };
  const equals = {
    enabled: true,
    match: 'equals',
    keywords: ['Hi there'],
    sender: 'any',
  };
  const followers = {
    enabled: true,
    match: 'any',
    keywords: [],
    sender: 'follows-me',
  };
  const off = { enabled: false, match: 'any', keywords: [], sender: 'any' };

  assert.equal(rules.ruleMatches(any, { text: 'anything' }), true);
  assert.equal(rules.ruleMatches(contains, { text: 'what is the PRICE?' }), true);
  assert.equal(rules.ruleMatches(contains, { text: 'hello' }), false);
  assert.equal(rules.ruleMatches(equals, { text: '  hi   there ' }), true);
  assert.equal(rules.ruleMatches(equals, { text: 'hi there friend' }), false);
  assert.equal(rules.ruleMatches(followers, { text: 'x', followsMe: true }), true);
  assert.equal(rules.ruleMatches(followers, { text: 'x', followsMe: false }), false);
  assert.equal(rules.ruleMatches(followers, { text: 'x' }), false);
  assert.equal(rules.ruleMatches(off, { text: 'x' }), false);
  assert.equal(rules.ruleMatches(null, { text: 'x' }), false);
});

test('findRule: first enabled match in list order wins', () => {
  const set = [
    sample({ name: 'General', match: 'any', keywords: undefined }),
    sample({ name: 'Price', match: 'contains', keywords: ['price'] }),
  ];
  assert.equal(rules.findRule(set, { text: 'price?' }).name, 'General');
  const disabled = [
    sample({ name: 'General', match: 'any', keywords: undefined, enabled: false }),
    sample({ name: 'Price', match: 'contains', keywords: ['price'] }),
  ];
  assert.equal(rules.findRule(disabled, { text: 'price?' }).name, 'Price');
  assert.equal(rules.findRule(disabled, { text: 'hello' }), null);
});

test('renderTemplate: fills placeholders and always adds the automated label', () => {
  const text = rules.renderTemplate('Hi @{{sender}}, thanks! Seen {{time}}.', {
    sender: '@Alice',
    time: '10:30',
  });
  assert.equal(text, 'Hi @Alice, thanks! Seen 10:30.\n\n(Automated reply)');
  assert.equal(rules.hasAutomatedLabel(text), true);

  const already = rules.renderTemplate('Hi {{sender}} — this is an automated reply.', {
    sender: 'bob',
    time: '',
  });
  assert.equal(already, 'Hi bob — this is an automated reply.');
  assert.equal(rules.ensureAutomatedLabel(already), already);

  assert.equal(rules.renderTemplate('bad {{x}}', {}), null);
  assert.equal(rules.ensureAutomatedLabel(''), rules.AUTOMATED_LABEL);
});

test('ensureAutomatedLabel: idempotent and recognises common labels', () => {
  const once = rules.ensureAutomatedLabel('Thanks for the message');
  assert.equal(once, 'Thanks for the message\n\n(Automated reply)');
  assert.equal(rules.ensureAutomatedLabel(once), once);
  assert.equal(rules.hasAutomatedLabel('Auto-reply: we got it'), true);
  assert.equal(rules.hasAutomatedLabel('Thanks!'), false);
});
