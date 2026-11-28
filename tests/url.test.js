'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseStatusUrl, isSupportedSourceUrl } = require('../core/url.js');

function assertInvalid(input) {
  const result = parseStatusUrl(input);
  assert.equal(result.ok, false);
  assert.equal(result.id, null);
  assert.equal(result.author, null);
  assert.equal(result.media, null);
  assert.equal(result.canonical, null);
  assert.equal(typeof result.reason, 'string');
  assert.notEqual(result.reason.length, 0);
}

test('accepted URL shapes return the expected fields', () => {
  const cases = [
    {
      url: 'https://x.com/alice/status/123',
      id: '123',
      author: 'alice',
      media: null,
      canonical: 'https://x.com/alice/status/123',
    },
    {
      url: 'https://twitter.com/Bob_1/status/456',
      id: '456',
      author: 'Bob_1',
      media: null,
      canonical: 'https://x.com/Bob_1/status/456',
    },
    {
      url: 'https://x.com/i/status/789',
      id: '789',
      author: null,
      media: null,
      canonical: 'https://x.com/i/status/789',
    },
    {
      url: 'https://x.com/alice/status/123/video/1',
      id: '123',
      author: 'alice',
      media: 'video',
      canonical: 'https://x.com/alice/status/123',
    },
  ];

  for (const { url, ...expected } of cases) {
    assert.deepEqual(parseStatusUrl(url), {
      ok: true,
      ...expected,
      reason: 'ok',
    });
  }
});

test('media suffixes set media and are removed from canonical URLs', () => {
  for (const media of ['video', 'photo']) {
    const result = parseStatusUrl(
      `https://twitter.com/Alice/status/123/${media}/1`,
    );
    assert.equal(result.ok, true);
    assert.equal(result.media, media);
    assert.equal(result.canonical, 'https://x.com/Alice/status/123');
  }
});

test('insecure, protocol-relative, and javascript URLs are rejected', () => {
  for (const url of [
    'http://x.com/alice/status/123',
    '//x.com/alice/status/123',
    'javascript:alert(1)',
    'data:text/plain,hello',
  ]) {
    assertInvalid(url);
  }
});

test('similar but unsupported hostnames are rejected', () => {
  for (const host of ['www.x.com', 'mobile.x.com', 'x.com.evil.test']) {
    assertInvalid(`https://${host}/alice/status/123`);
  }
});

test('query strings and fragments are rejected', () => {
  for (const suffix of ['?s=1', '#post', '?', '#']) {
    assertInvalid(`https://x.com/alice/status/123${suffix}`);
  }
});

test('userinfo and explicit ports are rejected', () => {
  for (const url of [
    'https://user@x.com/alice/status/123',
    'https://x.com:443/alice/status/123',
    'https://x.com/alice/status/123@anything',
    'https://x.com/alice/status/123:443',
  ]) {
    assertInvalid(url);
  }
});

test('dot segments, backslashes, whitespace, and encoding are rejected', () => {
  for (const url of [
    'https://x.com/alice/../bob/status/123',
    'https://x.com/alice/./status/123',
    'https://x.com\\alice\\status\\123',
    'https://x.com/alice/status/123 ',
    'https://x.com/alice/status/\t123',
    'https://x.com/alice/status/123\u0000',
    'https://x.com/alice/status/123\u0085',
    'https://x%2ecom/alice/status/123',
    'https://x.com/alice%2fstatus/123',
    'https://x.com/%40alice/status/123',
  ]) {
    assertInvalid(url);
  }
});

test('invalid status IDs are rejected', () => {
  for (const id of ['abc', '12a', '01', '0', '12345678901234567890']) {
    assertInvalid(`https://x.com/alice/status/${id}`);
  }
});

test('invalid media indexes and bare trailing slashes are rejected', () => {
  for (const suffix of ['/video/2', '/photo/0', '/', '/video/1/']) {
    assertInvalid(`https://x.com/alice/status/123${suffix}`);
  }
});

test('non-string and overlong inputs never throw and are rejected', () => {
  const inputs = [
    null,
    undefined,
    123,
    123n,
    true,
    Symbol('url'),
    {},
    { toString() { throw new Error('must not convert'); } },
    '',
    'x'.repeat(301),
  ];

  for (const input of inputs) {
    assert.doesNotThrow(() => assertInvalid(input));
  }
});

test('isSupportedSourceUrl agrees with parseStatusUrl', () => {
  const inputs = [
    'https://x.com/alice/status/123',
    'https://twitter.com/i/status/9/photo/1',
    'https://x.com/alice/status/01',
    'https://x.com/alice/status/123?x=1',
    null,
    Symbol('url'),
  ];

  for (const input of inputs) {
    assert.equal(isSupportedSourceUrl(input), parseStatusUrl(input).ok);
  }
});

test('valid canonical URLs round-trip', () => {
  for (const input of [
    'HTTPS://TWITTER.COM/Alice/status/123/photo/1',
    'https://x.com/i/status/9999999999999999999/video/1',
  ]) {
    const first = parseStatusUrl(input);
    assert.equal(first.ok, true);
    const second = parseStatusUrl(first.canonical);
    assert.equal(second.ok, true);
    assert.equal(second.id, first.id);
    assert.equal(second.author, first.author);
    assert.equal(second.media, null);
    assert.equal(second.canonical, first.canonical);
  }
});

test('author length and characters follow the stated boundaries', () => {
  assert.equal(
    parseStatusUrl('https://x.com/Abcdefghijklm_1/status/1').ok,
    true,
  );
  for (const author of ['', 'abcdefghijklmnop', 'alice-name', 'é']) {
    assertInvalid(`https://x.com/${author}/status/1`);
  }
});

test('path components are literal and case-sensitive', () => {
  for (const url of [
    'https://x.com/alice/Status/123',
    'https://x.com/alice/status/123/Video/1',
    'https://x.com/alice/status/123/photo/01',
    'https://x.com/alice/status/123/extra',
    'https://x.com//alice/status/123',
  ]) {
    assertInvalid(url);
  }
});

test('a well-known public post parses on both supported hosts', () => {
  // Jack Dorsey's first public tweet, status 20. Shape check only: no network
  // access and no live-X verification is claimed.
  const result = parseStatusUrl('https://x.com/jack/status/20');
  assert.deepEqual(result, {
    ok: true,
    id: '20',
    author: 'jack',
    media: null,
    canonical: 'https://x.com/jack/status/20',
    reason: 'ok',
  });
  assert.deepEqual(
    parseStatusUrl('https://twitter.com/jack/status/20'),
    result
  );
});
