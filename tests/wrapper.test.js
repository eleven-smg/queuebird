'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const wrapper = require('../core/wrapper.js');

const ID = '1771025442095247569';

test('the syndication token is stable and the URL carries it', () => {
  assert.equal(wrapper.syndicationToken(ID), '4aju9b7tu6l');
  assert.equal(
    wrapper.syndicationUrl(ID),
    'https://cdn.syndication.twimg.com/tweet-result?id=' +
      ID +
      '&lang=en&token=4aju9b7tu6l'
  );
});

test('the token refuses a non-numeric or empty id', () => {
  for (const bad of ['', '  ', 'abc', '12a34', null, undefined, 12.5, -1]) {
    assert.equal(wrapper.syndicationToken(bad), null);
    assert.equal(wrapper.syndicationUrl(bad), null);
  }
});

test('relative status hrefs parse with an author', () => {
  assert.deepEqual(wrapper.parseStatusHref('/openai/status/' + ID), {
    id: ID,
    author: 'openai',
  });
  assert.deepEqual(wrapper.parseStatusHref('/openai/status/' + ID + '/photo/1'), {
    id: ID,
    author: 'openai',
  });
  assert.deepEqual(wrapper.parseStatusHref('/openai/status/' + ID + '/video/1'), {
    id: ID,
    author: 'openai',
  });
});

test('the i and web routes carry no author', () => {
  assert.deepEqual(wrapper.parseStatusHref('/i/status/' + ID), { id: ID, author: null });
  assert.deepEqual(wrapper.parseStatusHref('/i/web/status/' + ID), { id: ID, author: null });
});

test('absolute X and Twitter URLs parse; other hosts are refused', () => {
  assert.deepEqual(wrapper.parseStatusHref('https://x.com/openai/status/' + ID), {
    id: ID,
    author: 'openai',
  });
  assert.deepEqual(wrapper.parseStatusHref('https://twitter.com/openai/status/' + ID), {
    id: ID,
    author: 'openai',
  });
  assert.equal(wrapper.parseStatusHref('https://example.com/openai/status/' + ID), null);
  assert.equal(wrapper.parseStatusHref('https://evilx.com/openai/status/' + ID), null);
});

test('non-status hrefs and bad ids are refused', () => {
  for (const bad of [
    '',
    '/home',
    '/openai',
    '/status/' + ID,
    '/openai/status/',
    '/openai/status/abc',
    '/openai/status/' + '1'.repeat(26),
    null,
    42,
  ]) {
    assert.equal(wrapper.parseStatusHref(bad), null);
  }
});

test('a trusted attribution badge wins over other embedded links', () => {
  const result = wrapper.pickOriginal({
    ownId: '100',
    candidates: [
      { id: '200', author: 'other' },
      { id: '300', author: 'creator', trusted: true },
      { id: '400', author: 'third' },
    ],
  });
  assert.deepEqual(result, { id: '300', author: 'creator' });
});

test('exactly one embedded id wins without a badge', () => {
  const result = wrapper.pickOriginal({
    ownId: '100',
    candidates: [
      { id: '100', author: 'me' },
      { id: '200', author: 'creator' },
      { id: '200', author: 'creator' },
    ],
  });
  assert.deepEqual(result, { id: '200', author: 'creator' });
});

test('zero or several embedded ids keep the wrapper', () => {
  assert.equal(wrapper.pickOriginal({ ownId: '100', candidates: [] }), null);
  assert.equal(
    wrapper.pickOriginal({
      ownId: '100',
      candidates: [{ id: '200' }, { id: '300' }],
    }),
    null
  );
  assert.equal(
    wrapper.pickOriginal({
      ownId: '100',
      candidates: [{ id: '100' }, { id: 'not-an-id' }],
    }),
    null
  );
  assert.equal(wrapper.pickOriginal(null), null);
  assert.equal(wrapper.pickOriginal({ ownId: '100', candidates: 'nope' }), null);
});

test('a quoted tweet is the original', () => {
  const result = wrapper.originalFromSyndication(
    { quoted_tweet: { id_str: '200', user: { screen_name: 'creator' } } },
    '100'
  );
  assert.deepEqual(result, { id: '200', author: 'creator' });
});

test('a retweeted status is the original', () => {
  const result = wrapper.originalFromSyndication(
    { retweeted_status: { id: 300, user: { screen_name: 'source' } } },
    '100'
  );
  assert.deepEqual(result, { id: '300', author: 'source' });
});

test('a re-shared video resolves through its media source', () => {
  const result = wrapper.originalFromSyndication(
    {
      mediaDetails: [
        {
          source_status_id_str: '400',
          additional_media_info: { source_user: { screen_name: 'film' } },
        },
      ],
    },
    '100'
  );
  assert.deepEqual(result, { id: '400', author: 'film' });
});

test('the entities media list is also read', () => {
  const result = wrapper.originalFromSyndication(
    { entities: { media: [{ source_status_id_str: '500', source_user: { screen_name: 'clip' } }] } },
    '100'
  );
  assert.deepEqual(result, { id: '500', author: 'clip' });
});

test('a native post and the wrapper itself return null', () => {
  assert.equal(wrapper.originalFromSyndication({ id_str: '100' }, '100'), null);
  assert.equal(
    wrapper.originalFromSyndication(
      { quoted_tweet: { id_str: '100', user: { screen_name: 'me' } } },
      '100'
    ),
    null
  );
  assert.equal(wrapper.originalFromSyndication(null, '100'), null);
  assert.equal(wrapper.originalFromSyndication('nope', '100'), null);
});

test('status URLs add a media suffix and fall back to /i/', () => {
  assert.equal(wrapper.statusUrl({ id: ID, author: 'openai' }), 'https://x.com/openai/status/' + ID);
  assert.equal(
    wrapper.statusUrl({ id: ID, author: 'openai', media: 'video' }),
    'https://x.com/openai/status/' + ID + '/video/1'
  );
  assert.equal(
    wrapper.statusUrl({ id: ID, author: 'openai', media: 'photo' }),
    'https://x.com/openai/status/' + ID + '/photo/1'
  );
  assert.equal(wrapper.statusUrl({ id: ID }), 'https://x.com/i/status/' + ID);
  assert.equal(wrapper.statusUrl({ id: 'abc' }), null);
  assert.equal(wrapper.statusUrl(null), null);
});

test('resolveWrapper reads raw embedded hrefs and skips the own id', () => {
  assert.deepEqual(
    wrapper.resolveWrapper({
      ownId: '100',
      embedHrefs: ['/own/status/100', '/creator/status/200/photo/1'],
    }),
    { id: '200', author: 'creator' }
  );
  assert.deepEqual(
    wrapper.resolveWrapper({
      ownId: '100',
      embedHrefs: ['https://twitter.com/creator/status/200/video/1'],
    }),
    { id: '200', author: 'creator' }
  );
  // Duplicate hrefs for the same embedded id count as one candidate.
  assert.deepEqual(
    wrapper.resolveWrapper({
      ownId: '100',
      embedHrefs: ['/creator/status/200', '/creator/status/200/photo/1'],
    }),
    { id: '200', author: 'creator' }
  );
  // /i/web routes parse but carry no author.
  assert.deepEqual(
    wrapper.resolveWrapper({ ownId: '100', embedHrefs: ['/i/web/status/200'] }),
    { id: '200', author: null }
  );
});

test('resolveWrapper keeps the wrapper on ambiguous or hostile input', () => {
  assert.equal(
    wrapper.resolveWrapper({
      ownId: '100',
      embedHrefs: ['/creator/status/200', '/other/status/300'],
    }),
    null
  );
  assert.equal(wrapper.resolveWrapper({ ownId: '100', embedHrefs: [] }), null);
  assert.equal(
    wrapper.resolveWrapper({ ownId: '100', embedHrefs: ['/own/status/100'] }),
    null
  );
  assert.equal(
    wrapper.resolveWrapper({ ownId: '100', embedHrefs: ['https://evil.example/creator/status/200'] }),
    null
  );
  assert.equal(wrapper.resolveWrapper({ ownId: 'abc', embedHrefs: ['/creator/status/200'] }), null);
  assert.equal(wrapper.resolveWrapper({ ownId: '100', embedHrefs: 'nope' }), null);
  assert.equal(wrapper.resolveWrapper({ ownId: '100', embedHrefs: [null, 42, {}] }), null);
  assert.equal(wrapper.resolveWrapper(null), null);
});
