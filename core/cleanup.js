'use strict';

/**
 * Safe cleanup: proof-gated plan, resumable ledger and audit entries.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 * Contract: core/README.md ("core/cleanup.js" - issue #97).
 *
 * Cleanup is the most destructive capability in the product, so the model is
 * deliberately narrow:
 *
 *   - Every item needs a verified save proof before it can be acted on. A
 *     missing or unverified proof does not fail the plan; it moves the item to
 *     `blocked` with a reason, so the UI can show what needs attention.
 *   - Dry-run is the default. `authorizeCleanup` returns actions only when the
 *     plan is live *and* the caller passed an explicit confirmation.
 *   - A malformed item or a duplicate id fails the whole plan, because a
 *     cleanup that silently drops half its input is worse than no cleanup.
 *   - The ledger is a value. `recordCleanupResult` returns a new ledger, so an
 *     interrupted run can be persisted and resumed without losing what was
 *     already done or retrying a settled item.
 *   - `cleanupAuditEntries` emits `core/log.js`-shaped entries for every
 *     settled action, including failures. Nothing is written by this module.
 */

const OK = 'ok';
const INVALID_INPUT = 'invalid-input';
const INVALID_ITEMS = 'invalid-items';
const INVALID_DRY_RUN = 'invalid-dry-run';
const INVALID_ITEM = 'invalid-item';
const INVALID_ID = 'invalid-id';
const INVALID_KIND = 'invalid-kind';
const DUPLICATE_ID = 'duplicate-id';
const INVALID_PROOF = 'invalid-proof';
const UNVERIFIED_SAVE = 'unverified-save';
const INVALID_PLAN = 'invalid-plan';
const INVALID_LEDGER = 'invalid-ledger';
const INVALID_RESULT = 'invalid-result';
const INVALID_STATUS = 'invalid-status';
const INVALID_AT = 'invalid-at';
const INVALID_ERROR = 'invalid-error';
const UNKNOWN_ITEM = 'unknown-item';
const ALREADY_SETTLED = 'already-settled';
const CONFIRMATION_REQUIRED = 'confirmation-required';
const NO_ACTION = 'no-action';

const KINDS = Object.freeze(['unlike', 'unbookmark', 'delete']);
const STATUSES = Object.freeze(['pending', 'done', 'failed', 'skipped']);
const RESULT_STATUSES = Object.freeze(['done', 'failed', 'skipped']);
const SETTLED = Object.freeze(['done', 'skipped']);

const MAX_ITEMS = 500;
const MAX_ID = 100;
const MAX_ERROR = 200;
const MAX_METHOD = 40;
const MAX_ATTEMPTS = 10;
const DEFAULT_ATTEMPTS = 2;
const CONTROL = /[\u0000-\u001f\u007f]/;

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

function has(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return value;
}

function readId(value) {
  if (typeof value !== 'string') return null;
  const id = value.trim();
  if (id.length === 0 || id.length > MAX_ID) return null;
  if (CONTROL.test(id)) return null;
  return id;
}

function readKind(value) {
  if (typeof value !== 'string') return null;
  return KINDS.includes(value) ? value : null;
}

/**
 * A verified save proof: `{ verified: true, at, method? }`. Anything else is
 * treated as "not proven", which blocks the item rather than failing the plan.
 */
function readProof(value) {
  if (!isPlainObject(value)) return null;

  let verified;
  let at;
  let method;
  try {
    verified = value.verified;
    at = value.at;
    method = value.method;
  } catch (_) {
    return null;
  }

  if (verified !== true) return null;
  if (!Number.isSafeInteger(at) || at < 0) return null;

  const proof = { verified: true, at };
  if (method !== undefined) {
    if (typeof method !== 'string') return null;
    const text = method.trim();
    if (text.length === 0 || text.length > MAX_METHOD || CONTROL.test(text)) return null;
    proof.method = text;
  }
  return deepFreeze(proof);
}

function readItem(value) {
  if (!isPlainObject(value)) return { ok: false, reason: INVALID_ITEM };

  let rawId;
  let rawKind;
  let rawProof;
  try {
    rawId = value.id;
    rawKind = value.kind;
    rawProof = value.proof;
  } catch (_) {
    return { ok: false, reason: INVALID_ITEM };
  }

  const id = readId(rawId);
  if (id === null) return { ok: false, reason: INVALID_ID };

  const kind = readKind(rawKind);
  if (kind === null) return { ok: false, reason: INVALID_KIND };

  const proof = readProof(rawProof);
  if (proof === null) {
    return { ok: true, item: { id, kind, proof: null, blocked: true }, reason: UNVERIFIED_SAVE };
  }
  return { ok: true, item: { id, kind, proof, blocked: false }, reason: OK };
}

/**
 * Builds a cleanup plan.
 *
 * `dryRun` defaults to `true`. Items without a verified proof are listed in
 * `blocked`, never in `actions`. A malformed item, a duplicate id or a bad
 * `dryRun` fails the whole plan with `{ ok: false, plan: null, reason, index }`.
 */
function createCleanupPlan(input) {
  if (!isPlainObject(input)) {
    return { ok: false, plan: null, reason: INVALID_INPUT, index: null };
  }

  let rawItems;
  let rawDryRun;
  try {
    rawItems = input.items;
    rawDryRun = input.dryRun;
  } catch (_) {
    return { ok: false, plan: null, reason: INVALID_INPUT, index: null };
  }

  let isArray = false;
  let length = 0;
  try {
    isArray = Array.isArray(rawItems);
    if (isArray) length = rawItems.length;
  } catch (_) {
    isArray = false;
  }
  if (!isArray) {
    return { ok: false, plan: null, reason: INVALID_ITEMS, index: null };
  }
  if (length > MAX_ITEMS) {
    return { ok: false, plan: null, reason: INVALID_ITEMS, index: null };
  }

  let dryRun = true;
  if (rawDryRun !== undefined) {
    if (typeof rawDryRun !== 'boolean') {
      return { ok: false, plan: null, reason: INVALID_DRY_RUN, index: null };
    }
    dryRun = rawDryRun;
  }

  const actions = [];
  const blocked = [];
  const seen = new Set();

  for (let index = 0; index < length; index += 1) {
    let raw;
    try {
      raw = rawItems[index];
    } catch (_) {
      return { ok: false, plan: null, reason: INVALID_ITEM, index };
    }

    const read = readItem(raw);
    if (!read.ok) {
      return { ok: false, plan: null, reason: read.reason, index };
    }
    if (seen.has(read.item.id)) {
      return { ok: false, plan: null, reason: DUPLICATE_ID, index };
    }
    seen.add(read.item.id);

    if (read.item.blocked) {
      blocked.push(deepFreeze({ id: read.item.id, kind: read.item.kind, reason: UNVERIFIED_SAVE }));
    } else {
      actions.push(deepFreeze({ id: read.item.id, kind: read.item.kind, proof: read.item.proof }));
    }
  }

  return {
    ok: true,
    plan: deepFreeze({
      dryRun,
      total: length,
      actions,
      blocked,
    }),
    reason: OK,
    index: null,
  };
}

function readPlan(value) {
  if (!isPlainObject(value)) return null;

  let dryRun;
  let total;
  let actions;
  let blocked;
  try {
    dryRun = value.dryRun;
    total = value.total;
    actions = value.actions;
    blocked = value.blocked;
  } catch (_) {
    return null;
  }

  if (typeof dryRun !== 'boolean') return null;
  if (!Number.isSafeInteger(total) || total < 0) return null;
  if (!Array.isArray(actions) || !Array.isArray(blocked)) return null;
  if (actions.length + blocked.length !== total) return null;

  const seen = new Set();
  const normalizedActions = [];
  for (let index = 0; index < actions.length; index += 1) {
    let raw;
    try {
      raw = actions[index];
    } catch (_) {
      return null;
    }
    const read = readItem(raw);
    if (!read.ok || read.item.blocked) return null;
    if (seen.has(read.item.id)) return null;
    seen.add(read.item.id);
    normalizedActions.push(deepFreeze({ id: read.item.id, kind: read.item.kind, proof: read.item.proof }));
  }

  const normalizedBlocked = [];
  for (let index = 0; index < blocked.length; index += 1) {
    let raw;
    try {
      raw = blocked[index];
    } catch (_) {
      return null;
    }
    if (!isPlainObject(raw)) return null;
    let id;
    let kind;
    try {
      id = readId(raw.id);
      kind = readKind(raw.kind);
    } catch (_) {
      return null;
    }
    if (id === null || kind === null || seen.has(id)) return null;
    seen.add(id);
    normalizedBlocked.push(deepFreeze({ id, kind, reason: UNVERIFIED_SAVE }));
  }

  return deepFreeze({ dryRun, total, actions: normalizedActions, blocked: normalizedBlocked });
}

function readLedger(value) {
  if (!isPlainObject(value)) return null;

  let order;
  let entries;
  try {
    order = value.order;
    entries = value.entries;
  } catch (_) {
    return null;
  }
  if (!Array.isArray(order) || !isPlainObject(entries)) return null;
  if (Object.keys(entries).length !== order.length) return null;

  const normalized = {};
  const seen = new Set();
  for (const id of order) {
    if (typeof id !== 'string' || seen.has(id)) return null;
    seen.add(id);

    let raw;
    try {
      raw = entries[id];
    } catch (_) {
      return null;
    }
    if (!isPlainObject(raw)) return null;

    let kind;
    let status;
    let attempts;
    let at;
    let error;
    try {
      kind = raw.kind;
      status = raw.status;
      attempts = raw.attempts;
      at = raw.at;
      error = raw.error;
    } catch (_) {
      return null;
    }

    if (readKind(kind) === null) return null;
    if (typeof status !== 'string' || !STATUSES.includes(status)) return null;
    if (!Number.isSafeInteger(attempts) || attempts < 0 || attempts > MAX_ATTEMPTS) return null;
    if (at !== null && (!Number.isSafeInteger(at) || at < 0)) return null;
    if (status === 'pending' && at !== null) return null;
    if (status !== 'pending' && at === null) return null;
    if (error !== null && (typeof error !== 'string' || error.length > MAX_ERROR)) return null;

    normalized[id] = deepFreeze({ id, kind, status, attempts, at, error });
  }

  return deepFreeze({ order: order.slice(), entries: normalized });
}

/** Creates a ledger with one pending entry per actionable item. */
function createCleanupLedger(plan) {
  const current = readPlan(plan);
  if (current === null) return { ok: false, ledger: null, reason: INVALID_PLAN };

  const entries = {};
  const order = [];
  for (const action of current.actions) {
    entries[action.id] = deepFreeze({
      id: action.id,
      kind: action.kind,
      status: 'pending',
      attempts: 0,
      at: null,
      error: null,
    });
    order.push(action.id);
  }

  return { ok: true, ledger: deepFreeze({ order, entries }), reason: OK };
}

/**
 * Records one outcome. `pending` is not a result, so it is refused.
 *
 * A settled entry (`done`, `skipped`) cannot change: a second write is
 * `already-settled`. A `failed` entry may be retried to `done`, `failed` or
 * `skipped`. Every recorded result increments `attempts`.
 */
function recordCleanupResult(ledger, result) {
  const current = readLedger(ledger);
  if (current === null) return { ok: false, ledger: null, reason: INVALID_LEDGER };

  if (!isPlainObject(result)) {
    return { ok: false, ledger: null, reason: INVALID_RESULT };
  }

  let id;
  let status;
  let at;
  let error;
  try {
    id = readId(result.id);
    status = result.status;
    at = result.at;
    error = result.error;
  } catch (_) {
    return { ok: false, ledger: null, reason: INVALID_RESULT };
  }

  if (id === null) return { ok: false, ledger: null, reason: INVALID_ID };
  if (!has(current.entries, id)) return { ok: false, ledger: null, reason: UNKNOWN_ITEM };
  if (typeof status !== 'string' || !RESULT_STATUSES.includes(status)) {
    return { ok: false, ledger: null, reason: INVALID_STATUS };
  }
  if (!Number.isSafeInteger(at) || at < 0) {
    return { ok: false, ledger: null, reason: INVALID_AT };
  }

  let message = null;
  if (error !== undefined && error !== null) {
    if (typeof error !== 'string') return { ok: false, ledger: null, reason: INVALID_ERROR };
    const text = error.trim();
    if (text.length === 0 || text.length > MAX_ERROR || CONTROL.test(text)) {
      return { ok: false, ledger: null, reason: INVALID_ERROR };
    }
    message = text;
  }

  const previous = current.entries[id];
  if (SETTLED.includes(previous.status)) {
    return { ok: false, ledger: null, reason: ALREADY_SETTLED };
  }

  const entries = { ...current.entries };
  entries[id] = deepFreeze({
    id,
    kind: previous.kind,
    status,
    attempts: previous.attempts + 1,
    at,
    error: message,
  });

  return {
    ok: true,
    ledger: deepFreeze({ order: current.order.slice(), entries }),
    reason: OK,
  };
}

/** Counts and splits ids into `removed` (done) and `retained` (not done). */
function cleanupSummary(ledger) {
  const current = readLedger(ledger);
  if (current === null) {
    return {
      ok: false,
      counts: null,
      removed: [],
      retained: [],
      reason: INVALID_LEDGER,
    };
  }

  const counts = { pending: 0, done: 0, failed: 0, skipped: 0 };
  const removed = [];
  const retained = [];

  for (const id of current.order) {
    const entry = current.entries[id];
    counts[entry.status] += 1;
    if (entry.status === 'done') removed.push(id);
    else retained.push(id);
  }

  return { ok: true, counts, removed, retained, reason: OK };
}

/**
 * The next item to attempt: the first pending entry, otherwise the first failed
 * entry that still has attempts left. A settled entry is never returned.
 */
function nextCleanupAction(ledger, options) {
  const current = readLedger(ledger);
  if (current === null) {
    return { ok: false, action: null, reason: INVALID_LEDGER };
  }

  let maxAttempts = DEFAULT_ATTEMPTS;
  if (options !== undefined && options !== null) {
    if (!isPlainObject(options)) {
      return { ok: false, action: null, reason: INVALID_INPUT };
    }
    let raw;
    try {
      raw = options.maxAttempts;
    } catch (_) {
      return { ok: false, action: null, reason: INVALID_INPUT };
    }
    if (raw !== undefined) {
      if (!Number.isSafeInteger(raw) || raw < 1 || raw > MAX_ATTEMPTS) {
        return { ok: false, action: null, reason: INVALID_INPUT };
      }
      maxAttempts = raw;
    }
  }

  for (const id of current.order) {
    if (current.entries[id].status === 'pending') {
      return { ok: true, action: current.entries[id], reason: OK };
    }
  }
  for (const id of current.order) {
    const entry = current.entries[id];
    if (entry.status === 'failed' && entry.attempts < maxAttempts) {
      return { ok: true, action: entry, reason: OK };
    }
  }

  return { ok: true, action: null, reason: NO_ACTION };
}

/**
 * The adapter's green light. A dry-run plan always returns its actions for a
 * preview. A live plan returns them only with `confirmed: true`; blocked items
 * are never included either way.
 */
function authorizeCleanup(plan, options) {
  const current = readPlan(plan);
  if (current === null) {
    return { ok: false, mode: null, actions: [], reason: INVALID_PLAN };
  }

  let confirmed = false;
  if (options !== undefined && options !== null) {
    if (!isPlainObject(options)) {
      return { ok: false, mode: null, actions: [], reason: INVALID_INPUT };
    }
    try {
      confirmed = options.confirmed === true;
    } catch (_) {
      return { ok: false, mode: null, actions: [], reason: INVALID_INPUT };
    }
  }

  if (current.dryRun) {
    return { ok: true, mode: 'dry-run', actions: current.actions, reason: OK };
  }
  if (!confirmed) {
    return { ok: false, mode: 'live', actions: [], reason: CONFIRMATION_REQUIRED };
  }
  return { ok: true, mode: 'live', actions: current.actions, reason: OK };
}

const VERBS = Object.freeze({
  unlike: 'unliked',
  unbookmark: 'unbookmarked',
  delete: 'deleted',
});

/**
 * Audit entries for every settled action, shaped for `core/log.js`.
 *
 * Pending entries are omitted: nothing happened yet. A failure is a `warn`
 * entry with the error text, a skip is `debug`, and a success is `info`.
 */
function cleanupAuditEntries(ledger) {
  const current = readLedger(ledger);
  if (current === null) return { ok: false, entries: [], reason: INVALID_LEDGER };

  const entries = [];
  for (const id of current.order) {
    const entry = current.entries[id];
    if (entry.status === 'pending') continue;

    const level =
      entry.status === 'done' ? 'info' : entry.status === 'failed' ? 'warn' : 'debug';
    const message =
      entry.status === 'done'
        ? `${VERBS[entry.kind]} ${id}`
        : entry.status === 'failed'
          ? `cleanup failed for ${id}`
          : `cleanup skipped for ${id}`;

    const data = {
      id,
      kind: entry.kind,
      status: entry.status,
      attempts: entry.attempts,
    };
    if (entry.error !== null) data.error = entry.error;

    entries.push({ at: entry.at, type: 'cleanup', level, message, data });
  }

  return { ok: true, entries, reason: OK };
}

module.exports = {
  createCleanupPlan,
  createCleanupLedger,
  recordCleanupResult,
  cleanupSummary,
  nextCleanupAction,
  authorizeCleanup,
  cleanupAuditEntries,
  KINDS,
  STATUSES,
  MAX_ITEMS,
};
