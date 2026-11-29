'use strict';

/**
 * Composer and publish reliability.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 * Contract: core/README.md ("core/composer.js" - issue #96).
 *
 * Earlier live tests duplicated inserted text in the X composer, and the native
 * schedule picker's selected instant was never verified. This module is the
 * decision layer for both, plus the one-shot latch that stops a failed run from
 * posting twice:
 *
 *   - `planComposerInsert` never appends. An empty editor gets the text, an
 *     editor that already holds exactly the text is a no-op, and any other draft
 *     aborts so a user's work is preserved.
 *   - `verifyComposerContent` is the post-insert check. It reports a duplicate
 *     separately from a plain mismatch.
 *   - `verifyScheduledInstant` compares the picker's epoch value with the
 *     intended one.
 *   - `createPublishGuard` allows one claim at a time and locks for good once a
 *     run may have submitted. A run that provably did not submit may retry.
 *   - `buildPublishPreview` produces the exact object a live run would submit, so
 *     the dry-run preview cannot drift from the real payload.
 */

const OK = 'ok';
const INVALID_INPUT = 'invalid-input';
const INVALID_TEXT = 'invalid-text';
const INVALID_DRAFT = 'invalid-draft';
const INVALID_LINK = 'invalid-link';
const INVALID_AT = 'invalid-at';
const INVALID_HANDLE = 'invalid-handle';
const INVALID_TIMEZONE = 'invalid-timezone';
const INVALID_DRY_RUN = 'invalid-dry-run';
const INVALID_OUTCOME = 'invalid-outcome';
const INVALID_TOKEN = 'invalid-token';

const DRAFT_PRESENT = 'draft-present';
const ALREADY_PRESENT = 'already-present';
const MISMATCH = 'mismatch';
const DUPLICATED = 'duplicated';
const MATCH = 'match';
const INSTANT_MISMATCH = 'instant-mismatch';
const IN_FLIGHT = 'in-flight';
const LOCKED = 'locked';
const NO_ATTEMPT = 'no-attempt';
const UNKNOWN_TOKEN = 'unknown-token';

const INSERT = 'insert';
const NONE = 'none';
const ABORT = 'abort';

const MAX_TEXT = 10000;
const MAX_LINK = 2048;
const MAX_TIMEZONE = 64;
const HANDLE = /^[a-z0-9_]{1,15}$/;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

const OUTCOMES = Object.freeze(['not-submitted', 'submitted', 'unknown']);

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPlainObject(value) {
  if (!isRecord(value)) return false;
  try {
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  } catch (_) {
    return false;
  }
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return value;
}

function readText(value, max) {
  if (typeof value !== 'string') return null;
  if (value.length === 0 || value.length > max) return null;
  if (CONTROL.test(value)) return null;
  return value;
}

function readDraft(value) {
  if (typeof value !== 'string') return null;
  if (value.length > MAX_TEXT) return null;
  if (CONTROL.test(value)) return null;
  return value;
}

function isBlank(value) {
  return value.trim().length === 0;
}

function normalizeHandle(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const withoutAt = trimmed.startsWith('@') ? trimmed.slice(1) : trimmed;
  const lower = withoutAt.toLowerCase();
  return HANDLE.test(lower) ? lower : null;
}

function countOccurrences(haystack, needle) {
  if (needle.length === 0) return 0;
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

/**
 * Decides what to do with the composer.
 *
 * `{ ok, action, text, reason }` where `action` is `insert`, `none` or `abort`.
 * `text` is the text to write for `insert` and the untouched draft otherwise.
 * An empty editor is the only case that writes; anything else either already
 * holds the text or is a draft this module refuses to touch.
 */
function planComposerInsert(input) {
  if (!isPlainObject(input)) {
    return { ok: false, action: null, text: null, reason: INVALID_INPUT };
  }

  let rawDraft;
  let rawText;
  try {
    rawDraft = input.draft;
    rawText = input.text;
  } catch (_) {
    return { ok: false, action: null, text: null, reason: INVALID_INPUT };
  }

  const text = readText(rawText, MAX_TEXT);
  if (text === null || isBlank(text)) {
    return { ok: false, action: null, text: null, reason: INVALID_TEXT };
  }

  const draft = readDraft(rawDraft);
  if (draft === null) {
    return { ok: false, action: null, text: null, reason: INVALID_DRAFT };
  }

  if (isBlank(draft)) {
    return { ok: true, action: INSERT, text, reason: OK };
  }
  if (draft === text) {
    return { ok: true, action: NONE, text: draft, reason: ALREADY_PRESENT };
  }

  // A non-empty draft that is not exactly the text is the user's work. Do not
  // append, prepend or replace it: abort and leave it intact.
  return { ok: false, action: ABORT, text: draft, reason: DRAFT_PRESENT };
}

/**
 * Verifies the editor after insertion.
 *
 * `match` only for an exact match. A repeated expected string is `duplicated`
 * (the original live bug), anything else is `mismatch`.
 */
function verifyComposerContent(actual, expected) {
  const want = readText(expected, MAX_TEXT);
  if (want === null) return { ok: false, reason: INVALID_TEXT, occurrences: 0 };

  const got = readDraft(actual);
  if (got === null) return { ok: false, reason: INVALID_DRAFT, occurrences: 0 };

  if (got === want) return { ok: true, reason: MATCH, occurrences: 1 };

  const occurrences = countOccurrences(got, want);
  if (occurrences > 1) return { ok: false, reason: DUPLICATED, occurrences };
  return { ok: false, reason: MISMATCH, occurrences };
}

/**
 * Verifies the native picker's selected instant.
 *
 * Both values are epoch milliseconds. A difference is reported with its signed
 * delta so the UI can say "one hour off" instead of just "wrong".
 */
function verifyScheduledInstant(input) {
  if (!isPlainObject(input)) {
    return { ok: false, reason: INVALID_INPUT, deltaMs: null };
  }

  let selected;
  let intended;
  try {
    selected = input.selected;
    intended = input.intended;
  } catch (_) {
    return { ok: false, reason: INVALID_INPUT, deltaMs: null };
  }

  if (!Number.isSafeInteger(intended) || intended < 0) {
    return { ok: false, reason: INVALID_AT, deltaMs: null };
  }
  if (!Number.isSafeInteger(selected) || selected < 0) {
    return { ok: false, reason: INVALID_AT, deltaMs: null };
  }

  if (selected === intended) return { ok: true, reason: MATCH, deltaMs: 0 };
  return { ok: false, reason: INSTANT_MISMATCH, deltaMs: selected - intended };
}

/**
 * One-shot publish latch.
 *
 * A claim is exclusive: a second claim while one is in flight is `in-flight`,
 * and any claim after a run that may have submitted is `locked`. Only
 * `not-submitted` returns the guard to idle, because that is the only outcome
 * where retrying cannot double-post.
 */
function createPublishGuard() {
  let state = 'idle';
  let nextToken = 0;
  let attempts = 0;

  function claim() {
    if (state === LOCKED) return { ok: false, token: null, reason: LOCKED };
    if (state === IN_FLIGHT) return { ok: false, token: null, reason: IN_FLIGHT };

    nextToken += 1;
    attempts += 1;
    state = IN_FLIGHT;
    return { ok: true, token: nextToken, reason: OK };
  }

  function resolve(token, outcome) {
    if (!Number.isSafeInteger(token) || token < 1) {
      return { ok: false, reason: INVALID_TOKEN };
    }
    if (typeof outcome !== 'string' || !OUTCOMES.includes(outcome)) {
      return { ok: false, reason: INVALID_OUTCOME };
    }
    if (state !== IN_FLIGHT || token !== nextToken) {
      return { ok: false, reason: NO_ATTEMPT };
    }

    state = outcome === 'not-submitted' ? 'idle' : LOCKED;
    return { ok: true, reason: OK };
  }

  function status() {
    return { state, attempts };
  }

  return { claim, resolve, status };
}

/**
 * Builds the publish payload.
 *
 * The returned `preview` is the object a live run submits, with `action` saying
 * whether this is a dry run. Validation is deliberately strict and fails closed;
 * a preview that cannot be built is not a publish.
 */
function buildPublishPreview(input) {
  if (!isPlainObject(input)) {
    return { ok: false, preview: null, reason: INVALID_INPUT };
  }

  let rawText;
  let rawLink;
  let rawAt;
  let rawHandle;
  let rawTimezone;
  let rawDryRun;
  try {
    rawText = input.text;
    rawLink = input.link;
    rawAt = input.at;
    rawHandle = input.handle;
    rawTimezone = input.timezone;
    rawDryRun = input.dryRun;
  } catch (_) {
    return { ok: false, preview: null, reason: INVALID_INPUT };
  }

  const text = readText(rawText, MAX_TEXT);
  if (text === null || isBlank(text)) {
    return { ok: false, preview: null, reason: INVALID_TEXT };
  }

  const link = readText(rawLink, MAX_LINK);
  if (link === null || !/^https?:\/\/\S+$/.test(link)) {
    return { ok: false, preview: null, reason: INVALID_LINK };
  }

  if (!Number.isSafeInteger(rawAt) || rawAt < 0) {
    return { ok: false, preview: null, reason: INVALID_AT };
  }

  const handle = normalizeHandle(rawHandle);
  if (handle === null) {
    return { ok: false, preview: null, reason: INVALID_HANDLE };
  }

  const timezone = readText(rawTimezone, MAX_TIMEZONE);
  if (timezone === null || timezone.trim().length === 0) {
    return { ok: false, preview: null, reason: INVALID_TIMEZONE };
  }

  let dryRun = true;
  if (rawDryRun !== undefined) {
    if (typeof rawDryRun !== 'boolean') {
      return { ok: false, preview: null, reason: INVALID_DRY_RUN };
    }
    dryRun = rawDryRun;
  }

  return {
    ok: true,
    preview: deepFreeze({
      action: dryRun ? 'preview' : 'publish',
      dryRun,
      text,
      link,
      at: rawAt,
      handle,
      timezone,
    }),
    reason: OK,
  };
}

module.exports = {
  planComposerInsert,
  verifyComposerContent,
  verifyScheduledInstant,
  createPublishGuard,
  buildPublishPreview,
  OUTCOMES,
  MAX_TEXT,
};
