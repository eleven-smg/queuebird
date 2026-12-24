'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extension/manifest.json'), 'utf8'));

function metadata(source) {
  const end = source.indexOf('// ==/UserScript==');
  assert.ok(end > 0, 'userscript metadata block must exist');
  const fields = new Map();
  for (const line of source.slice(0, end).split(/\r?\n/)) {
    const match = /^\/\/\s*(@[A-Za-z]+)\s+(.+?)\s*$/.exec(line);
    if (match && !fields.has(match[1])) fields.set(match[1], match[2]);
  }
  return fields;
}

test('the userscript auto-update channel is the stable raw file on main', () => {
  const source = fs.readFileSync(path.join(root, 'src', 'x-bulk-scheduler.user.js'), 'utf8');
  const fields = metadata(source);
  const stable =
    'https://raw.githubusercontent.com/eleven-smg/queuebird/main/src/x-bulk-scheduler.user.js';

  assert.equal(fields.get('@updateURL'), stable);
  assert.equal(fields.get('@downloadURL'), stable);
  assert.equal(fields.get('@version'), pkg.version);
  assert.equal(manifest.version, pkg.version);
  assert.equal(fields.get('@match') !== undefined, true);
});

test('the Preview channel workflow mirrors main to the preview branch', () => {
  const workflow = fs.readFileSync(
    path.join(root, '.github', 'workflows', 'preview.yml'),
    'utf8'
  );
  assert.match(workflow, /on:\s*\n\s*push:\s*\n\s*branches:\s*\[main\]/);
  assert.match(workflow, /git push origin HEAD:refs\/heads\/preview --force/);
});

test('the built dashboard shows version facts and the legacy build notice', () => {
  const html = fs.readFileSync(path.join(root, 'extension', 'dashboard', 'index.html'), 'utf8');
  assert.match(html, /data-settings="version"/);
  assert.match(html, /data-settings="channel"/);
  assert.match(html, /data-legacy-notice/);
  assert.match(html, /Legacy build notice:/);
  assert.match(html, /src\/x-bulk-scheduler\.user\.js/);
});

test('the prototype shell contains no absolute http(s) text', () => {
  const shell = fs.readFileSync(path.join(root, 'docs', 'prototype', 'shell.html'), 'utf8');
  assert.equal(/https?:\/\//.test(shell), false);
});
