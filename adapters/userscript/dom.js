(function (root, factory) {
  const domApi = factory();
  if (typeof module === 'object' && module.exports) module.exports = domApi;
  root.QueuebirdUserScriptDom = domApi;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Userscript DOM helpers.
   *
   * Harvest and scan read the rendered page and return plain data. The selectors
   * come from `core/selectors.js`; the one adapter override keeps the legacy
   * harvest scope (`article[data-testid="tweet"]`) so old pools and counts do
   * not change. Everything else takes an injected root, so the helpers run under
   * Node with a small fake.
   *
   * No network, no storage, no clock of its own. `classifyForDelete` takes the
   * current time as an argument instead of reading `Date.now()`.
   */

  const RESERVED = Object.freeze([
    'home', 'explore', 'notifications', 'messages', 'i', 'compose', 'search',
    'settings', 'login', 'logout', 'signup', 'tos', 'privacy', 'jobs',
    'community', 'communities', 'premium', 'account',
  ]);

  const DELETE_RULES = Object.freeze([
    'all', 'firstN', 'pastWeek', 'linkDeadEmbed', 'liveMedia',
  ]);
  const EMBED_DEAD_RE = /(this post is unavailable|this post was deleted|no longer exists|account.*suspended)/i;
  const WEEK_MS = 7 * 24 * 3600 * 1000;

  // The shipped harvest scope. Kept as an explicit override so a change in the
  // core default is a deliberate decision, not a silent widening of what gets
  // collected from a History page.
  const ADAPTER_OVERRIDES = Object.freeze({
    harvest: Object.freeze({ article: 'article[data-testid="tweet"]' }),
  });

  const FALLBACK_SELECTORS = Object.freeze({
    article: 'article[data-testid="tweet"]',
    videoPlayer: '[data-testid="videoPlayer"], video, [data-testid="previewInterstitial"]',
    tweetPhoto: '[data-testid="tweetPhoto"]',
    statusLink: 'a[href*="/status/"]',
    socialContext: '[data-testid="socialContext"]',
    composerBox: 'textarea[aria-label="What\'s happening?"], [data-testid="tweetTextarea_0"]',
    tweetButton: '[data-testid="tweetButton"]',
    scheduleButton: '[data-testid="scheduleOption"]',
    likeButton: 'button[aria-label$=". Like" i], [data-testid="like"]',
    account: Object.freeze({
      profileLink: '[data-testid="AppTabBar_Profile_Link"]',
      accountSwitcher:
        '[data-testid="SideNav_AccountSwitcher_Button"], [data-testid="Drawer"]',
    }),
  });

  /**
   * Flattens the core selector groups into the names the userscript already
   * uses. A missing or unusable core registry falls back to the last shipped
   * literals rather than throwing mid-harvest.
   */
  function selectorsFromCore(core) {
    let set = null;
    try {
      if (core && core.selectors && typeof core.selectors.createSelectorSet === 'function') {
        const built = core.selectors.createSelectorSet({ overrides: ADAPTER_OVERRIDES });
        if (built && built.ok === true && built.set && built.set.groups) {
          set = built.set.groups;
        }
      }
    } catch (_) {
      set = null;
    }
    if (!set) return Object.assign({}, FALLBACK_SELECTORS);

    return {
      article: set.harvest.article,
      videoPlayer: set.harvest.videoPlayer,
      tweetPhoto: set.harvest.tweetPhoto,
      statusLink: set.harvest.statusLink,
      socialContext: set.harvest.socialContext,
      composerBox: set.composer.composerBox,
      tweetButton: set.composer.tweetButton,
      scheduleButton: set.composer.scheduleButton,
      likeButton: set.cleanup.likeButton,
      account: {
        profileLink: set.account.profileLink,
        accountSwitcher: `${set.account.accountSwitcher}, [data-testid="Drawer"]`,
      },
    };
  }

  function isReserved(handle) {
    return RESERVED.includes(String(handle || '').toLowerCase());
  }

  /** `/alice/status/123` -> `123`; a malformed or non-string href -> null. */
  function extractStatusId(href) {
    if (typeof href !== 'string') return null;
    const match = href.match(/\/status\/(\d+)/);
    return match ? match[1] : null;
  }

  function buildUrl(id, author, mediaType, appendSuffix) {
    const base = `https://x.com/${author || 'i'}/status/${id}`;
    if (appendSuffix === false) return base;
    if (mediaType === 'photo') return `${base}/photo/1`;
    if (mediaType === 'video') return `${base}/video/1`;
    return base;
  }

  /** History pages: Likes live under `/likes`, bookmarks under `/i/history`. */
  function pageKind(pathname) {
    const path = typeof pathname === 'string' ? pathname : '';
    if (/\/likes$/.test(path)) return 'likes';
    if (path.startsWith('/i/history')) return 'bookmarks';
    if (path.startsWith('/i/bookmarks')) return 'bookmarks';
    return 'other';
  }

  /**
   * A post's own permalink id. The first `<time>` belongs to the wrapper when a
   * post embeds another, so this deliberately returns the wrapper id.
   */
  function articleOwnId(art, selectors) {
    if (!art || typeof art.querySelector !== 'function') return null;
    const set = selectors || FALLBACK_SELECTORS;
    const time = art.querySelector('time');
    const link =
      (time && typeof time.closest === 'function'
        ? time.closest('a[href*="/status/"]')
        : null) || art.querySelector(set.statusLink);
    const href = link && typeof link.getAttribute === 'function'
      ? link.getAttribute('href') || ''
      : '';
    const id = extractStatusId(href);
    const author = (href.match(/^\/([^/]+)\/status/) || [])[1] || null;
    return id ? { id, author } : null;
  }

  function mediaKind(art, selectors) {
    if (!art || typeof art.querySelector !== 'function') return null;
    const set = selectors || FALLBACK_SELECTORS;
    if (art.querySelector(set.videoPlayer)) return 'video';
    if (art.querySelector(set.tweetPhoto)) return 'photo';
    return null;
  }

  function isVideoPost(article, selectors) {
    if (!article || typeof article.querySelector !== 'function') return false;
    const set = selectors || FALLBACK_SELECTORS;
    return !!article.querySelector(set.videoPlayer);
  }

  /**
   * The wrapper -> original fix. An attribution badge is authoritative; without
   * one, exactly one embedded status id wins. Zero or several keep the wrapper.
   */
  function resolveEmbeddedStatus(art, ownId, selectors) {
    if (!art || typeof art.querySelector !== 'function') return null;
    const set = selectors || FALLBACK_SELECTORS;
    const parse = (href) => {
      const match = (href || '').match(/^\/(?:([^/]+)\/)?(?:i\/)?status\/(\d+)/)
        || (href || '').match(/^\/([^/]+)\/status\/(\d+)/);
      if (!match) return null;
      const id = match[2] || match[1];
      const author = match[1] && match[1] !== 'i' && match[1] !== 'status'
        ? match[1]
        : null;
      return /^\d+$/.test(id) ? { id, author } : null;
    };

    const badge = art.querySelector(
      `${set.socialContext} a[href*="/status/"], a[href^="/i/status/"]`
    );
    if (badge) {
      const parsed = parse(badge.getAttribute('href') || '');
      if (parsed && parsed.id !== ownId) return parsed;
    }

    const ids = new Map();
    const links = typeof art.querySelectorAll === 'function'
      ? art.querySelectorAll('a[href*="/status/"]')
      : [];
    links.forEach((link) => {
      const parsed = parse(link.getAttribute('href') || '');
      if (!parsed || parsed.id === ownId) return;
      if (!ids.has(parsed.id)) ids.set(parsed.id, parsed.author);
    });
    if (ids.size !== 1) return null;
    const [id, author] = [...ids.entries()][0];
    return { id, author };
  }

  /**
   * Article text can be authored or belong to a quoted post; it is not evidence
   * that the parent is deleted. Kept explicit so callers and the self-test read
   * the same answer.
   */
  function isTombstone() {
    return false;
  }

  /** Resolves `/alice` from the profile link or the account switcher. */
  function detectAccount(doc, selectors) {
    if (!doc || typeof doc.querySelector !== 'function') return '';
    const set = selectors || FALLBACK_SELECTORS;
    const account = set.account || FALLBACK_SELECTORS.account;
    const tryLink = (link) => {
      if (!link || typeof link.getAttribute !== 'function') return '';
      const match = (link.getAttribute('href') || '')
        .match(/^\/([A-Za-z0-9_]{1,15})(?:\/|$)/);
      if (!match) return '';
      return isReserved(match[1]) ? '' : match[1].toLowerCase();
    };

    const direct = [
      account.profileLink,
      account.accountSwitcher
        ? `${account.accountSwitcher} a[href^="/"]`
        : null,
    ].filter(Boolean);
    for (const selector of direct) {
      const handle = tryLink(doc.querySelector(selector));
      if (handle) return handle;
    }

    const box = doc.querySelector(account.accountSwitcher);
    if (box && typeof box.querySelectorAll === 'function') {
      const links = box.querySelectorAll('a[href^="/"]');
      for (const link of links) {
        const handle = tryLink(link);
        if (handle) return handle;
      }
    }
    return '';
  }

  /**
   * Del-Scan classifier. Dry-run only: returns a reason string or null. `now`
   * is injected so a test can pin the past-week boundary.
   */
  function classifyForDelete(art, rule, firstN, count, now, selectors) {
    if (!art || typeof art.querySelector !== 'function') return null;
    const set = selectors || FALLBACK_SELECTORS;
    const hasMedia = isVideoPost(art, set) || !!art.querySelector(set.tweetPhoto);
    const embed = art.querySelector(
      '[role="link"] a[href*="/status/"], [aria-labelledby] a[href*="/status/"]'
    );
    const embedDead = EMBED_DEAD_RE.test(art.innerText || '') && !hasMedia;
    const time = art.querySelector('time');
    const timestamp = time && typeof time.getAttribute === 'function'
      ? Date.parse(time.getAttribute('datetime'))
      : NaN;
    const at = typeof now === 'number' ? now : Date.now();

    switch (rule) {
      case 'all':
        return 'all';
      case 'firstN':
        return count < firstN ? `first ${firstN}` : null;
      case 'pastWeek':
        return !isNaN(timestamp) && at - timestamp <= WEEK_MS ? 'past 7 days' : null;
      case 'linkDeadEmbed':
        return embed && embedDead ? 'link-only, embed dead' : null;
      case 'liveMedia':
        return hasMedia ? 'has own media' : null;
      default:
        return null;
    }
  }

  return {
    RESERVED,
    DELETE_RULES,
    ADAPTER_OVERRIDES,
    FALLBACK_SELECTORS,
    selectorsFromCore,
    extractStatusId,
    buildUrl,
    pageKind,
    articleOwnId,
    mediaKind,
    isVideoPost,
    resolveEmbeddedStatus,
    isTombstone,
    detectAccount,
    classifyForDelete,
  };
});
