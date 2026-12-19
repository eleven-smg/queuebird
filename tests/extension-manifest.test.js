'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const manifest = JSON.parse(
  fs.readFileSync(path.join(root, 'extension', 'manifest.json'), 'utf8')
);
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

// `proxy` is deliberate: the brand-proxy guard reads the browser's effective
// proxy (chrome.proxy.settings.get) before every live action and refuses a
// mismatch. It adds a Chrome permission warning ("Read and change your proxy
// settings" family) — if that trade-off is ever rejected, remove the proxy
// field and core/proxy.js together, not just the permission.
const ALLOWED_PERMISSIONS = new Set(['storage', 'alarms', 'proxy']);
const ALLOWED_HOSTS = new Set(['https://x.com/*', 'https://twitter.com/*']);

test('manifest is MV3 and matches the package version', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.version, pkg.version);
  assert.equal(typeof manifest.name, 'string');
  assert.equal(typeof manifest.description, 'string');
});

test('permissions stay within storage, alarms and X host access', () => {
  const permissions = manifest.permissions || [];
  const hosts = manifest.host_permissions || [];

  for (const permission of permissions) {
    assert.ok(
      ALLOWED_PERMISSIONS.has(permission),
      `unexpected permission: ${permission}`
    );
  }
  for (const host of hosts) {
    assert.ok(ALLOWED_HOSTS.has(host), `unexpected host permission: ${host}`);
  }
  assert.ok(permissions.includes('storage'));
});

test('content scripts run only on X and load packaged files', () => {
  const scripts = manifest.content_scripts || [];

  assert.equal(scripts.length, 1);
  const [entry] = scripts;
  assert.deepEqual(entry.matches, ['https://x.com/*', 'https://twitter.com/*']);
  assert.deepEqual(entry.js, [
    'vendor/queuebird-core.js',
    'src/messages.js',
    'src/launcher.js',
    'src/publish-adapter.js',
    'src/content.js',
  ]);
  assert.equal(entry.run_at, 'document_idle');
  for (const file of entry.js) {
    assert.ok(
      fs.existsSync(path.join(root, 'extension', file)),
      `missing content script: ${file}`
    );
  }
});

test('manifest does not request remote code or broad host access', () => {
  const raw = JSON.stringify(manifest);

  assert.equal(manifest.content_security_policy, undefined);
  assert.equal(manifest.web_accessible_resources, undefined);
  assert.equal(raw.includes('http://'), false);
  assert.equal(raw.includes('<all_urls>'), false);
});

test('every manifest entry point exists on disk', () => {
  const entries = [];
  if (manifest.background && manifest.background.service_worker) {
    entries.push(manifest.background.service_worker);
  }
  for (const script of manifest.content_scripts || []) {
    for (const file of script.js || []) entries.push(file);
  }
  if (manifest.action && manifest.action.default_popup) {
    entries.push(manifest.action.default_popup);
  }

  for (const entry of entries) {
    assert.ok(
      fs.existsSync(path.join(root, 'extension', entry)),
      `missing manifest entry point: ${entry}`
    );
  }
});
