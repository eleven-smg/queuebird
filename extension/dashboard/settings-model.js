(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.QueuebirdSettingsModel = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Settings view model.
   *
   * Turns the dashboard snapshot into the environment facts the Settings
   * workspace shows, and builds a local diagnostics bundle.
   *
   * The bundle carries key names and counts, never stored values: a profile
   * book, warm-up usage and scan results stay on the machine. Dry-run is a
   * constant here because this build has no live path.
   */

  const OK = 'ok';
  const INVALID = 'invalid';
  const UNKNOWN = 'unknown';
  const INVALID_INPUT = 'invalid-input';
  const INVALID_JSON = 'invalid-json';
  const INVALID_BACKUP = 'invalid-backup';
  const TOO_LARGE = 'too-large';
  const BACKUP_SCHEMA = 2;
  const MAX_BACKUP_TEXT = 512 * 1024;
  const BACKUP_KEY = /^(profiles|log|warmup:[a-z0-9_]{1,15})$/;

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function readString(value) {
    return typeof value === 'string' && value.length > 0 ? value : null;
  }

  function buildSettingsState(source) {
    const input = isRecord(source) ? source : {};
    const ping = isRecord(input.ping) ? input.ping : null;
    const accounts = isRecord(input.accounts) ? input.accounts : null;
    const active = accounts && isRecord(accounts.active) ? accounts.active : null;
    const entries = isRecord(input.entries) ? input.entries : {};

    return {
      ok: true,
      state: OK,
      version: ping ? readString(ping.version) || UNKNOWN : UNKNOWN,
      channel: 'unpacked extension',
      connected: !!(ping && ping.ok === true),
      hydrated: !!(ping && ping.hydrated === true),
      dryRun: 'on (locked)',
      keys: Object.keys(entries).length,
      profileCount: accounts && Number.isInteger(accounts.count) ? accounts.count : 0,
      profile: active ? '@' + active.handle : 'none',
      timezone: active ? active.timezone : '-',
    };
  }

  /**
   * Builds the diagnostics bundle.
   *
   * `now` is epoch milliseconds. Key names are sorted for a stable diff; the
   * values behind them are never read.
   */

  /**
   * Counts entries by level and type without copying messages or data.
   * The diagnostics bundle can say how much is logged, never what was said.
   */
  function summarizeLog(value) {
    if (!isRecord(value) || !Array.isArray(value.entries)) return null;

    const levels = {};
    const types = {};
    for (const entry of value.entries) {
      if (!isRecord(entry)) continue;
      if (typeof entry.level === 'string' && entry.level.length > 0) {
        levels[entry.level] = (levels[entry.level] || 0) + 1;
      }
      if (typeof entry.type === 'string' && entry.type.length > 0) {
        types[entry.type] = (types[entry.type] || 0) + 1;
      }
    }

    return {
      entries: Number.isInteger(value.total) ? value.total : value.entries.length,
      dropped: Number.isInteger(value.dropped) ? value.dropped : 0,
      levels,
      types,
    };
  }

  function buildDiagnostics(source) {
    if (!isRecord(source)) return { ok: false, reason: INVALID, bundle: null };
    if (typeof source.now !== 'number' || !Number.isFinite(source.now)) {
      return { ok: false, reason: 'invalid-now', bundle: null };
    }

    const keys = Array.isArray(source.keys)
      ? source.keys.filter((key) => typeof key === 'string' && key.length > 0)
      : [];
    const unique = Array.from(new Set(keys)).sort();

    return {
      ok: true,
      reason: OK,
      bundle: {
        schema: 1,
        product: 'queuebird',
        generatedAt: new Date(source.now).toISOString(),
        version: readString(source.version) || UNKNOWN,
        channel: 'unpacked extension',
        connected: source.connected === true,
        hydrated: source.hydrated === true,
        dryRun: true,
        storage: {
          area: 'local',
          prefix: 'qb:',
          keys: unique,
        },
        profiles: {
          count: Number.isInteger(source.profileCount) ? source.profileCount : 0,
          active: readString(source.activeHandle) ? '@' + source.activeHandle : null,
        },
        log: summarizeLog(source.log),
      },
    };
  }

  /**
   * Builds a user-initiated backup of the `qb:` records this build writes.
   *
   * Unlike diagnostics, a backup contains stored values. It exists so the user
   * can move profiles, warm-up plans and the activity log between machines.
   * `now` is epoch milliseconds; entries are sorted by key.
   */
  function buildBackup(source) {
    if (!isRecord(source)) return { ok: false, reason: INVALID, bundle: null };
    if (typeof source.now !== 'number' || !Number.isFinite(source.now)) {
      return { ok: false, reason: 'invalid-now', bundle: null };
    }

    const entries = isRecord(source.entries) ? source.entries : {};
    const list = [];
    for (const key of Object.keys(entries).sort()) {
      if (!BACKUP_KEY.test(key)) continue;
      const entry = entries[key];
      if (!isRecord(entry) || !isRecord(entry.value)) continue;
      list.push({ key, value: entry.value });
    }

    return {
      ok: true,
      reason: OK,
      bundle: {
        schema: BACKUP_SCHEMA,
        product: 'queuebird',
        kind: 'backup',
        generatedAt: new Date(source.now).toISOString(),
        entries: list,
      },
    };
  }

  /**
   * Parses a pasted backup.
   *
   * Nothing is written until the whole file validates: schema, product, every
   * key, every value and no duplicates. A bad entry names its index.
   */
  function parseBackup(text) {
    if (typeof text !== 'string') {
      return { ok: false, entries: null, reason: INVALID_INPUT, index: null };
    }
    if (text.length > MAX_BACKUP_TEXT) {
      return { ok: false, entries: null, reason: TOO_LARGE, index: null };
    }

    let payload;
    try {
      payload = JSON.parse(text);
    } catch (_) {
      return { ok: false, entries: null, reason: INVALID_JSON, index: null };
    }

    if (
      !isRecord(payload) ||
      payload.product !== 'queuebird' ||
      payload.kind !== 'backup'
    ) {
      return { ok: false, entries: null, reason: INVALID_BACKUP, index: null };
    }
    if (payload.schema !== BACKUP_SCHEMA) {
      return { ok: false, entries: null, reason: 'unsupported-schema', index: null };
    }
    if (!Array.isArray(payload.entries) || payload.entries.length === 0) {
      return { ok: false, entries: null, reason: 'empty-backup', index: null };
    }

    const seen = new Set();
    const entries = [];
    for (let index = 0; index < payload.entries.length; index += 1) {
      const entry = payload.entries[index];
      if (
        !isRecord(entry) ||
        typeof entry.key !== 'string' ||
        !BACKUP_KEY.test(entry.key) ||
        !isRecord(entry.value)
      ) {
        return { ok: false, entries: null, reason: 'invalid-entry', index };
      }
      if (seen.has(entry.key)) {
        return { ok: false, entries: null, reason: 'duplicate-key', index };
      }
      seen.add(entry.key);
      entries.push({ key: entry.key, value: entry.value });
    }

    return { ok: true, entries, reason: OK, index: null };
  }

  /**
   * Describes what restoring `entries` would change.
   *
   * Additions expect revision 0; overwrites expect the current revision. A
   * corrupt current record is still replaced only when the caller passes its
   * revision, so the page cannot silently clobber a record it misread.
   */
  function planRestore(currentEntries, entries) {
    const current = isRecord(currentEntries) ? currentEntries : {};
    const list = Array.isArray(entries) ? entries : [];
    const additions = [];
    const overwrites = [];

    for (const entry of list) {
      if (!isRecord(entry) || typeof entry.key !== 'string') {
        return { ok: false, reason: 'invalid-entry', additions: null, overwrites: null };
      }
      const existing = current[entry.key];
      if (existing === undefined || existing === null) {
        additions.push({ key: entry.key, value: entry.value, expectedRevision: 0 });
      } else {
        const revision =
          isRecord(existing) && Number.isInteger(existing.revision) ? existing.revision : 0;
        overwrites.push({
          key: entry.key,
          value: entry.value,
          expectedRevision: revision,
        });
      }
    }

    return { ok: true, reason: OK, additions, overwrites };
  }

  return {
    buildSettingsState,
    buildDiagnostics,
    summarizeLog,
    buildBackup,
    parseBackup,
    planRestore,
    OK,
    INVALID,
    UNKNOWN,
    INVALID_INPUT,
    INVALID_JSON,
    INVALID_BACKUP,
    TOO_LARGE,
    BACKUP_SCHEMA,
    MAX_BACKUP_TEXT,
  };
});
