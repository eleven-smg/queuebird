'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { collect, DEFAULT_LIMIT, MAX_LIMIT } = require('../core/harvest.js');
const { DEFAULT_SELECTORS } = require('../core/selectors.js');

const SEL = DEFAULT_SELECTORS.harvest;

function link(href) {
  return { getAttribute: (name) => (name === 'href' ? href : null) };
}

function text(value) {
  return { textContent: value };
}

/**
 * A fake article. `match` maps a selector to the node returned for it; a
 * selector mapped to `null` is treated as absent and anything else as a throw.
 */
function article(match) {
  return {
    querySelector(selector) {
      if (!(selector in match)) return null;
      const value = match[selector];
      if (value instanceof Error) throw value;
      return value;
    },
  };
}

function root(articles) {
  return {
    querySelectorAll(selector) {
      assert.equal(selector, SEL.article);
      return articles;
    },
  };
}

function videoArticle(href, value) {
  return article({
    [SEL.statusLink]: link(href),
    [SEL.tweetText]: text(value),
    [SEL.videoPlayer]: { tag: 'video' },
    [SEL.tweetPhoto]: null,
  });
}

function photoArticle(href, value, src) {
  return article({
    [SEL.statusLink]: link(href),
    [SEL.tweetText]: text(value),
    [SEL.videoPlayer]: null,
    [SEL.tweetPhoto]: src
      ? {
          querySelector: () => null,
          getAttribute: (name) => (name === 'src' ? src : null),
        }
      : { tag: 'img' },
  });
}

test('collect returns one observation per article in page order', () => {
  const result = collect(
    root([
      videoArticle('/alice/status/1001', 'first'),
      photoArticle('/bob/status/1002', 'second'),
    ]),
    { selectors: SEL }
  );

  assert.equal(result.ok, true);
  assert.equal(result.reason, 'ok');
  assert.deepEqual(result.observations, [
    { href: '/alice/status/1001', text: 'first', hasVideo: true, hasPhoto: false, photoSrc: null },
    { href: '/bob/status/1002', text: 'second', hasVideo: false, hasPhoto: true, photoSrc: null },
  ]);
  assert.deepEqual(result.stats, {
    articles: 2,
    collected: 2,
    unresolved: 0,
    errors: 0,
    truncated: false,
  });
});

test('collect counts an article without a status link as unresolved', () => {
  const result = collect(
    root([
      article({
        [SEL.statusLink]: null,
        [SEL.tweetText]: text('no link'),
        [SEL.videoPlayer]: null,
        [SEL.tweetPhoto]: null,
      }),
      videoArticle('/alice/status/1001', 'ok'),
    ]),
    { selectors: SEL }
  );

  assert.equal(result.ok, true);
  assert.equal(result.observations.length, 1);
  assert.equal(result.stats.unresolved, 1);
});

test('collect stops at the limit and reports truncation', () => {
  const articles = Array.from({ length: 4 }, (_, index) =>
    videoArticle('/alice/status/100' + index, 'post ' + index)
  );
  const result = collect(root(articles), { selectors: SEL, limit: 2 });

  assert.equal(result.observations.length, 2);
  assert.equal(result.stats.articles, 4);
  assert.equal(result.stats.truncated, true);
});

test('collect defaults to a bounded limit', () => {
  assert.equal(DEFAULT_LIMIT, 50);
  const articles = Array.from({ length: DEFAULT_LIMIT + 3 }, (_, index) =>
    videoArticle('/alice/status/10' + index, 'post')
  );
  const result = collect(root(articles), { selectors: SEL });

  assert.equal(result.observations.length, DEFAULT_LIMIT);
  assert.equal(result.stats.truncated, true);
});

test('collect refuses invalid input without throwing', () => {
  assert.equal(collect(null, { selectors: SEL }).reason, 'invalid-root');
  assert.equal(collect({}, { selectors: SEL }).reason, 'invalid-root');
  assert.equal(collect(root([]), {}).reason, 'invalid-selectors');
  assert.equal(collect(root([]), { selectors: { article: 'article' } }).reason, 'invalid-selectors');
  assert.equal(collect(root([]), { selectors: SEL, limit: 0 }).reason, 'invalid-limit');
  assert.equal(collect(root([]), { selectors: SEL, limit: MAX_LIMIT + 1 }).reason, 'invalid-limit');
  assert.equal(collect(root([]), { selectors: SEL, limit: 1.5 }).reason, 'invalid-limit');
});

test('collect trims and caps long text', () => {
  const result = collect(
    root([videoArticle('/alice/status/1001', '  ' + 'x'.repeat(2500) + '  ')]),
    { selectors: SEL }
  );

  assert.equal(result.observations[0].text.length, 2000);
  assert.equal(result.observations[0].text.startsWith(' '), false);
});

test('collect records a throwing lookup instead of throwing', () => {
  const result = collect(
    root([
      article({
        [SEL.statusLink]: link('/alice/status/1001'),
        [SEL.tweetText]: text('hello'),
        [SEL.videoPlayer]: new Error('bad selector'),
        [SEL.tweetPhoto]: null,
      }),
    ]),
    { selectors: SEL }
  );

  assert.equal(result.ok, true);
  assert.equal(result.reason, 'lookup-error');
  assert.equal(result.observations.length, 0);
  assert.equal(result.stats.errors, 1);
  assert.equal(result.stats.unresolved, 1);
});

test('collect never mutates the article list', () => {
  const articles = [videoArticle('/alice/status/1001', 'one')];
  const before = articles.slice();
  collect(root(articles), { selectors: SEL });

  assert.deepEqual(articles, before);
});

test('collect reports zero articles as a successful empty harvest', () => {
  const result = collect(root([]), { selectors: SEL });

  assert.equal(result.ok, true);
  assert.deepEqual(result.observations, []);
  assert.equal(result.stats.collected, 0);
});

test('collect captures the rendered photo URL and degrades to null', () => {
  const result = collect(
    root([
      photoArticle('/bob/status/1002', 'with image', 'https://pbs.twimg.com/media/abc?format=jpg&name=small'),
      photoArticle('/bob/status/1003', 'without image'),
      photoArticle('/bob/status/1004', 'insecure src', 'http://pbs.twimg.com/media/def'),
    ]),
    { selectors: SEL }
  );

  assert.equal(result.ok, true);
  assert.equal(
    result.observations[0].photoSrc,
    'https://pbs.twimg.com/media/abc?format=jpg&name=small'
  );
  assert.equal(result.observations[1].photoSrc, null);
  assert.equal(result.observations[2].photoSrc, null);
});

function anchor(href, wrapsTime) {
  return {
    getAttribute: (name) => (name === 'href' ? href : null),
    querySelector: (selector) => (selector === 'time' && wrapsTime ? { tag: 'time' } : null),
  };
}

function wrapperArticle(anchors, options) {
  const opts = options || {};
  return {
    querySelector(selector) {
      if (selector === SEL.statusLink) return anchors[0] || null;
      if (selector === SEL.tweetText) return text(opts.text === undefined ? 'quoted post' : opts.text);
      if (selector === SEL.videoPlayer) return opts.video === true ? { tag: 'video' } : null;
      if (selector === SEL.tweetPhoto) return null;
      if (selector === SEL.socialContext) {
        return opts.context ? text(opts.context) : null;
      }
      return null;
    },
    querySelectorAll(selector) {
      return selector === SEL.statusLink ? anchors : [];
    },
  };
}

test('collect leaves the legacy observation shape unless wrappers is opted in', () => {
  const result = collect(
    root([wrapperArticle([anchor('/quoted/status/200'), anchor('/me/status/100', true)])]),
    { selectors: SEL }
  );

  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(result.observations[0]).sort(), [
    'hasPhoto',
    'hasVideo',
    'href',
    'photoSrc',
    'text',
  ]);
  assert.equal(result.observations[0].href, '/quoted/status/200');
});

test('wrappers: true picks the time-wrapped own link and lists the embedded hrefs', () => {
  const result = collect(
    root([
      wrapperArticle(
        [anchor('/quoted/status/200'), anchor('/me/status/100', true), anchor('/quoted/status/200')],
        { context: 'From creator', video: true }
      ),
      wrapperArticle([anchor('/plain/status/300')], { context: null }),
    ]),
    { selectors: SEL, wrappers: true }
  );

  assert.equal(result.ok, true);
  assert.equal(result.observations[0].href, '/me/status/100');
  assert.deepEqual(result.observations[0].embedHrefs, ['/quoted/status/200']);
  assert.equal(result.observations[0].socialContext, 'From creator');
  assert.equal(result.observations[0].hasVideo, true);

  // No <time> anchor: the first link stays the own link, nothing else embedded.
  assert.equal(result.observations[1].href, '/plain/status/300');
  assert.deepEqual(result.observations[1].embedHrefs, []);
  assert.equal(result.observations[1].socialContext, null);
});

test('wrappers: true caps embedded hrefs and skips malformed anchors', () => {
  const anchors = [anchor('/me/status/100', true)];
  for (let index = 0; index < 14; index += 1) {
    anchors.push(anchor('/other/status/' + (500 + index)));
  }
  const result = collect(root([wrapperArticle(anchors)]), { selectors: SEL, wrappers: true });

  assert.equal(result.ok, true);
  assert.equal(result.observations[0].href, '/me/status/100');
  assert.equal(result.observations[0].embedHrefs.length, 8);
  assert.equal(result.observations[0].embedHrefs[0], '/other/status/500');
  assert.equal(result.observations[0].embedHrefs[7], '/other/status/507');
});

test('timestamps: true adds the post time as epoch ms and defaults off', () => {
  const dated = article({
    [SEL.statusLink]: link('/me/status/100'),
    [SEL.tweetText]: text('hello'),
    [SEL.videoPlayer]: null,
    [SEL.tweetPhoto]: null,
    time: {
      getAttribute: (name) => (name === 'datetime' ? '2026-11-20T12:00:00.000Z' : null),
    },
  });
  const undated = videoArticle('/me/status/101', 'no time');
  const bad = article({
    [SEL.statusLink]: link('/me/123/status/102'),
    [SEL.tweetText]: text('bad time'),
    [SEL.videoPlayer]: null,
    [SEL.tweetPhoto]: null,
    time: { getAttribute: () => 'not-a-date' },
  });
  const hostile = article({
    [SEL.statusLink]: link('/me/status/103'),
    [SEL.tweetText]: text('hostile time'),
    [SEL.videoPlayer]: null,
    [SEL.tweetPhoto]: null,
    time: {
      getAttribute: () => {
        throw new Error('boom');
      },
    },
  });

  // Default off: the observation shape is unchanged.
  const off = collect(root([dated]), { selectors: SEL });
  assert.equal(off.ok, true);
  assert.equal('at' in off.observations[0], false);

  const on = collect(root([dated, undated, bad, hostile]), { selectors: SEL, timestamps: true });
  assert.equal(on.ok, true);
  assert.equal(on.observations[0].at, Date.parse('2026-11-20T12:00:00.000Z'));
  assert.equal(on.observations[1].at, null);
  assert.equal(on.observations[2].at, null);
  assert.equal(on.observations[3].at, null);
});
