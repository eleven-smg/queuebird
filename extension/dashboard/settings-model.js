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

  return { buildSettingsState, buildDiagnostics, summarizeLog, OK, INVALID, UNKNOWN };
});
