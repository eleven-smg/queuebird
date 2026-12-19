'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const launcher = require('../scripts/brand-launcher.js');

test('buildLaunchCommand: direct brand without a proxy', () => {
  const built = launcher.buildLaunchCommand({
    name: 'Acme Co',
    dir: 'C:\\qb-brands\\acme',
  });
  assert.equal(built.ok, true);
  assert.equal(
    built.command,
    '"chrome" --user-data-dir="C:\\qb-brands\\acme"'
  );
  assert.equal(built.fileStem, 'Acme-Co');
});

test('buildLaunchCommand: http and socks5 proxies with a custom chrome path', () => {
  const http = launcher.buildLaunchCommand({
    name: 'Acme',
    proxy: 'http=proxy.example.com:8080',
    dir: 'C:\\qb-brands\\acme',
    chromePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  });
  assert.equal(http.ok, true);
  assert.equal(
    http.command,
    '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --user-data-dir="C:\\qb-brands\\acme" --proxy-server="http://proxy.example.com:8080"'
  );

  const socks = launcher.buildLaunchCommand({
    name: 'Brand2',
    proxy: 'socks5=10.0.0.1:1080',
    dir: 'C:\\qb-brands\\brand2',
  });
  assert.equal(socks.ok, true);
  assert.equal(
    socks.command,
    '"chrome" --user-data-dir="C:\\qb-brands\\brand2" --proxy-server="socks5://10.0.0.1:1080"'
  );
});

test('buildLaunchCommand: refusals name the problem', () => {
  const cases = [
    [{ name: '', dir: 'C:\\x' }, 'invalid-name'],
    [{ name: 'x'.repeat(41), dir: 'C:\\x' }, 'invalid-name'],
    [{ name: 'Acme' }, 'invalid-dir'],
    [{ name: 'Acme', dir: 'justname' }, 'invalid-dir'],
    [{ name: 'Acme', dir: 'C:\\x', proxy: 'ftp=h:21' }, 'invalid-proxy'],
    [{ name: 'Acme', dir: 'C:\\x', proxy: 'http=bad host:8080' }, 'invalid-proxy'],
    [{ name: 'Acme', dir: 'C:\\x', proxy: 'http=h:0' }, 'invalid-proxy'],
    [{ name: 'Acme', dir: 'C:\\x', proxy: 'http=h:99999' }, 'invalid-proxy'],
    [{ name: 'Acme', dir: 'C:\\x', proxy: 'http=h' }, 'invalid-proxy'],
    [{}, 'invalid-name'],
  ];
  for (const [input, reason] of cases) {
    const built = launcher.buildLaunchCommand(input);
    assert.equal(built.ok, false, JSON.stringify(input));
    assert.equal(built.reason, reason);
  }
});

test('buildLaunchCommand: hostile input never throws', () => {
  const hostile = {
    get name() {
      throw new Error('boom');
    },
  };
  const built = launcher.buildLaunchCommand(hostile);
  assert.equal(built.ok, false);
  assert.equal(built.reason, 'invalid-input');
});
