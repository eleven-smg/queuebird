'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const model = require('../extension/dashboard/settings-model.js');

const NOW = Date.UTC(2026, 10, 30, 9, 0, 0);

function accounts(overrides) {
  return {
    count: 2,
    active: { handle: 'alice', timezone: 'Africa/Lagos' },
    ...overrides,
  };
}

test('reads the version and hydration from the worker ping', () => {
  const state = model.buildSettingsState({
    ping: { ok: true, version: '0.14.0', hydrated: true },
    entries: { profiles: {}, 'warmup:alice': {} },
    accounts: accounts(),
  });
  assert.equal(state.version, '0.14.0');
  assert.equal(state.connected, true);
  assert.equal(state.hydrated, true);
  assert.equal(state.keys, 2);
});

test('an unreachable worker is unknown, not an invented version', () => {
  const state = model.buildSettingsState({
    ping: null,
    entries: {},
    accounts: accounts({ count: 0, active: null }),
  });
  assert.equal(state.version, model.UNKNOWN);
  assert.equal(state.connected, false);
  assert.equal(state.hydrated, false);
  assert.equal(state.profile, 'none');
  assert.equal(state.timezone, '-');
});

test('the active profile and its zone are shown, dry-run is locked on', () => {
  const state = model.buildSettingsState({
    ping: { ok: true, version: '0.14.0', hydrated: true },
    entries: {},
    accounts: accounts(),
  });
  assert.equal(state.profile, '@alice');
  assert.equal(state.timezone, 'Africa/Lagos');
  assert.equal(state.profileCount, 2);
  assert.equal(state.dryRun, 'on (locked)');
});

test('diagnostics carry sorted key names and never their values', () => {
  const entries = {
    'warmup:alice': { value: { plan: { secret: 'do-not-export' } } },
    profiles: { value: { handle: 'alice' } },
  };
  const state = model.buildSettingsState({
    ping: { ok: true, version: '0.14.0', hydrated: true },
    entries,
    accounts: accounts(),
  });
  const result = model.buildDiagnostics({
    now: NOW,
    version: state.version,
    connected: state.connected,
    hydrated: state.hydrated,
    keys: Object.keys(entries),
    profileCount: state.profileCount,
    activeHandle: 'alice',
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.bundle.storage.keys, ['profiles', 'warmup:alice']);
  assert.equal(result.bundle.dryRun, true);
  assert.equal(result.bundle.profiles.active, '@alice');
  assert.equal(result.bundle.generatedAt, '2026-11-30T09:00:00.000Z');
  const text = JSON.stringify(result.bundle);
  assert.equal(text.includes('do-not-export'), false);
  assert.equal(text.includes('handle'), false);
});

test('diagnostics deduplicate keys and drop non-strings', () => {
  const result = model.buildDiagnostics({
    now: NOW,
    keys: ['b', 'a', 'b', 42, '', null],
  });
  assert.deepEqual(result.bundle.storage.keys, ['a', 'b']);
});

test('diagnostics refuse an unreadable clock', () => {
  const missing = model.buildDiagnostics({ keys: [] });
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, 'invalid-now');

  const text = model.buildDiagnostics({ keys: [], now: '2026-11-30' });
  assert.equal(text.reason, 'invalid-now');
});

test('diagnostics default to an unknown version and no active profile', () => {
  const result = model.buildDiagnostics({ now: NOW, keys: [] });
  assert.equal(result.bundle.version, model.UNKNOWN);
  assert.equal(result.bundle.profiles.active, null);
  assert.equal(result.bundle.profiles.count, 0);
  assert.equal(result.bundle.connected, false);
});

test('summarizeLog counts levels and types without copying messages', () => {
  const summary = model.summarizeLog({
    total: 3,
    dropped: 1,
    entries: [
      { level: 'info', type: 'profile-added', message: 'Added @alice' },
      { level: 'info', type: 'profile-selected', message: 'Selected @alice' },
      { level: 'warn', type: 'activity-recorded', message: 'Over cap' },
    ],
  });

  assert.deepEqual(summary, {
    entries: 3,
    dropped: 1,
    levels: { info: 2, warn: 1 },
    types: {
      'profile-added': 1,
      'profile-selected': 1,
      'activity-recorded': 1,
    },
  });
  const text = JSON.stringify(summary);
  assert.equal(text.includes('Added @alice'), false);
  assert.equal(text.includes('Over cap'), false);
});

test('summarizeLog is null for a missing or malformed log', () => {
  assert.equal(model.summarizeLog(null), null);
  assert.equal(model.summarizeLog({ entries: 'nope' }), null);
});

test('diagnostics include a value-free log summary when a log is stored', () => {
  const result = model.buildDiagnostics({
    now: NOW,
    keys: ['log'],
    log: {
      total: 1,
      dropped: 0,
      entries: [
        { level: 'info', type: 'profile-added', message: 'Added @alice', data: { handle: 'alice' } },
      ],
    },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.bundle.log, {
    entries: 1,
    dropped: 0,
    levels: { info: 1 },
    types: { 'profile-added': 1 },
  });
  const text = JSON.stringify(result.bundle);
  assert.equal(text.includes('Added @alice'), false);
  assert.equal(text.includes('handle'), false);
});

test('diagnostics omit the log when none is stored', () => {
  const result = model.buildDiagnostics({ now: NOW, keys: [] });
  assert.equal(result.bundle.log, null);
});

test('buildSettingsState does not mutate its input', () => {
  const source = {
    ping: { ok: true, version: '0.14.0', hydrated: true },
    entries: { profiles: {} },
    accounts: accounts(),
  };
  const before = JSON.stringify(source);
  model.buildSettingsState(source);
  assert.equal(JSON.stringify(source), before);
});
