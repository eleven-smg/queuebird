'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const dom = require('../adapters/userscript/dom.js');
const panel = require('../adapters/userscript/panel.js');
const core = require('../core/selectors.js');

function link(href) {
  return { getAttribute: () => href };
}

function article(options) {
  const opts = options || {};
  const time = opts.timeHref === null ? null : {
    closest: () => (opts.timeHref ? link(opts.timeHref) : null),
  };
  return {
    innerText: opts.text || '',
    querySelector(selector) {
      if (selector === 'time') return time;
      if (selector === opts.selectors.videoPlayer) return opts.video ? {} : null;
      if (selector === opts.selectors.tweetPhoto) return opts.photo ? {} : null;
      if (String(selector).startsWith(opts.selectors.socialContext)) {
        return opts.badge ? link(opts.badge) : null;
      }
      if (selector === opts.selectors.statusLink) {
        return opts.ownHref ? link(opts.ownHref) : null;
      }
      if (selector === '[role="link"] a[href*="/status/"], [aria-labelledby] a[href*="/status/"]') {
        return opts.embed ? link(opts.embed) : null;
      }
      return null;
    },
    querySelectorAll() {
      return (opts.links || []).map(link);
    },
  };
}

test('selectors come from core with the documented harvest override', () => {
  const map = dom.selectorsFromCore({ selectors: core });
  assert.equal(map.article, 'article[data-testid="tweet"]');
  assert.equal(map.composerBox, core.DEFAULT_SELECTORS.composer.composerBox);
  assert.equal(map.tweetButton, core.DEFAULT_SELECTORS.composer.tweetButton);
  assert.equal(map.scheduleButton, core.DEFAULT_SELECTORS.composer.scheduleButton);
  assert.equal(map.likeButton, core.DEFAULT_SELECTORS.cleanup.likeButton);
  assert.match(map.account.accountSwitcher, /Drawer/);
});

test('a missing core registry falls back without throwing', () => {
  for (const value of [null, undefined, {}, { selectors: {} }, { selectors: { createSelectorSet: () => { throw new Error('x'); } } }]) {
    const map = dom.selectorsFromCore(value);
    assert.equal(map.article, 'article[data-testid="tweet"]');
    assert.equal(map.composerBox, dom.FALLBACK_SELECTORS.composerBox);
  }
});

test('status ids, URLs and page kinds match the shipped behaviour', () => {
  assert.equal(dom.extractStatusId('/alice/status/123?x=1'), '123');
  assert.equal(dom.extractStatusId('/alice/status/abc'), null);
  assert.equal(dom.extractStatusId(undefined), null);

  assert.equal(dom.buildUrl('1', 'alice', 'video', true), 'https://x.com/alice/status/1/video/1');
  assert.equal(dom.buildUrl('1', 'alice', 'photo', true), 'https://x.com/alice/status/1/photo/1');
  assert.equal(dom.buildUrl('1', null, null, true), 'https://x.com/i/status/1');
  assert.equal(dom.buildUrl('1', 'alice', 'video', false), 'https://x.com/alice/status/1');

  assert.equal(dom.pageKind('/i/history'), 'bookmarks');
  assert.equal(dom.pageKind('/i/history/likes'), 'likes');
  assert.equal(dom.pageKind('/i/bookmarks'), 'bookmarks');
  assert.equal(dom.pageKind('/alice'), 'other');
  assert.equal(dom.pageKind(undefined), 'other');
});

test('a post keeps its own id while media and embeds are read separately', () => {
  const selectors = dom.FALLBACK_SELECTORS;
  const own = article({ selectors, timeHref: '/alice/status/11', video: true });
  assert.deepEqual(dom.articleOwnId(own, selectors), { id: '11', author: 'alice' });
  assert.equal(dom.mediaKind(own, selectors), 'video');
  assert.equal(dom.isVideoPost(own, selectors), true);

  const photo = article({ selectors, timeHref: '/alice/status/12', photo: true });
  assert.equal(dom.mediaKind(photo, selectors), 'photo');
  assert.equal(dom.isVideoPost(photo, selectors), false);

  const bad = article({ selectors, timeHref: '/alice/status/nope' });
  assert.equal(dom.articleOwnId(bad, selectors), null);
  assert.equal(dom.articleOwnId(null, selectors), null);
});

test('the attribution badge wins, a lone embed resolves, ambiguity keeps the wrapper', () => {
  const selectors = dom.FALLBACK_SELECTORS;

  const badged = article({
    selectors,
    timeHref: '/me/status/10',
    badge: '/creator/status/900',
    links: ['/other/status/901'],
  });
  assert.deepEqual(dom.resolveEmbeddedStatus(badged, '10', selectors), {
    id: '900',
    author: 'creator',
  });

  const lone = article({
    selectors,
    timeHref: '/me/status/10',
    links: ['/me/status/10', '/creator/status/902'],
  });
  assert.deepEqual(dom.resolveEmbeddedStatus(lone, '10', selectors), {
    id: '902',
    author: 'creator',
  });

  const ambiguous = article({
    selectors,
    timeHref: '/me/status/10',
    links: ['/a/status/1', '/b/status/2'],
  });
  assert.equal(dom.resolveEmbeddedStatus(ambiguous, '10', selectors), null);

  const none = article({ selectors, timeHref: '/me/status/10' });
  assert.equal(dom.resolveEmbeddedStatus(none, '10', selectors), null);
});

test('detectAccount reads the profile link, then the switcher, and ignores reserved paths', () => {
  const selectors = dom.FALLBACK_SELECTORS;
  const profileDoc = {
    querySelector(selector) {
      if (selector === selectors.account.profileLink) return link('/Alice');
      return null;
    },
  };
  assert.equal(dom.detectAccount(profileDoc, selectors), 'alice');

  const reservedDoc = {
    querySelector(selector) {
      if (selector === selectors.account.profileLink) return link('/home');
      return null;
    },
  };
  assert.equal(dom.detectAccount(reservedDoc, selectors), '');

  const switcherDoc = {
    querySelector(selector) {
      if (selector === selectors.account.accountSwitcher) {
        return { querySelectorAll: () => [link('/home'), link('/bob')] };
      }
      return null;
    },
  };
  assert.equal(dom.detectAccount(switcherDoc, selectors), 'bob');

  assert.equal(dom.detectAccount(null, selectors), '');
});

test('the delete-scan classifier is dry-run data only', () => {
  const selectors = dom.FALLBACK_SELECTORS;
  const now = Date.UTC(2026, 11, 1);
  const recent = article({
    selectors,
    timeHref: '/me/status/1',
    video: true,
  });
  // `time` in the fake returns a closest() only, so pin a readable datetime.
  recent.querySelector = ((original) => (selector) => {
    if (selector === 'time') return { getAttribute: () => new Date(now - 1000).toISOString() };
    return original(selector);
  })(recent.querySelector);

  assert.equal(dom.classifyForDelete(recent, 'all', 0, 0, now, selectors), 'all');
  assert.equal(dom.classifyForDelete(recent, 'firstN', 5, 4, now, selectors), 'first 5');
  assert.equal(dom.classifyForDelete(recent, 'firstN', 5, 5, now, selectors), null);
  assert.equal(dom.classifyForDelete(recent, 'pastWeek', 0, 0, now, selectors), 'past 7 days');
  assert.equal(dom.classifyForDelete(recent, 'liveMedia', 0, 0, now, selectors), 'has own media');
  assert.equal(dom.classifyForDelete(recent, 'unknown', 0, 0, now, selectors), null);
  assert.equal(dom.classifyForDelete(null, 'all', 0, 0, now, selectors), null);

  const deadText = article({
    selectors,
    timeHref: '/me/status/2',
    text: 'This post is unavailable',
    embed: '/other/status/9',
  });
  assert.equal(
    dom.classifyForDelete(deadText, 'linkDeadEmbed', 0, 0, now, selectors),
    'link-only, embed dead'
  );

  const withMedia = article({
    selectors,
    timeHref: '/me/status/3',
    text: 'This post is unavailable',
    embed: '/other/status/9',
    photo: true,
  });
  assert.equal(dom.classifyForDelete(withMedia, 'linkDeadEmbed', 0, 0, now, selectors), null);
});

test('tombstones stay unknown until a verified classifier exists', () => {
  assert.equal(dom.isTombstone(article({ selectors: dom.FALLBACK_SELECTORS })), false);
  assert.equal(dom.isTombstone(null), false);
});

test('the panel markup keeps every action and no user data', () => {
  const markup = panel.markup();
  for (const action of [
    'harvest', 'build', 'run', 'fixlinks', 'shuffle', 'spread', 'like', 'search',
    'likemode', 'status', 'timing', 'clear', 'stop', 'captions', 'export',
    'import', 'delscan', 'undo', 'remove', 'inspect', 'photos', 'mixpics',
    'reset', 'gento', 'genfrom', 'communities', 'commnext', 'commmode',
    'selftest', 'probe',
  ]) {
    assert.match(markup, new RegExp(`data-a="${action}"`), action);
  }
  for (const id of [
    'xbs-version', 'xbs-body', 'xbs-hvn', 'xbs-shufn', 'xbs-liken',
    'xbs-likemode', 'xbs-photos', 'xbs-mixpics', 'xbs-commmode', 'xbs-log',
  ]) {
    assert.match(markup, new RegExp(`id="${id}"`), id);
  }
  assert.match(panel.PANEL_STYLE, /position:fixed/);
  assert.doesNotMatch(markup, /\$\{/);
});
