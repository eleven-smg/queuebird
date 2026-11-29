'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  planComposerInsert,
  verifyComposerContent,
  verifyScheduledInstant,
  createPublishGuard,
  buildPublishPreview,
  OUTCOMES,
} = require('../core/composer.js');

const LINK = 'https://x.com/alice/status/1234567890';
const AT = 1764431400000;

function previewInput(extra) {
  return {
    text: 'A video worth keeping',
    link: LINK,
    at: AT,
    handle: '@Alice',
    timezone: 'Africa/Lagos',
    ...extra,
  };
}

test('an empty composer gets the text exactly once', () => {
  for (const draft of ['', '   ', '\n\t']) {
    const result = planComposerInsert({ draft, text: 'hello' });
    assert.equal(result.ok, true, JSON.stringify(draft));
    assert.equal(result.action, 'insert');
    assert.equal(result.text, 'hello');
  }
});

test('a composer that already holds exactly the text is a no-op', () => {
  const result = planComposerInsert({ draft: 'hello', text: 'hello' });

  assert.equal(result.ok, true);
  assert.equal(result.action, 'none');
  assert.equal(result.reason, 'already-present');
  assert.equal(result.text, 'hello');
});

test('an existing draft aborts and is returned untouched', () => {
  for (const draft of ['my own draft', 'hello world', 'hellohello']) {
    const result = planComposerInsert({ draft, text: 'hello' });
    assert.equal(result.ok, false, draft);
    assert.equal(result.action, 'abort');
    assert.equal(result.reason, 'draft-present');
    assert.equal(result.text, draft);
  }
});

test('planComposerInsert validates text and draft', () => {
  assert.equal(planComposerInsert({ draft: '', text: '' }).reason, 'invalid-text');
  assert.equal(planComposerInsert({ draft: '', text: '   ' }).reason, 'invalid-text');
  assert.equal(planComposerInsert({ draft: '', text: 'a'.repeat(10001) }).reason, 'invalid-text');
  assert.equal(planComposerInsert({ draft: '', text: 'a\u0000b' }).reason, 'invalid-text');
  assert.equal(planComposerInsert({ draft: null, text: 'hello' }).reason, 'invalid-draft');
  assert.equal(planComposerInsert({ draft: 5, text: 'hello' }).reason, 'invalid-draft');
  assert.equal(
    planComposerInsert({ draft: 'a'.repeat(10001), text: 'hello' }).reason,
    'invalid-draft'
  );
});

test('planComposerInsert fails closed on hostile input', () => {
  assert.equal(planComposerInsert(null).reason, 'invalid-input');
  assert.equal(planComposerInsert([]).reason, 'invalid-input');
  assert.equal(
    planComposerInsert({
      get text() {
        throw new Error('nope');
      },
      draft: '',
    }).reason,
    'invalid-input'
  );
});

test('planComposerInsert never mutates its input', () => {
  const input = { draft: '', text: 'hello' };
  planComposerInsert(input);
  assert.deepEqual(input, { draft: '', text: 'hello' });
});

test('composer verification matches only exact content', () => {
  assert.deepEqual(verifyComposerContent('hello', 'hello'), {
    ok: true,
    reason: 'match',
    occurrences: 1,
  });

  assert.deepEqual(verifyComposerContent('hello world', 'hello'), {
    ok: false,
    reason: 'mismatch',
    occurrences: 1,
  });

  assert.deepEqual(verifyComposerContent('', 'hello'), {
    ok: false,
    reason: 'mismatch',
    occurrences: 0,
  });
});

test('a duplicated insert is reported as duplicated, not a mismatch', () => {
  const result = verifyComposerContent('hellohello', 'hello');

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'duplicated');
  assert.equal(result.occurrences, 2);

  const spaced = verifyComposerContent('hello\nhello', 'hello');
  assert.equal(spaced.reason, 'duplicated');
  assert.equal(spaced.occurrences, 2);
});

test('composer verification counts non-overlapping occurrences', () => {
  const result = verifyComposerContent('aaaa', 'aa');
  assert.equal(result.reason, 'duplicated');
  assert.equal(result.occurrences, 2);
});

test('composer verification validates its inputs', () => {
  assert.equal(verifyComposerContent('hello', '').reason, 'invalid-text');
  assert.equal(verifyComposerContent(null, 'hello').reason, 'invalid-draft');
  assert.equal(verifyComposerContent('hello', 'a'.repeat(10001)).reason, 'invalid-text');
});

test('a matching scheduled instant verifies', () => {
  const result = verifyScheduledInstant({ selected: AT, intended: AT });

  assert.equal(result.ok, true);
  assert.equal(result.reason, 'match');
  assert.equal(result.deltaMs, 0);
});

test('a mismatched instant reports the signed delta', () => {
  const result = verifyScheduledInstant({ selected: AT + 3600000, intended: AT });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'instant-mismatch');
  assert.equal(result.deltaMs, 3600000);

  const early = verifyScheduledInstant({ selected: AT - 500, intended: AT });
  assert.equal(early.deltaMs, -500);
});

test('instant verification rejects invalid epochs', () => {
  assert.equal(verifyScheduledInstant(null).reason, 'invalid-input');
  assert.equal(verifyScheduledInstant({ selected: AT }).reason, 'invalid-at');
  assert.equal(verifyScheduledInstant({ selected: -1, intended: AT }).reason, 'invalid-at');
  assert.equal(verifyScheduledInstant({ selected: 1.5, intended: AT }).reason, 'invalid-at');
  assert.equal(
    verifyScheduledInstant({ selected: AT, intended: Number.MAX_SAFE_INTEGER + 1 }).reason,
    'invalid-at'
  );
});

test('the publish guard allows exactly one claim at a time', () => {
  const guard = createPublishGuard();
  const first = guard.claim();

  assert.equal(first.ok, true);
  assert.equal(guard.claim().reason, 'in-flight');
  assert.deepEqual(guard.status(), { state: 'in-flight', attempts: 1 });
});

test('a run that provably did not submit may retry', () => {
  const guard = createPublishGuard();
  const first = guard.claim();

  assert.equal(guard.resolve(first.token, 'not-submitted').ok, true);
  assert.deepEqual(guard.status(), { state: 'idle', attempts: 1 });

  const second = guard.claim();
  assert.equal(second.ok, true);
  assert.equal(second.token, 2);
  assert.deepEqual(guard.status(), { state: 'in-flight', attempts: 2 });
});

test('a submitted run locks the guard for good', () => {
  for (const outcome of ['submitted', 'unknown']) {
    const guard = createPublishGuard();
    const first = guard.claim();
    assert.equal(guard.resolve(first.token, outcome).ok, true, outcome);

    assert.equal(guard.status().state, 'locked');
    assert.equal(guard.claim().reason, 'locked');
    assert.equal(guard.claim().reason, 'locked');
  }
});

test('the guard rejects a stale or unknown token', () => {
  const guard = createPublishGuard();
  const first = guard.claim();
  guard.resolve(first.token, 'not-submitted');

  assert.equal(guard.resolve(first.token, 'submitted').reason, 'no-attempt');
  assert.equal(guard.resolve(99, 'submitted').reason, 'no-attempt');
  assert.equal(guard.resolve(0, 'submitted').reason, 'invalid-token');
  assert.equal(guard.resolve(first.token, 'maybe').reason, 'invalid-outcome');
  assert.equal(guard.status().state, 'idle');
});

test('the guard cannot resolve without an attempt', () => {
  const guard = createPublishGuard();
  assert.equal(guard.resolve(1, 'submitted').reason, 'no-attempt');
  assert.deepEqual(guard.status(), { state: 'idle', attempts: 0 });
});

test('the exported outcomes are frozen', () => {
  assert.deepEqual([...OUTCOMES], ['not-submitted', 'submitted', 'unknown']);
  assert.equal(Object.isFrozen(OUTCOMES), true);
});

test('a preview defaults to dry-run and normalises the handle', () => {
  const result = buildPublishPreview(previewInput());

  assert.equal(result.ok, true, result.reason);
  assert.equal(result.preview.action, 'preview');
  assert.equal(result.preview.dryRun, true);
  assert.equal(result.preview.handle, 'alice');
  assert.equal(result.preview.timezone, 'Africa/Lagos');
  assert.equal(Object.isFrozen(result.preview), true);
});

test('a live preview is the same payload with publish as the action', () => {
  const dry = buildPublishPreview(previewInput()).preview;
  const live = buildPublishPreview(previewInput({ dryRun: false })).preview;

  assert.equal(live.action, 'publish');
  assert.equal(live.dryRun, false);
  assert.deepEqual(
    { ...live, action: dry.action, dryRun: dry.dryRun },
    dry
  );
});

test('a preview rejects an empty or control-laden text', () => {
  for (const text of ['', '   ', 'a\u0000b', 'a'.repeat(10001), null]) {
    assert.equal(buildPublishPreview(previewInput({ text })).reason, 'invalid-text', String(text));
  }
});

test('a preview accepts only an absolute http(s) link', () => {
  for (const link of ['', 'x.com/alice/status/1', 'ftp://x.com/a', 'https://x.com/a b', null]) {
    assert.equal(buildPublishPreview(previewInput({ link })).reason, 'invalid-link', String(link));
  }
  assert.equal(
    buildPublishPreview(previewInput({ link: 'http://localhost/status/1' })).ok,
    true
  );
});

test('a preview rejects an invalid instant, handle, timezone or dryRun', () => {
  assert.equal(buildPublishPreview(previewInput({ at: -1 })).reason, 'invalid-at');
  assert.equal(buildPublishPreview(previewInput({ at: 1.5 })).reason, 'invalid-at');
  assert.equal(buildPublishPreview(previewInput({ handle: 'not a handle' })).reason, 'invalid-handle');
  assert.equal(buildPublishPreview(previewInput({ handle: '' })).reason, 'invalid-handle');
  assert.equal(buildPublishPreview(previewInput({ timezone: '' })).reason, 'invalid-timezone');
  assert.equal(buildPublishPreview(previewInput({ timezone: '   ' })).reason, 'invalid-timezone');
  assert.equal(buildPublishPreview(previewInput({ dryRun: 'true' })).reason, 'invalid-dry-run');
  assert.equal(buildPublishPreview(null).reason, 'invalid-input');
});

test('a preview fails closed on hostile getters', () => {
  const input = previewInput();
  Object.defineProperty(input, 'text', {
    get() {
      throw new Error('nope');
    },
  });

  assert.equal(buildPublishPreview(input).reason, 'invalid-input');
});
