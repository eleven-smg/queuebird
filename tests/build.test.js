'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { buildBundle, OUT_FILE } = require('../scripts/build.js');

const root = path.resolve(__dirname, '..');
const coreFiles = fs
  .readdirSync(path.join(root, 'core'))
  .filter((name) => name.endsWith('.js'))
  .sort();

test('bundle includes every core module and is deterministic', () => {
  const first = buildBundle();
  const second = buildBundle();

  assert.equal(first.code, second.code);
  assert.deepEqual(
    first.modules,
    coreFiles.map((name) => name.slice(0, -3))
  );

  for (const id of first.modules) {
    assert.match(first.code, new RegExp(`factories\\['${id}'\\]`));
    assert.match(first.code, new RegExp(`"${id}": load\\('${id}'\\)`));
  }
});

test('bundle compiles and exposes the core API', () => {
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(buildBundle().code, sandbox);

  const core = sandbox.QueuebirdCore;
  assert.equal(typeof core.availability.classify, 'function');
  assert.equal(typeof core.plan.buildPlan, 'function');
  assert.equal(typeof core.queue.dedupe, 'function');
  assert.equal(typeof core.spread.spread, 'function');
  assert.equal(typeof core.storage.createStore, 'function');
  assert.equal(typeof core.url.parseStatusUrl, 'function');
  assert.equal(
    core.url.parseStatusUrl('https://x.com/alice/status/123').ok,
    true
  );
});

test('the committed bundle matches a fresh build', () => {
  const current = fs.readFileSync(OUT_FILE, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(current, buildBundle().code);
});
