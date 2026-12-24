'use strict';

/**
 * Record migrations for the profile-scoped storage keys added during the
 * rebuild (`captions::<handle>`, `photos:<handle>`, `library:<handle>`,
 * `communities:<handle>`, `dm:<handle>`, `analytics:<handle>`).
 *
 * Pure: no storage, no clock, no DOM. `migrateRecord(key, value)` looks at the
 * key family and upgrades a legacy (unversioned) record to the current shape,
 * version 1. Records that are already version 1 are returned unchanged.
 *
 * Conservative rules:
 * - Only records that are plain objects and have no `version` are upgraded.
 * - An explicit wrong version, a non-object, or a legacy record missing its
 *   required container (`pool`, `items`, `photos`) fails closed with
 *   `corrupt-record`; nothing is invented and no value is guessed.
 * - Existing fields are never rewritten beyond filling the container shape
 *   the current models require. In particular no `wrapperOf` provenance is
 *   ever fabricated (it stays optional on library items).
 * - Unknown keys pass through untouched so unrelated records can never change.
 *
 * The router applies this on READ and writes the upgraded value back with the
 * same revision it read, so the first read performs an in-place migration.
 */

const CURRENT_VERSION = 1;
const OK = 'ok';
const CORRUPT = 'corrupt-record';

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

function safeGet(record, field) {
  try {
    return { ok: true, value: record[field] };
  } catch (_) {
    return { ok: false, value: undefined };
  }
}

/**
 * Parses a namespaced key: `family:<handle>` or `family::<handle>` (the caption
 * key uses a double colon). Returns `{ family, handle }` or null.
 */
const FAMILIES = [
  'captions',
  'photos',
  'library',
  'communities',
  'dm',
  'analytics',
];

function parseKey(key) {
  if (typeof key !== 'string') return null;
  const name = key.indexOf('qb:') === 0 ? key.slice(3) : key;
  const match = /^([a-z][a-z0-9-]*):{1,2}([a-z0-9_]{1,15})$/.exec(name);
  if (!match) return null;
  if (FAMILIES.indexOf(match[1]) === -1) return null;
  return { family: match[1], handle: match[2] };
}

function readVersion(value) {
  return safeGet(value, 'version');
}

function fail(family, reason) {
  return {
    ok: false,
    value: null,
    migrated: false,
    family: family || null,
    from: null,
    to: CURRENT_VERSION,
    reason: reason || CORRUPT,
  };
}

function current(family, value, from) {
  return {
    ok: true,
    value,
    migrated: false,
    family,
    from: from === undefined ? CURRENT_VERSION : from,
    to: CURRENT_VERSION,
    reason: OK,
  };
}

function upgraded(family, value) {
  return {
    ok: true,
    value,
    migrated: true,
    family,
    from: 0,
    to: CURRENT_VERSION,
    reason: OK,
  };
}

function field(record, name, fallback) {
  const read = safeGet(record, name);
  if (!read.ok) return { ok: false, value: undefined };
  return { ok: true, value: read.value === undefined ? fallback : read.value };
}

function migrateCaptions(handle, value) {
  const pool = field(value, 'pool', undefined);
  if (!pool.ok || !Array.isArray(pool.value)) return fail('captions');
  const own = field(value, 'ownMedia', []);
  if (!own.ok || (own.value !== null && !Array.isArray(own.value))) return fail('captions');
  return upgraded('captions', {
    version: CURRENT_VERSION,
    pool: pool.value.slice(),
    ownMedia: Array.isArray(own.value) ? own.value.slice() : [],
  });
}

function migratePhotos(handle, value) {
  const photos = field(value, 'photos', undefined);
  if (!photos.ok || !Array.isArray(photos.value)) return fail('photos');
  const recordHandle = field(value, 'handle', handle);
  if (!recordHandle.ok || typeof recordHandle.value !== 'string' || !recordHandle.value) {
    return fail('photos');
  }
  const capturedAt = field(value, 'capturedAt', null);
  const mixPics = field(value, 'mixPics', false);
  const mixRatio = field(value, 'mixRatio', 1);
  const cursor = field(value, 'cursor', 0);
  if (
    !capturedAt.ok ||
    !mixPics.ok ||
    !mixRatio.ok ||
    !cursor.ok ||
    typeof mixPics.value !== 'boolean' ||
    !Number.isSafeInteger(mixRatio.value) ||
    !Number.isSafeInteger(cursor.value)
  ) {
    return fail('photos');
  }
  return upgraded('photos', {
    version: CURRENT_VERSION,
    handle: recordHandle.value.toLowerCase(),
    capturedAt: capturedAt.value,
    mixPics: mixPics.value,
    mixRatio: mixRatio.value,
    cursor: cursor.value,
    photos: photos.value.slice(),
  });
}

function migrateLibrary(handle, value) {
  const items = field(value, 'items', undefined);
  if (!items.ok || !Array.isArray(items.value)) return fail('library');
  const recordHandle = field(value, 'handle', handle);
  if (!recordHandle.ok || typeof recordHandle.value !== 'string' || !recordHandle.value) {
    return fail('library');
  }
  const capturedAt = field(value, 'capturedAt', null);
  const harvest = field(value, 'harvest', {
    found: 0,
    duplicates: 0,
    unresolved: 0,
  });
  if (
    !capturedAt.ok ||
    !harvest.ok ||
    !isRecord(harvest.value) ||
    !Number.isSafeInteger(harvest.value.found) ||
    !Number.isSafeInteger(harvest.value.duplicates) ||
    !Number.isSafeInteger(harvest.value.unresolved)
  ) {
    return fail('library');
  }
  // Items are intentionally left as stored. `wrapperOf` is optional and
  // absence means "not a wrapper"; it is never invented here.
  return upgraded('library', {
    version: CURRENT_VERSION,
    handle: recordHandle.value.toLowerCase(),
    capturedAt: capturedAt.value,
    harvest: {
      found: harvest.value.found,
      duplicates: harvest.value.duplicates,
      unresolved: harvest.value.unresolved,
    },
    items: items.value.slice(),
  });
}

function migrateCommunities(handle, value) {
  const collections = field(value, 'collections', []);
  const sessions = field(value, 'sessions', {});
  const recordHandle = field(value, 'handle', handle);
  if (
    !collections.ok ||
    !Array.isArray(collections.value) ||
    !sessions.ok ||
    !isRecord(sessions.value)
  ) {
    return fail('communities');
  }
  const nextHandle =
    typeof recordHandle.value === 'string' && recordHandle.value.trim().length > 0
      ? recordHandle.value.trim().toLowerCase()
      : handle;
  return upgraded('communities', {
    version: CURRENT_VERSION,
    handle: nextHandle,
    collections: collections.value.slice(),
    sessions: { ...sessions.value },
  });
}

function migrateDm(handle, value) {
  const rules = field(value, 'rules', []);
  if (!rules.ok || !Array.isArray(rules.value)) return fail('dm');
  const settings = field(value, 'settings', undefined);
  const log = field(value, 'log', { version: 1, entries: [] });
  if (!log.ok || !isRecord(log.value)) return fail('dm');
  const next = {
    version: CURRENT_VERSION,
    handle,
    rules: rules.value.slice(),
    log: log.value,
  };
  if (settings.ok && isRecord(settings.value)) next.settings = { ...settings.value };
  return upgraded('dm', next);
}

function migrateAnalytics(handle, value) {
  const posts = field(value, 'posts', []);
  if (!posts.ok || !Array.isArray(posts.value)) return fail('analytics');
  const threshold = field(value, 'threshold', undefined);
  const savedAt = field(value, 'savedAt', null);
  if (!threshold.ok || !savedAt.ok) return fail('analytics');
  return upgraded('analytics', {
    version: CURRENT_VERSION,
    handle,
    savedAt: savedAt.value,
    threshold: threshold.value,
    posts: posts.value.slice(),
  });
}

const MIGRATORS = {
  captions: migrateCaptions,
  photos: migratePhotos,
  library: migrateLibrary,
  communities: migrateCommunities,
  dm: migrateDm,
  analytics: migrateAnalytics,
};

/**
 * migrateRecord(key, value) -> {
 *   ok, value, migrated, family, from, to, reason
 * }
 *
 * - Known key family, current version: `ok: true, migrated: false` with the
 *   value unchanged.
 * - Known key family, unversioned legacy record: `ok: true, migrated: true`
 *   with the upgraded value.
 * - Known key family, corrupt/wrong-version record: `ok: false` and null.
 * - Unknown key: `ok: true, migrated: false, family: null` with the value
 *   unchanged.
 */
function migrateRecord(key, value) {
  const parsed = parseKey(key);
  if (parsed === null) {
    return {
      ok: true,
      value,
      migrated: false,
      family: null,
      from: null,
      to: null,
      reason: OK,
    };
  }
  if (!isPlainObject(value)) return fail(parsed.family);
  const version = readVersion(value);
  if (!version.ok) return fail(parsed.family);
  if (version.value === CURRENT_VERSION) {
    return current(parsed.family, value, CURRENT_VERSION);
  }
  if (version.value !== undefined) {
    // An explicit version other than the current one cannot be read safely:
    // it may come from a newer build, so fail closed instead of rewriting it.
    return fail(parsed.family);
  }
  return MIGRATORS[parsed.family](parsed.handle, value);
}

module.exports = {
  CURRENT_VERSION,
  FAMILIES,
  parseKey,
  migrateRecord,
};
