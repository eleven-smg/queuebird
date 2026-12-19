'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const proxy = require('../core/proxy.js');

const HTTP_PROXY = { type: 'http', host: 'proxy.example.com', port: 8080 };
const SOCKS_PROXY = { type: 'socks5', host: '10.0.0.1', port: 1080 };

test('browserProxy parses fixed_servers rules from chrome.proxy details', () => {
  const parsed = proxy.browserProxy({
    value: {
      mode: 'fixed_servers',
      rules: { singleProxy: { scheme: 'http', host: 'Proxy.Example.com', port: 8080 } },
    },
    levelOfControl: 'controlled_by_other_extensions',
  });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.mode, 'fixed_servers');
  assert.deepEqual(parsed.proxy, { type: 'http', host: 'Proxy.Example.com', port: 8080 });
});

test('browserProxy falls back to proxyForHttp and proxyForHttps rules', () => {
  const viaHttp = proxy.browserProxy({
    value: { mode: 'fixed_servers', rules: { proxyForHttp: { scheme: 'socks5', host: '10.0.0.1', port: '1080' } } },
  });
  assert.deepEqual(viaHttp.proxy, { type: 'socks5', host: '10.0.0.1', port: 1080 });

  const viaHttps = proxy.browserProxy({
    value: { mode: 'fixed_servers', rules: { proxyForHttps: { scheme: 'http', host: 'h', port: 1 } } },
  });
  assert.deepEqual(viaHttps.proxy, { type: 'http', host: 'h', port: 1 });
});

test('browserProxy reports other modes without a rule and unknown input as unreadable', () => {
  assert.deepEqual(proxy.browserProxy({ value: { mode: 'direct' } }), {
    ok: true, mode: 'direct', proxy: null, levelOfControl: null, reason: proxy.OK,
  });
  const system = proxy.browserProxy({ value: { mode: 'system' } });
  assert.equal(system.mode, 'system');
  assert.equal(system.proxy, null);

  for (const bad of [null, undefined, 'x', {}, { value: null }, { value: { mode: 5 } }, { value: { mode: 'nonsense' } }]) {
    const parsed = proxy.browserProxy(bad);
    assert.equal(parsed.ok, false);
    assert.equal(parsed.reason, proxy.BROWSER_UNREADABLE);
    assert.equal(parsed.mode, 'unknown');
  }
});

test('browserProxy: fixed_servers with an unreadable rule keeps mode but no proxy', () => {
  const parsed = proxy.browserProxy({ value: { mode: 'fixed_servers', rules: {} } });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.mode, 'fixed_servers');
  assert.equal(parsed.proxy, null);

  const badScheme = proxy.browserProxy({
    value: { mode: 'fixed_servers', rules: { singleProxy: { scheme: 'martian', host: 'h', port: 80 } } },
  });
  assert.equal(badScheme.proxy, null);

  const hostile = proxy.browserProxy({
    get value() { throw new Error('boom'); },
  });
  assert.equal(hostile.ok, false);
  assert.equal(hostile.reason, proxy.BROWSER_UNREADABLE);
});

test('proxyGate: no configured proxy always allows', () => {
  for (const profileProxy of [null, undefined]) {
    for (const browser of [
      proxy.browserProxy({ value: { mode: 'direct' } }),
      proxy.browserProxy({ value: { mode: 'system' } }),
      null,
      undefined,
    ]) {
      const gate = proxy.proxyGate({ profileProxy, browser });
      assert.equal(gate.ok, true);
      assert.equal(gate.decision, 'allow');
      assert.equal(gate.reason, proxy.NO_PROFILE_PROXY);
    }
  }
});

test('proxyGate: matching fixed_servers rule allows', () => {
  const gate = proxy.proxyGate({
    profileProxy: HTTP_PROXY,
    browser: proxy.browserProxy({
      value: { mode: 'fixed_servers', rules: { singleProxy: { scheme: 'http', host: 'PROXY.example.COM', port: 8080 } } },
    }),
  });
  assert.equal(gate.ok, true);
  assert.equal(gate.reason, proxy.PROXY_MATCH);
});

test('proxyGate: direct browser or a different rule is a mismatch', () => {
  const direct = proxy.proxyGate({
    profileProxy: HTTP_PROXY,
    browser: proxy.browserProxy({ value: { mode: 'direct' } }),
  });
  assert.equal(direct.ok, false);
  assert.equal(direct.reason, proxy.PROXY_MISMATCH);

  const otherProxy = proxy.proxyGate({
    profileProxy: HTTP_PROXY,
    browser: proxy.browserProxy({
      value: { mode: 'fixed_servers', rules: { singleProxy: { scheme: 'http', host: 'other.example.com', port: 8080 } } },
    }),
  });
  assert.equal(otherProxy.reason, proxy.PROXY_MISMATCH);

  const otherPort = proxy.proxyGate({
    profileProxy: HTTP_PROXY,
    browser: proxy.browserProxy({
      value: { mode: 'fixed_servers', rules: { singleProxy: { scheme: 'http', host: 'proxy.example.com', port: 3128 } } },
    }),
  });
  assert.equal(otherPort.reason, proxy.PROXY_MISMATCH);

  const otherType = proxy.proxyGate({
    profileProxy: HTTP_PROXY,
    browser: proxy.browserProxy({
      value: { mode: 'fixed_servers', rules: { singleProxy: { scheme: 'socks5', host: 'proxy.example.com', port: 8080 } } },
    }),
  });
  assert.equal(otherType.reason, proxy.PROXY_MISMATCH);
});

test('proxyGate: unverifiable browser states block', () => {
  for (const mode of ['system', 'auto_detect', 'pac_script']) {
    const gate = proxy.proxyGate({
      profileProxy: SOCKS_PROXY,
      browser: proxy.browserProxy({ value: { mode } }),
    });
    assert.equal(gate.ok, false);
    assert.equal(gate.reason, proxy.PROXY_UNVERIFIED);
  }

  const hiddenRule = proxy.proxyGate({
    profileProxy: SOCKS_PROXY,
    browser: proxy.browserProxy({ value: { mode: 'fixed_servers', rules: {} } }),
  });
  assert.equal(hiddenRule.reason, proxy.PROXY_UNVERIFIED);

  const unreadable = proxy.proxyGate({ profileProxy: SOCKS_PROXY, browser: null });
  assert.equal(unreadable.reason, proxy.PROXY_UNKNOWN);

  const failedRead = proxy.proxyGate({
    profileProxy: SOCKS_PROXY,
    browser: { ok: false, mode: 'unknown', proxy: null },
  });
  assert.equal(failedRead.reason, proxy.PROXY_UNKNOWN);
});

test('proxyGate refuses malformed or hostile input without throwing', () => {
  for (const bad of [null, 'x', 5, { profileProxy: { type: 'ftp', host: 'h', port: 21 }, browser: null }]) {
    const gate = proxy.proxyGate(bad);
    assert.equal(gate.ok, false);
    assert.equal(gate.decision, 'block');
  }
  const hostile = proxy.proxyGate({
    get profileProxy() { throw new Error('boom'); },
    browser: null,
  });
  assert.equal(hostile.reason, proxy.INVALID_INPUT);
});

test('formatProxy and formatBrowser render user-facing text', () => {
  assert.equal(proxy.formatProxy(null), 'direct');
  assert.equal(proxy.formatProxy(undefined), 'direct');
  assert.equal(proxy.formatProxy(HTTP_PROXY), 'http proxy.example.com:8080');
  assert.equal(proxy.formatProxy({ type: 'http' }), 'direct');

  assert.equal(proxy.formatBrowser(null), 'unreadable');
  assert.equal(proxy.formatBrowser({ ok: false, mode: 'unknown' }), 'unreadable');
  assert.equal(proxy.formatBrowser(proxy.browserProxy({ value: { mode: 'direct' } })), 'direct');
  assert.equal(proxy.formatBrowser(proxy.browserProxy({ value: { mode: 'system' } })), 'system');
  assert.equal(
    proxy.formatBrowser(proxy.browserProxy({ value: { mode: 'fixed_servers', rules: { singleProxy: { scheme: 'http', host: 'p', port: 80 } } } })),
    'http p:80'
  );
  assert.equal(
    proxy.formatBrowser(proxy.browserProxy({ value: { mode: 'fixed_servers', rules: {} } })),
    'fixed (unreadable rule)'
  );
});
