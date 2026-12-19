'use strict';

/**
 * Account profiles and the identity guard.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 * Contract: core/README.md ("core/profiles.js - issue #94").
 *
 * A profile is the explicit record of one X account: its handle, display name,
 * timezone, warm-up stage, daily limits, status and an optional proxy record
 * (`{ type, host, port }`, for the one-Chrome-instance-per-brand model).
 * `createProfile` validates and normalises one; it never invents a clock
 * value, so `createdAt` is either supplied by the caller or `null`.
 *
 * `identityGuard` is the safety check before any queue, publish or cleanup
 * action: it only allows the action when the profile is known, confirmed and
 * the detected handle matches. A mismatch blocks rather than guessing.
 *
 * `profileKeys` scopes storage keys per handle and refuses an invalid handle.
 * Unlike a fallback to a shared bucket, an unknown identity produces no keys,
 * so two accounts can never read each other's queue.
 *
 * The profile book is the ordered collection behind the Accounts workspace:
 * add, remove, select and export/import profiles. It is a value like the log:
 * every call returns a new frozen book and the input is never mutated. Reading
 * an existing book is strict about its shape, while `addProfile` accepts
 * minimal input and applies the documented defaults.
 */

const OK = 'ok';
const INVALID_INPUT = 'invalid-input';
const INVALID_HANDLE = 'invalid-handle';
const INVALID_DISPLAY_NAME = 'invalid-display-name';
const INVALID_TIMEZONE = 'invalid-timezone';
const INVALID_CREATED_AT = 'invalid-created-at';
const INVALID_WARMUP_STAGE = 'invalid-warmup-stage';
const INVALID_LIMITS = 'invalid-limits';
const INVALID_STATUS = 'invalid-status';
const INVALID_BASES = 'invalid-bases';
const INVALID_PROXY = 'invalid-proxy';
const NO_PROFILE = 'no-profile';
const PROFILE_UNKNOWN = 'profile-unknown';
const IDENTITY_UNCONFIRMED = 'identity-unconfirmed';
const IDENTITY_MISMATCH = 'identity-mismatch';

const STATUSES = Object.freeze(['active', 'paused', 'unknown']);
const LIMIT_FIELDS = Object.freeze(['posts', 'replies', 'follows']);
const DEFAULT_TIMEZONE = 'UTC';
const MAX_DISPLAY_NAME = 50;
const MAX_WARMUP_STAGE = 365;
const HANDLE = /^[a-z0-9_]{1,15}$/;

/**
 * The optional per-profile proxy: `{ type, host, port }`, or `null` for
 * "this brand runs direct". This is what the per-brand model needs: one
 * Chrome instance per brand, each launched with its own `--proxy-server`,
 * and `core/proxy.js` refuses live actions when the browser proxy does not
 * match this record. Credentials are deliberately unsupported — they are
 * never stored, and an input carrying them is refused.
 */
const PROXY_TYPES = Object.freeze(['http', 'socks5']);
const PROXY_KEYS = Object.freeze(['type', 'host', 'port']);
const MAX_PROXY_HOST = 253;
const PROXY_HOST = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)*$/;
const PROFILE_FIELDS = Object.freeze([
  'handle',
  'displayName',
  'timezone',
  'createdAt',
  'warmupStage',
  'limits',
  'status',
]);
const EXPORT_VERSION = 1;
const MAX_IMPORT = 50;

const INVALID_BOOK = 'invalid-book';
const DUPLICATE_PROFILE = 'duplicate-profile';
const PROFILE_NOT_FOUND = 'profile-not-found';
const NO_SELECTION = 'no-selection';
const INVALID_IMPORT = 'invalid-import';
const UNSUPPORTED_VERSION = 'unsupported-version';
const DUPLICATE_IMPORT = 'duplicate-import';
const INVALID_PROFILE = 'invalid-profile';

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

/** Lower-case handle without the leading `@`, or `null` when invalid. */
function normalizeHandle(value) {
  if (typeof value !== 'string') return null;
  let handle = value.trim();
  if (handle.startsWith('@')) handle = handle.slice(1);
  handle = handle.toLowerCase();
  return HANDLE.test(handle) ? handle : null;
}

/** The trimmed IANA zone name when the runtime knows it, otherwise `null`. */
function normalizeTimezone(value) {
  if (typeof value !== 'string') return null;
  const timezone = value.trim();
  if (timezone.length === 0) return null;
  try {
    // Constructing the formatter is the check; the result is not used.
    new Intl.DateTimeFormat('en-CA', { timeZone: timezone });
  } catch (_) {
    return null;
  }
  return timezone;
}

function readLimits(value) {
  if (value === undefined) {
    return { ok: true, limits: { posts: 0, replies: 0, follows: 0 } };
  }
  if (!isPlainObject(value)) return { ok: false };

  const limits = {};
  try {
    for (const field of LIMIT_FIELDS) {
      const raw = value[field];
      if (raw === undefined) {
        limits[field] = 0;
        continue;
      }
      if (!Number.isInteger(raw) || raw < 0) return { ok: false };
      limits[field] = raw;
    }
  } catch (_) {
    // A getter that throws is not a limit value.
    return { ok: false };
  }
  return { ok: true, limits };
}

/**
 * Validates the optional proxy field.
 *
 * Accepts `undefined`/`null` (direct), or a plain object with exactly
 * `type` ('http' | 'socks5'), `host` (hostname or IPv4, no scheme, no
 * credentials) and `port` (1-65535). Anything else — including an object
 * that carries username/password or any extra key — is refused, never
 * trimmed into shape: a proxy record that silently loses its port would
 * point live actions at the wrong exit.
 */
function readProxy(value) {
  if (value === undefined || value === null) {
    return { ok: true, proxy: null };
  }
  if (!isPlainObject(value)) return { ok: false };

  try {
    const keys = Object.keys(value);
    if (keys.length !== PROXY_KEYS.length) return { ok: false };
    for (const key of PROXY_KEYS) {
      if (!has(value, key)) return { ok: false };
    }

    const type = value.type;
    if (typeof type !== 'string' || !PROXY_TYPES.includes(type)) {
      return { ok: false };
    }

    const host = typeof value.host === 'string' ? value.host.trim() : '';
    if (
      host.length === 0 ||
      host.length > MAX_PROXY_HOST ||
      !PROXY_HOST.test(host)
    ) {
      return { ok: false };
    }

    const port = value.port;
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return { ok: false };
    }

    return { ok: true, proxy: deepFreeze({ type, host, port }) };
  } catch (_) {
    // A hostile getter is not a proxy value.
    return { ok: false };
  }
}

/**
 * Builds a validated profile.
 *
 * Returns `{ ok, profile, reason }`. On failure `profile` is `null` and
 * `reason` names the first invalid field. Unknown input fields are dropped:
 * this is a constructor, not an importer.
 */
function createProfile(input) {
  if (!isPlainObject(input)) {
    return { ok: false, profile: null, reason: INVALID_INPUT };
  }

  let rawHandle;
  let rawDisplay;
  let rawTimezone;
  let rawCreatedAt;
  let rawStage;
  let rawLimits;
  let rawStatus;
  let rawProxy;
  try {
    rawHandle = input.handle;
    rawDisplay = input.displayName;
    rawTimezone = input.timezone;
    rawCreatedAt = input.createdAt;
    rawStage = input.warmupStage;
    rawLimits = input.limits;
    rawStatus = input.status;
    rawProxy = input.proxy;
  } catch (_) {
    return { ok: false, profile: null, reason: INVALID_INPUT };
  }

  const handle = normalizeHandle(rawHandle);
  if (handle === null) {
    return { ok: false, profile: null, reason: INVALID_HANDLE };
  }

  let displayName = handle;
  if (rawDisplay !== undefined) {
    if (typeof rawDisplay !== 'string') {
      return { ok: false, profile: null, reason: INVALID_DISPLAY_NAME };
    }
    displayName = rawDisplay.trim();
    if (displayName.length === 0 || displayName.length > MAX_DISPLAY_NAME) {
      return { ok: false, profile: null, reason: INVALID_DISPLAY_NAME };
    }
  }

  let timezone = DEFAULT_TIMEZONE;
  if (rawTimezone !== undefined) {
    timezone = normalizeTimezone(rawTimezone);
    if (timezone === null) {
      return { ok: false, profile: null, reason: INVALID_TIMEZONE };
    }
  }

  let createdAt = null;
  if (rawCreatedAt !== undefined && rawCreatedAt !== null) {
    if (!Number.isSafeInteger(rawCreatedAt) || rawCreatedAt < 0) {
      return { ok: false, profile: null, reason: INVALID_CREATED_AT };
    }
    createdAt = rawCreatedAt;
  }

  let warmupStage = 0;
  if (rawStage !== undefined) {
    if (!Number.isInteger(rawStage) || rawStage < 0 || rawStage > MAX_WARMUP_STAGE) {
      return { ok: false, profile: null, reason: INVALID_WARMUP_STAGE };
    }
    warmupStage = rawStage;
  }

  const limits = readLimits(rawLimits);
  if (!limits.ok) {
    return { ok: false, profile: null, reason: INVALID_LIMITS };
  }

  let status = 'active';
  if (rawStatus !== undefined) {
    if (typeof rawStatus !== 'string' || !STATUSES.includes(rawStatus)) {
      return { ok: false, profile: null, reason: INVALID_STATUS };
    }
    status = rawStatus;
  }

  const proxy = readProxy(rawProxy);
  if (!proxy.ok) {
    return { ok: false, profile: null, reason: INVALID_PROXY };
  }

  return {
    ok: true,
    profile: {
      handle,
      displayName,
      timezone,
      createdAt,
      warmupStage,
      limits: limits.limits,
      status,
      proxy: proxy.proxy,
    },
    reason: OK,
  };
}

/**
 * Decides whether an action may run for the given profile and detected handle.
 *
 * Returns `{ ok, decision, reason }` where `decision` is `allow` or `block`.
 * `paused` allows the action: the identity is confirmed, pacing is enforced
 * elsewhere. `unknown` blocks, because the profile has not been confirmed.
 */
function identityGuard(input) {
  if (!isRecord(input)) {
    return { ok: false, decision: 'block', reason: INVALID_INPUT };
  }

  let profile;
  let detected;
  try {
    profile = input.profile;
    detected = input.detectedHandle;
  } catch (_) {
    return { ok: false, decision: 'block', reason: INVALID_INPUT };
  }

  if (!isRecord(profile)) {
    return { ok: false, decision: 'block', reason: NO_PROFILE };
  }

  let handle;
  let status;
  try {
    handle = profile.handle;
    status = profile.status;
  } catch (_) {
    return { ok: false, decision: 'block', reason: INVALID_INPUT };
  }

  const active = normalizeHandle(handle);
  if (active === null) {
    return { ok: false, decision: 'block', reason: NO_PROFILE };
  }

  if (typeof status !== 'string' || !STATUSES.includes(status)) {
    return { ok: false, decision: 'block', reason: PROFILE_UNKNOWN };
  }
  if (status === 'unknown') {
    return { ok: false, decision: 'block', reason: PROFILE_UNKNOWN };
  }

  const seen = normalizeHandle(detected);
  if (seen === null) {
    return { ok: false, decision: 'block', reason: IDENTITY_UNCONFIRMED };
  }
  if (seen !== active) {
    return { ok: false, decision: 'block', reason: IDENTITY_MISMATCH };
  }

  return { ok: true, decision: 'allow', reason: OK };
}

/**
 * Scopes storage base names to one handle: `queue` -> `queue::alice`.
 *
 * An invalid handle yields no keys at all. There is deliberately no shared
 * fallback bucket: an unconfirmed identity must not read or write storage.
 */
function profileKeys(handle, bases) {
  const normalized = normalizeHandle(handle);
  if (normalized === null) {
    return { ok: false, handle: null, keys: [], reason: INVALID_HANDLE };
  }
  let isArray = false;
  try {
    isArray = Array.isArray(bases);
  } catch (_) {
    isArray = false;
  }
  if (!isArray) {
    return { ok: false, handle: normalized, keys: [], reason: INVALID_BASES };
  }

  const keys = [];
  try {
    for (const base of bases) {
      if (typeof base !== 'string' || base.trim().length === 0) {
        return { ok: false, handle: normalized, keys: [], reason: INVALID_BASES };
      }
      const key = `${base.trim()}::${normalized}`;
      if (!keys.includes(key)) keys.push(key);
    }
  } catch (_) {
    // A hostile array or getter is not a base list.
    return { ok: false, handle: normalized, keys: [], reason: INVALID_BASES };
  }

  return { ok: true, handle: normalized, keys, reason: OK };
}

/**
 * Validates a profile book: an ordered map of profiles plus one selection.
 *
 * Strict on purpose. A stored profile missing a field is rejected instead of
 * being repaired with defaults, because defaulting a missing `status` to
 * `active` could silently un-pause an account. `addProfile` accepts minimal
 * input and applies defaults; reading storage does not.
 */
function readBook(value) {
  if (!isPlainObject(value)) return null;

  let profiles;
  let order;
  let selected;
  try {
    profiles = value.profiles;
    order = value.order;
    selected = value.selected;
  } catch (_) {
    return null;
  }

  if (!isPlainObject(profiles)) return null;
  if (!Array.isArray(order)) return null;
  if (selected !== null && typeof selected !== 'string') return null;

  let keys;
  try {
    keys = Object.keys(profiles);
  } catch (_) {
    return null;
  }
  if (keys.length !== order.length) return null;

  const normalized = {};
  const seen = new Set();
  for (const handle of order) {
    if (typeof handle !== 'string' || !HANDLE.test(handle)) return null;
    if (seen.has(handle)) return null;
    seen.add(handle);

    let raw;
    try {
      raw = profiles[handle];
    } catch (_) {
      return null;
    }
    if (!isPlainObject(raw)) return null;
    for (const field of PROFILE_FIELDS) {
      if (!has(raw, field)) return null;
    }

    const built = createProfile(raw);
    if (!built.ok || built.profile.handle !== handle) return null;
    normalized[handle] = built.profile;
  }

  if (Object.keys(normalized).length !== keys.length) return null;
  if (selected !== null && !seen.has(selected)) return null;

  return deepFreeze({ profiles: normalized, order: order.slice(), selected });
}

/** Creates an empty profile book. */
function createProfileBook() {
  return {
    ok: true,
    book: deepFreeze({ profiles: {}, order: [], selected: null }),
    reason: OK,
  };
}

/**
 * Strict read for storage hydration: the frozen book, or `null`.
 *
 * Unlike `importProfiles`, this applies no defaults. A stored profile missing a
 * field is rejected, because defaulting a missing `status` to `active` could
 * silently un-pause an account.
 */
function readProfileBook(value) {
  return readBook(value);
}

/** Adds one profile from raw input. A duplicate handle is refused. */
function addProfile(book, input) {
  const current = readBook(book);
  if (current === null) return { ok: false, book: null, reason: INVALID_BOOK };

  const built = createProfile(input);
  if (!built.ok) return { ok: false, book: null, reason: built.reason };

  const handle = built.profile.handle;
  if (has(current.profiles, handle)) {
    return { ok: false, book: null, reason: DUPLICATE_PROFILE };
  }

  return {
    ok: true,
    book: deepFreeze({
      profiles: { ...current.profiles, [handle]: built.profile },
      order: [...current.order, handle],
      selected: current.selected,
    }),
    reason: OK,
  };
}

/** Removes one profile. Removing the selected profile clears the selection. */
function removeProfile(book, handle) {
  const current = readBook(book);
  if (current === null) return { ok: false, book: null, reason: INVALID_BOOK };

  const normalized = normalizeHandle(handle);
  if (normalized === null) return { ok: false, book: null, reason: INVALID_HANDLE };
  if (!has(current.profiles, normalized)) {
    return { ok: false, book: null, reason: PROFILE_NOT_FOUND };
  }

  const profiles = { ...current.profiles };
  delete profiles[normalized];

  return {
    ok: true,
    book: deepFreeze({
      profiles,
      order: current.order.filter((entry) => entry !== normalized),
      selected: current.selected === normalized ? null : current.selected,
    }),
    reason: OK,
  };
}

/** Selects an existing profile. An unknown handle is refused, not selected. */
function selectProfile(book, handle) {
  const current = readBook(book);
  if (current === null) return { ok: false, book: null, reason: INVALID_BOOK };

  const normalized = normalizeHandle(handle);
  if (normalized === null) return { ok: false, book: null, reason: INVALID_HANDLE };
  if (!has(current.profiles, normalized)) {
    return { ok: false, book: null, reason: PROFILE_NOT_FOUND };
  }

  return {
    ok: true,
    book: deepFreeze({
      profiles: current.profiles,
      order: current.order,
      selected: normalized,
    }),
    reason: OK,
  };
}

/** Returns one profile by handle, or `profile-not-found`. */
function getProfile(book, handle) {
  const current = readBook(book);
  if (current === null) return { ok: false, profile: null, reason: INVALID_BOOK };

  const normalized = normalizeHandle(handle);
  if (normalized === null) return { ok: false, profile: null, reason: INVALID_HANDLE };
  if (!has(current.profiles, normalized)) {
    return { ok: false, profile: null, reason: PROFILE_NOT_FOUND };
  }

  return { ok: true, profile: current.profiles[normalized], reason: OK };
}

/** Every profile in insertion order. */
function listProfiles(book) {
  const current = readBook(book);
  if (current === null) return { ok: false, profiles: [], reason: INVALID_BOOK };

  return {
    ok: true,
    profiles: current.order.map((handle) => current.profiles[handle]),
    reason: OK,
  };
}

/** The selected profile, or `no-selection`. */
function activeProfile(book) {
  const current = readBook(book);
  if (current === null) return { ok: false, profile: null, reason: INVALID_BOOK };
  if (current.selected === null) {
    return { ok: false, profile: null, reason: NO_SELECTION };
  }
  return { ok: true, profile: current.profiles[current.selected], reason: OK };
}

function copyProfile(profile) {
  return {
    handle: profile.handle,
    displayName: profile.displayName,
    timezone: profile.timezone,
    createdAt: profile.createdAt,
    warmupStage: profile.warmupStage,
    limits: {
      posts: profile.limits.posts,
      replies: profile.limits.replies,
      follows: profile.limits.follows,
    },
    status: profile.status,
    proxy:
      profile.proxy === null || profile.proxy === undefined
        ? null
        : {
            type: profile.proxy.type,
            host: profile.proxy.host,
            port: profile.proxy.port,
          },
  };
}

/** Portable, deterministic export: `{ version, selected, profiles: [...] }`. */
function exportProfiles(book) {
  const current = readBook(book);
  if (current === null) return { ok: false, value: null, reason: INVALID_BOOK };

  return {
    ok: true,
    value: {
      version: EXPORT_VERSION,
      selected: current.selected,
      profiles: current.order.map((handle) => copyProfile(current.profiles[handle])),
    },
    reason: OK,
  };
}

function readImport(value) {
  if (typeof value === 'string') {
    try {
      return readImport(JSON.parse(value));
    } catch (_) {
      return null;
    }
  }
  if (Array.isArray(value)) return { profiles: value, selected: undefined };

  if (!isPlainObject(value)) return null;
  let version;
  let profiles;
  let selected;
  try {
    version = value.version;
    profiles = value.profiles;
    selected = value.selected;
  } catch (_) {
    return null;
  }
  if (version === undefined) return null;
  if (version !== EXPORT_VERSION) return { unsupported: true };
  if (!Array.isArray(profiles)) return null;
  if (selected !== undefined && selected !== null && typeof selected !== 'string') return null;

  return { profiles, selected };
}

/**
 * Imports profiles all-or-nothing.
 *
 * Accepts `exportProfiles().value`, a JSON string of it, or a bare array. A
 * single invalid or duplicate entry rejects the whole import and the input book
 * is untouched, so a restore can never half-apply. A `selected` field is
 * applied when present: `null` clears the selection, a handle must exist after
 * the merge.
 */
function importProfiles(book, value) {
  const current = readBook(book);
  if (current === null) {
    return { ok: false, book: null, added: 0, reason: INVALID_BOOK, index: null };
  }

  const payload = readImport(value);
  if (payload === null) {
    return { ok: false, book: null, added: 0, reason: INVALID_IMPORT, index: null };
  }
  if (payload.unsupported) {
    return { ok: false, book: null, added: 0, reason: UNSUPPORTED_VERSION, index: null };
  }
  if (payload.profiles.length > MAX_IMPORT) {
    return { ok: false, book: null, added: 0, reason: INVALID_IMPORT, index: null };
  }

  const staged = [];
  const seen = new Set(current.order);
  for (let index = 0; index < payload.profiles.length; index += 1) {
    let raw;
    try {
      raw = payload.profiles[index];
    } catch (_) {
      return { ok: false, book: null, added: 0, reason: INVALID_PROFILE, index };
    }

    const built = createProfile(raw);
    if (!built.ok) {
      return { ok: false, book: null, added: 0, reason: INVALID_PROFILE, index };
    }
    if (seen.has(built.profile.handle)) {
      return { ok: false, book: null, added: 0, reason: DUPLICATE_IMPORT, index };
    }
    seen.add(built.profile.handle);
    staged.push(built.profile);
  }

  let selected = current.selected;
  if (payload.selected !== undefined) {
    if (payload.selected === null) {
      selected = null;
    } else {
      const normalized = normalizeHandle(payload.selected);
      if (normalized === null || !seen.has(normalized)) {
        return { ok: false, book: null, added: 0, reason: INVALID_IMPORT, index: null };
      }
      selected = normalized;
    }
  }

  const profiles = { ...current.profiles };
  const order = [...current.order];
  for (const profile of staged) {
    profiles[profile.handle] = profile;
    order.push(profile.handle);
  }

  return {
    ok: true,
    book: deepFreeze({ profiles, order, selected }),
    added: staged.length,
    reason: OK,
    index: null,
  };
}

module.exports = {
  normalizeHandle,
  createProfile,
  identityGuard,
  profileKeys,
  createProfileBook,
  readProfileBook,
  addProfile,
  removeProfile,
  selectProfile,
  getProfile,
  listProfiles,
  activeProfile,
  exportProfiles,
  importProfiles,
  STATUSES,
  LIMIT_FIELDS,
  PROXY_TYPES,
  EXPORT_VERSION,
};
