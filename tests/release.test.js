'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { tagVersion, readPackageVersion, checkTag, changelogSection, run } = require('../scripts/release.js');

const CHANGELOG = `# Changelog

## [Unreleased]

Nothing yet.

## [0.14.0] - 2026-11-29

### Added

- One thing.
- Another thing.

### Changed

- A change.

## [0.13.1] - 2026-09-26

- Old thing.
`;

test('tagVersion accepts only vX.Y.Z', () => {
  assert.equal(tagVersion('v0.14.0'), '0.14.0');
  assert.equal(tagVersion(' v1.2.3 '), '1.2.3');
  assert.equal(tagVersion('0.14.0'), null);
  assert.equal(tagVersion('v0.14'), null);
  assert.equal(tagVersion('v0.14.0-rc.1'), null);
  assert.equal(tagVersion(null), null);
});

test('readPackageVersion returns the version or null', () => {
  assert.equal(readPackageVersion('{"version":"0.14.0"}'), '0.14.0');
  assert.equal(readPackageVersion('{"name":"x"}'), null);
  assert.equal(readPackageVersion('not json'), null);
});

test('checkTag accepts a matching tag and rejects everything else', () => {
  const pkg = '{"version":"0.14.0"}';

  assert.deepEqual(checkTag('v0.14.0', pkg), { ok: true, version: '0.14.0', reason: 'ok' });
  assert.deepEqual(checkTag('v0.14.1', pkg), {
    ok: false,
    version: '0.14.1',
    reason: 'version-mismatch',
  });
  assert.equal(checkTag('0.14.0', pkg).reason, 'invalid-tag');
  assert.equal(checkTag('v0.14.0', 'not json').reason, 'invalid-package');
});

test('changelogSection returns the body of one released version', () => {
  const body = changelogSection(CHANGELOG, '0.14.0');

  assert.match(body, /^### Added/m);
  assert.match(body, /- One thing\./);
  assert.match(body, /### Changed/);
  assert.doesNotMatch(body, /Old thing/);
  assert.doesNotMatch(body, /^## \[/m);
});

test('changelogSection never returns the Unreleased section', () => {
  assert.equal(changelogSection(CHANGELOG, 'Unreleased'), null);
});

test('changelogSection returns null for a missing or empty version', () => {
  assert.equal(changelogSection(CHANGELOG, '9.9.9'), null);
  assert.equal(changelogSection(CHANGELOG, ''), null);
  assert.equal(changelogSection(CHANGELOG, null), null);
  assert.equal(changelogSection('## [1.0.0] - 2026-01-01\n\n## [0.9.0] - 2025-01-01', '1.0.0'), null);
});

test('run check-tag succeeds and fails with a message', () => {
  const ok = run(['check-tag', 'v0.14.0'], { packageText: '{"version":"0.14.0"}' });
  assert.equal(ok.code, 0);
  assert.match(ok.output, /matches/);

  const bad = run(['check-tag', 'v0.15.0'], { packageText: '{"version":"0.14.0"}' });
  assert.equal(bad.code, 1);
  assert.match(bad.output, /does not match/);
});

test('run notes prints the section or fails', () => {
  const ok = run(['notes', '0.14.0'], { changelogText: CHANGELOG });
  assert.equal(ok.code, 0);
  assert.match(ok.output, /One thing/);

  const bad = run(['notes', '9.9.9'], { changelogText: CHANGELOG });
  assert.equal(bad.code, 1);
  assert.match(bad.output, /no released changelog section/);
});

test('run rejects an unknown command', () => {
  assert.equal(run(['nope']).code, 2);
  assert.equal(run([]).code, 2);
});
