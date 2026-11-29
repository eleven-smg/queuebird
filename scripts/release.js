'use strict';

/*
 * Release helpers used by .github/workflows/release.yml.
 *
 *   node scripts/release.js check-tag v0.14.0
 *   node scripts/release.js notes 0.14.0
 *
 * `check-tag` fails when the tag does not match package.json, so a mistyped tag
 * cannot publish a release with the wrong version. `notes` prints the changelog
 * section for that version, which becomes the GitHub release body.
 *
 * No network, no clock, no filesystem writes: input is text, output is text.
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function readPackageVersion(text) {
  try {
    const pkg = JSON.parse(text);
    return typeof pkg.version === 'string' ? pkg.version : null;
  } catch (_) {
    return null;
  }
}

function tagVersion(tag) {
  if (typeof tag !== 'string') return null;
  const match = /^v(\d+\.\d+\.\d+)$/.exec(tag.trim());
  return match ? match[1] : null;
}

/** Compares a tag with the package version. */
function checkTag(tag, packageText) {
  const version = tagVersion(tag);
  if (version === null) {
    return { ok: false, version: null, reason: 'invalid-tag' };
  }
  const current = readPackageVersion(packageText);
  if (current === null) {
    return { ok: false, version, reason: 'invalid-package' };
  }
  if (current !== version) {
    return { ok: false, version, reason: 'version-mismatch' };
  }
  return { ok: true, version, reason: 'ok' };
}

/**
 * Extracts one released section body from a Keep a Changelog file.
 *
 * The heading must be `## [x.y.z] - YYYY-MM-DD`. The body stops at the next
 * `## [` heading or the end of the file. A missing section is an error, not an
 * empty release.
 */
function changelogSection(text, version) {
  if (typeof text !== 'string' || typeof version !== 'string' || version.length === 0) {
    return null;
  }

  const lines = text.split(/\r?\n/);
  let start = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^## \[([^\]]+)\] - \d{4}-\d{2}-\d{2}$/.exec(lines[index]);
    if (match && match[1] === version) {
      start = index + 1;
      break;
    }
  }
  if (start === -1) return null;

  const body = [];
  for (let index = start; index < lines.length; index += 1) {
    if (/^## \[/.test(lines[index])) break;
    body.push(lines[index]);
  }

  const joined = body.join('\n').trim();
  return joined.length > 0 ? joined : null;
}

function run(argv, io) {
  const args = Array.isArray(argv) ? argv : [];
  const command = args[0];
  const input = io || {};

  if (command === 'check-tag') {
    const tag = args[1];
    const packageText =
      typeof input.packageText === 'string'
        ? input.packageText
        : fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8');
    const result = checkTag(tag, packageText);
    if (!result.ok) {
      const message =
        result.reason === 'version-mismatch'
          ? `tag ${tag} does not match package.json ${result.version}`
          : `cannot use tag ${tag}: ${result.reason}`;
      return { code: 1, output: message };
    }
    return { code: 0, output: `tag ${tag} matches package.json` };
  }

  if (command === 'notes') {
    const version = args[1];
    const changelog =
      typeof input.changelogText === 'string'
        ? input.changelogText
        : fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
    const body = changelogSection(changelog, version);
    if (body === null) {
      return { code: 1, output: `no released changelog section for ${version}` };
    }
    return { code: 0, output: body };
  }

  return { code: 2, output: 'usage: node scripts/release.js <check-tag|notes> <value>' };
}

if (require.main === module) {
  const result = run(process.argv.slice(2));
  if (result.code !== 0) {
    console.error(result.output);
  } else {
    console.log(result.output);
  }
  process.exitCode = result.code;
}

module.exports = { tagVersion, readPackageVersion, checkTag, changelogSection, run };
