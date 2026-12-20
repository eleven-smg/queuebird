'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { build, EXTENSION } = require('../scripts/build-extension.js');

const root = path.resolve(__dirname, '..');
const files = build();

test('the committed dashboard and vendor bundle match a fresh build', () => {
  for (const [name, content] of Object.entries(files)) {
    const actual = fs
      .readFileSync(path.join(EXTENSION, name), 'utf8')
      .replace(/\r\n/g, '\n');
    assert.equal(actual, content, `${name} is stale; run npm run build`);
  }
});

test('the dashboard keeps all ten workspaces', () => {
  const html = files['dashboard/index.html'];

  for (const workspace of [
    'accounts',
    'sources',
    'library',
    'plan',
    'publish',
    'communities',
    'dm',
    'analytics',
    'cleanup',
    'settings',
  ]) {
    assert.match(html, new RegExp(`id="${workspace}"`));
    assert.match(html, new RegExp(`href="#${workspace}"`));
  }
});

test('the dashboard loads only packaged scripts and no remote code', () => {
  const html = files['dashboard/index.html'];

  assert.match(html, /<script src="shell\.js"><\/script>/);
  assert.match(html, /<script src="\.\.\/src\/messages\.js"><\/script>/);
  assert.match(html, /<script src="\.\.\/src\/dashboard-model\.js"><\/script>/);
  assert.match(html, /<script src="live\.js"><\/script>/);
  assert.equal(/https?:\/\//.test(html), false);
  assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/.test(html), false);
});

test('the dashboard does not keep the prototype placeholder wording', () => {
  const html = files['dashboard/index.html'];

  assert.match(html, /<title>Queuebird<\/title>/);
  assert.match(html, /<p class="brand-note">Desktop shell<\/p>/);
  assert.equal(html.includes('synthetic data only'), false);
});

test('the vendored core bundle is identical to dist', () => {
  const dist = fs
    .readFileSync(path.join(root, 'dist', 'queuebird-core.js'), 'utf8')
    .replace(/\r\n/g, '\n');

  assert.equal(files['vendor/queuebird-core.js'], dist);
  assert.match(dist, /root\.QueuebirdCore = \{/);
});

test('every script the dashboard loads exists in the package', () => {
  const html = files['dashboard/index.html'];
  const sources = Array.from(html.matchAll(/<script src="([^"]+)"/g)).map((m) => m[1]);

  for (const source of sources) {
    const target = path.resolve(path.join(EXTENSION, 'dashboard'), source);
    assert.ok(fs.existsSync(target), `missing script: ${source}`);
  }
});
