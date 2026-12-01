// ==UserScript==
// @name         Queuebird
// @namespace    x-bulk-scheduler
// @version      0.17.0
// @description  Collect video links from X bookmarks and Likes, keep a per-account library, and drive X's native scheduler. Mobile-friendly (Firefox Android + Tampermonkey).
// @updateURL    https://raw.githubusercontent.com/eleven-smg/queuebird/main/src/x-bulk-scheduler.user.js
// @downloadURL  https://raw.githubusercontent.com/eleven-smg/queuebird/main/src/x-bulk-scheduler.user.js
// @match        https://x.com/*
// @match        https://twitter.com/*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_xmlhttpRequest
// @connect      publish.x.com
// @connect      publish.twitter.com
// @connect      cdn.syndication.twimg.com
// @run-at       document-idle
// ==/UserScript==

/*
 * STATUS: v0.16.0 (Queuebird) - dry-run harvest confirmed on-device (11 links exported).
 * This build fixes what that run exposed:
 *  - Bookmarks/Likes moved to the unified History page (x.com/i/history[/likes]).
 *  - Wrapper links: a bookmarked/liked post that only EMBEDS another post's video
 *    now harvests the ORIGINAL status (DOM equivalent of Share → Post Video),
 *    so scheduled links are the live source, not a re-share that reads as dead.
 *  - Optional photo harvesting (panel "Photos" toggle, /photo/1 suffix).
 *  - Undo-last-harvest + Remove-by-link + Inspect (DOM dump) for bad links.
 * Live check 2026-12-01: the composer is a textarea, one scheduled post was
 * inserted and verified once, then deleted. The native picker is now a dialog
 * with a day grid and a Time listbox, so the old #SELECTOR_1..6 mapping is
 * stale and SCHEDULER_MAPPED is false: live scheduling is blocked. Dry-run is
 * still the default. See docs/LIVE-PUBLISH-CHECK-2026-12-01.md.
 */

(function () {
  'use strict';

  // ------------------------------------------------------------ NODE HARNESS
  // Tampermonkey supplies these globals; the node:test suite does not. Fill in
  // only the ones that are genuinely absent, so the script can be required for
  // parity tests. In a browser this block installs nothing and the granted
  // functions are used unchanged. Existing globals are never replaced: a
  // half-granted environment keeps whatever it provided.
  if (typeof globalThis === 'object') {
    const memory = Object.create(null);
    if (typeof GM_getValue !== 'function') {
      globalThis.GM_getValue = (key, fallback) =>
        key in memory ? memory[key] : fallback;
    }
    if (typeof GM_setValue !== 'function') {
      globalThis.GM_setValue = (key, value) => {
        memory[key] = value;
      };
    }
    if (typeof GM_xmlhttpRequest !== 'function') {
      globalThis.GM_xmlhttpRequest = () => {
        throw new Error('GM_xmlhttpRequest is unavailable outside the browser');
      };
    }
  }

  // ------------------------------------------------------------------ CONFIG
  const CONFIG = {
    presets: {
      '12x4': { postsPerSession: 12, sessions: 4, sessionHours: 6, gapSeconds: 25 },
      '10x5': { postsPerSession: 10, sessions: 5, sessionHours: 5, gapSeconds: 30 },
    },
    active: '12x4',        // default preset; switch to '10x5' any time
    startTime: '00:00',     // first session each day, WAT (Nigeria, UTC+1)
    gapMinutes: 0,          // SPACE BETWEEN POSTS, in minutes. 0 (default) = keep
                            //   the preset's session bursts (tight gapSeconds within
                            //   a session, sessionHours between sessions). Set > 0
                            //   (e.g. 30, 60) for a STEADY DRIP: every post that many
                            //   minutes apart from startTime, sessions ignored for
                            //   timing. Editable from "Timing"; persists.
    daysAhead: 1,           // how many days to schedule per run (queue-cap safety)
    appendVideoSuffix: true,// append /video/1 (or /photo/1) to harvested links
    harvestPhotos: false,   // COLLECT photo posts during Harvest (suffix /photo/1).
                            // Toggle from the panel's "Photos" button; persists.
                            // OFF = video-only harvest (original behaviour).
    mixPictures: false,     // What to DO with harvested photos at schedule time.
                            // OFF (default) = photo links are a SEPARATE, PARKED
                            //   pool: saved but never Built/Scheduled. Videos only.
                            // ON = mix the photo pool INTO the schedule alongside
                            //   videos (Build/Shuffle include them). Toggle from
                            //   the panel's "Mix Pics" button; persists.
    dryRun: true,           // TRUE = log actions only, never click final Confirm
    dailyCap: 48,           // stop scheduling past this many/day (free-tier ~50)
    unbookmarkAfterPost: true, // once a BOOKMARKED item is scheduled, remove it
                            // from bookmarks (trickled) so the backlog frontier
                            // stays at the top. Only acts on source==='bookmarks';
                            // PREVIEWS in log until BOOKMARK_REMOVE_MAPPED is set.
    useOembedCheck: false,  // Layer-2 dead-link ping. OFF: publish.x.com/oembed
                            // now returns 402 (paywalled) — see BUGS.md 2026-09-23.
                            // Tombstone detection (Layer 1) is the free primary.
    timezone: 'Africa/Lagos',
    // Like-bot (collection helper). Likes are used as a harvest surface: like the
    // filtered search results, review/unlike by hand, then Harvest from Likes.
    // GATED: obeys dryRun (default ON = preview only) AND asks once per page load
    // before the first LIVE like. Paced + capped to keep YOUR account out of X's
    // automation rate-limits — this is account-safety, not stealth.
    like: {
      cap: 50,            // default target per run (the number box overrides)
      maxPerRun: 80,      // hard ceiling — a run never likes more than this
      minGapMs: 1800,     // human-ish spacing between likes …
      gapSpread: 1600,    // … + up to this much random extra (≈1.8–3.4s each)
    },
    // SEPARATE switch for likes. The global dryRun above also gates POSTING, so
    // tying likes to it meant you couldn't like for real until posting was live.
    // This lets likes run for real while posting stays safely in preview.
    // Still: confirm-once per page load, capped, paced. Toggle from the panel.
    likeDryRun: true,
    // Community posting runs NOW (X's native scheduler cannot schedule community
    // posts). Same shape as likes: its own persisted switch, confirm-once per
    // page load, one post per tap. Default dry = logs the plan step only.
    communityDryRun: true,
    // Which community collection each posting session uses, e.g.
    // { "1": "all content", "2": "niche" } (keys are 1-based session numbers).
    // Set from Communities → sess. Community posts run NOW, so this drives the
    // planner + Post Community rather than X's scheduler.
    sessionCollections: {},
    // Search-harvest defaults (Phase: search). X search operators.
    search: {
      minFaves: 1000,       // only videos with >= this many likes
      onlyNativeVideo: true,// filter:native_video (skip link/quote posts)
      excludeReplies: true, // -filter:replies
      lang: '',             // e.g. 'en' or '' for any
    },
    // ALL X selectors live here so a UI change is a one-line fix.
    selectors: {
      article: 'article[data-testid="tweet"]',
      videoPlayer: '[data-testid="videoPlayer"], video, [data-testid="previewInterstitial"]',
      tweetPhoto: '[data-testid="tweetPhoto"]',
      statusLink: 'a[href*="/status/"]',
      composerBox: 'textarea[aria-label="What\'s happening?"], [data-testid="tweetTextarea_0"]',
      scheduleButton: '[data-testid="scheduleOption"]',
      tweetButton: '[data-testid="tweetButton"]',
      likeButton: '[data-testid="like"]',     // unliked heart; becomes "unlike" once liked
      // Schedule picker (mapped on-device 2026-09-26). Native <select>s on the
      // x.com/compose/post/schedule route. Primary = X's ids; a heuristic
      // fallback (findScheduleSelects) recovers them if the ids ever change.
      schedule: {
        month: '#SELECTOR_1', day: '#SELECTOR_2', year: '#SELECTOR_3',
        hour: '#SELECTOR_4', minute: '#SELECTOR_5', ampm: '#SELECTOR_6',
      },
    },
  };

  // Picker mapping checked against live X on 2026-12-01: the picker is now a
  // dialog with a day grid, an input[type="time"] and a Time listbox. The
  // #SELECTOR_1..6 <select> ids below are stale placeholders, so live
  // scheduling is blocked instead of failing after text insertion. Dry-run is
  // unaffected. Re-map the picker in #96 before setting this true again.
  const SCHEDULER_MAPPED = false;

  // The bookmark-remove control isn't DOM-mapped yet (needs an on-device Inspect
  // of the "•••" menu). Until it is, unbookmark-after-post only PREVIEWS in the
  // log (never touches live bookmarks even with dryRun off). See runSchedule.
  const BOOKMARK_REMOVE_MAPPED = false;

  // --------------------------------------------------------------- STORAGE
  // PER-ACCOUNT POOLS. Tampermonkey storage is per BROWSER PROFILE, so up to 5
  // X accounts signed into the same Firefox/Brave share one storage blob. The
  // pool keys are therefore namespaced by the logged-in handle, so account A's
  // likes are never posted by account B. Settings, captions and the log stay
  // shared on purpose (they're not account data).
  const ACCOUNT_KEY = 'xbs_account';
  let ACCOUNT = GM_getValue(ACCOUNT_KEY, '') || '';
  const scopedKey = (base) => (ACCOUNT ? `${base}::${ACCOUNT}` : base);

  // QUEUE/POSTED POOL v2. Reads and writes go through `core/storage.js` under
  // `qb:` keys with revisions. The legacy arrays below are imported once and
  // left in place for an older tab. A copy built without the core bundle keeps
  // using the old keys.
  const v2Key = (base) =>
    (typeof globalThis === 'object' && globalThis.QueuebirdCore
      ? globalThis.QueuebirdCore.queue.scopeKey(base, ACCOUNT)
      : base);
  const pool = (() => {
    if (typeof globalThis !== 'object') return null;
    const core = globalThis.QueuebirdCore;
    const storage = globalThis.QueuebirdUserScriptStorage;
    const factory = globalThis.QueuebirdUserScriptPool;
    if (!core || !storage || !factory) return null;
    const adapter = storage.createGMAdapter({
      getValue: GM_getValue,
      setValue: GM_setValue,
      prefix: 'qb:',
      onError: ({ op, key, error }) => console.warn('Queuebird storage', op, key, error),
    });
    return factory.createPool({
      store: core.storage.createStore(adapter),
      adapter,
      scopeKey: core.queue.scopeKey,
      account: () => ACCOUNT,
      legacyKeyFor: scopedKey,
    });
  })();

  function migrateStorage() {
    return pool ? pool.migrate() : { ok: false, migrated: [], skipped: [] };
  }
  // Import whatever the installed copy already has, before the panel reads it.
  migrateStorage();

  const KEYS = { log: 'xbs_log', captions: 'xbs_captions',
    delcand: 'xbs_delete_candidates', settings: 'xbs_settings' };
  // queue / posted / last-harvest resolve through scopedKey at CALL time, so a
  // handle detected after load still routes to the right account pool.
  Object.defineProperty(KEYS, 'queue', { get: () => scopedKey('xbs_queue') });
  Object.defineProperty(KEYS, 'posted', { get: () => scopedKey('xbs_posted_ids') });
  Object.defineProperty(KEYS, 'lasthv', { get: () => scopedKey('xbs_last_harvest') });

  const RESERVED = new Set(['home', 'explore', 'notifications', 'messages', 'i',
    'compose', 'search', 'settings', 'login', 'logout', 'signup', 'tos',
    'privacy', 'jobs', 'community', 'communities', 'premium', 'account']);

  // Which X account is signed in? The account-switcher avatar and the profile
  // tab both link to /<handle>. If X changes that markup we return '' and the
  // pool stays on the shared key rather than guessing the wrong account.
  function detectAccount() {
    const tryLink = (a) => {
      if (!a) return '';
      const m = (a.getAttribute('href') || '').match(/^\/([A-Za-z0-9_]{1,15})(?:\/|$)/);
      return m && !RESERVED.has(m[1].toLowerCase()) ? m[1].toLowerCase() : '';
    };
    const direct = ['[data-testid="AppTabBar_Profile_Link"]',
      '[data-testid="SideNav_AccountSwitcher_Button"] a[href^="/"]'];
    for (const s of direct) { const h = tryLink(document.querySelector(s)); if (h) return h; }
    const box = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"], [data-testid="Drawer"]');
    if (box) {
      for (const a of box.querySelectorAll('a[href^="/"]')) { const h = tryLink(a); if (h) return h; }
    }
    return '';
  }

  // Switch to an account's pool. First detection on a browser that predates
  // scoping carries the old shared pool across so nothing harvested is lost.
  // One-time bridge from the pre-scoping shared pool. It must run ONCE, not per
  // account, or the second account you sign into would inherit the first's pool.
  function migrateLegacyPool() {
    if (GM_getValue('xbs_legacy_migrated', '') === '1') return 0;
    try {
      const legacy = JSON.parse(GM_getValue('xbs_queue', '[]'));
      const scoped = JSON.parse(GM_getValue(scopedKey('xbs_queue'), '[]'));
      if (legacy.length && !scoped.length) {
        GM_setValue(scopedKey('xbs_queue'), JSON.stringify(legacy));
        GM_setValue('xbs_legacy_migrated', '1');
        return legacy.length;
      }
      if (legacy.length) GM_setValue('xbs_legacy_migrated', '1');
    } catch (e) { /* corrupt legacy JSON — leave it alone */ }
    return 0;
  }

  function setAccount(handle, announce) {
    const h = (handle || '').toLowerCase();
    if (!h || h === ACCOUNT) { migrateStorage(); return; }
    ACCOUNT = h;
    GM_setValue(ACCOUNT_KEY, h);
    const carried = migrateLegacyPool();
    migrateStorage();
    if (announce !== false) {
      log(carried
        ? `Account scope ON for @${h} — carried ${carried} existing link(s) into this pool.`
        : `Signed in as @${h} — using that account's own pool.`, carried ? 'warn' : undefined);
    }
  }

  const store = {
    getQueue() {
      if (pool) return pool.getQueue();
      return JSON.parse(GM_getValue(KEYS.queue, '[]'));
    },
    setQueue(q) {
      if (pool) { pool.setQueue(q); return; }
      GM_setValue(KEYS.queue, JSON.stringify(q));
    },
    getPosted() {
      const list = pool ? pool.getPosted() : JSON.parse(GM_getValue(KEYS.posted, '[]'));
      return new Set(list);
    },
    setPosted(ids) {
      const list = [...ids];
      if (pool) { pool.setPosted(list); return; }
      GM_setValue(KEYS.posted, JSON.stringify(list));
    },
    addPosted(id) {
      const s = this.getPosted(); s.add(id);
      this.setPosted(s);
    },
    // Persist a single item change immediately (idempotency / crash recovery).
    upsert(item) {
      const q = this.getQueue();
      const i = q.findIndex((x) => x.id === item.id);
      if (i >= 0) q[i] = item; else q.push(item);
      this.setQueue(q);
    },
  };

  // ------------------------------------------------------- SAVED SETTINGS
  // CONFIG is re-created on every page load, so timing tweaks made from the
  // panel are persisted here and re-applied at startup. Only these whitelisted
  // fields are user-editable from the panel (never dryRun — going live stays a
  // deliberate code change so nothing posts by accident).
  const SETTABLE = ['active', 'startTime', 'gapMinutes', 'daysAhead', 'dailyCap', 'harvestPhotos', 'mixPictures', 'likeDryRun', 'communityDryRun', 'sessionCollections'];
  function loadSettings() {
    let s = {};
    try { s = JSON.parse(GM_getValue(KEYS.settings, '{}')) || {}; } catch (e) { s = {}; }
    for (const k of SETTABLE) if (s[k] !== undefined) CONFIG[k] = s[k];
  }
  function saveSettings() {
    const s = {};
    for (const k of SETTABLE) s[k] = CONFIG[k];
    GM_setValue(KEYS.settings, JSON.stringify(s));
  }
  loadSettings();

  // ------------------------------------------------------------------- LOG
  const logBuf = JSON.parse(GM_getValue(KEYS.log, '[]'));
  function log(msg, level) {
    const line = `[${new Date().toLocaleTimeString('en-GB')}] ${level || 'info'}: ${msg}`;
    logBuf.push(line);
    if (logBuf.length > 300) logBuf.shift();
    GM_setValue(KEYS.log, JSON.stringify(logBuf));
    const el = typeof document !== 'undefined' ? document.getElementById('xbs-log') : null;
    if (el) { el.textContent = logBuf.slice(-40).join('\n'); el.scrollTop = el.scrollHeight; }
    console.log('[XBS]', line);
  }

  // ----------------------------------------------------------------- UTILS
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const jitter = (base, spread) => base + Math.floor(Math.random() * spread);

  function extractStatusId(href) {
    const m = href.match(/\/status\/(\d+)/);
    return m ? m[1] : null;
  }
  function buildUrl(id, author, mediaType) {
    const base = `https://x.com/${author || 'i'}/status/${id}`;
    if (!CONFIG.appendVideoSuffix) return base;
    if (mediaType === 'photo') return `${base}/photo/1`;
    if (mediaType === 'video') return `${base}/video/1`;
    return base;
  }

  // ------------------------------------------------------------- HARVESTER
  // X folded Bookmarks + Likes into one "History" page (2026): Bookmarks live at
  // x.com/i/history, Likes at x.com/i/history/likes. Legacy paths still mapped.
  function pageKind() {
    const p = location.pathname;
    if (/\/likes$/.test(p)) return 'likes';           // /i/history/likes or /<user>/likes
    if (p.startsWith('/i/history')) return 'bookmarks';
    if (p.startsWith('/i/bookmarks')) return 'bookmarks'; // legacy
    return 'other';
  }

  // A post's own permalink id: the timestamp (<time>) sits inside the canonical
  // status link. For a quoted/embedded post the FIRST <time> is the wrapper's own
  // (it renders above the embedded card), so this returns the wrapper id.
  function articleOwnId(art) {
    const t = art.querySelector('time');
    const a = (t && t.closest('a[href*="/status/"]')) || art.querySelector(CONFIG.selectors.statusLink);
    const href = a ? (a.getAttribute('href') || '') : '';
    const id = extractStatusId(href);
    const author = (href.match(/^\/([^/]+)\/status/) || [])[1] || null;
    return id ? { id, author } : null;
  }

  // What media the post shows.
  function mediaKind(art) {
    if (art.querySelector(CONFIG.selectors.videoPlayer)) return 'video';
    if (art.querySelector(CONFIG.selectors.tweetPhoto)) return 'photo';
    return null;
  }

  // The FIX for wrapper links: when you bookmark/like a post that only *embeds*
  // another post's video (your own "Post Video" re-share, or a quoted-link post),
  // the post's own permalink is a dead-ish wrapper — tapping it lands on your
  // re-share, not the source. X's "Share → Post Video" resolves the ORIGINAL.
  //
  // The DOM equivalent, in confidence order:
  //  (1) The video's "From <creator>" attribution badge — an <a> to /i/status/<id>
  //      (or /<user>/status/<id>). This is the exact thing "Post Video" copies, so
  //      when present it is authoritative. NOTE: X only renders this once the video
  //      component mounts (on the post's own page / when it plays); on the History
  //      feed the badge is usually absent — see BUGS.md 2026-09-26.
  //  (2) Fallback: exactly one embedded status link whose id differs from our own.
  //      0 other ids = a genuine original (keep it); >1 = ambiguous (keep wrapper).
  // Same-id links (analytics/photo) are ignored. author 'i' → unknown handle; we
  // keep the id and let x.com/i/status/<id> redirect to the canonical post.
  function resolveEmbeddedStatus(art, ownId) {
    const parse = (href) => {
      const m = (href || '').match(/^\/(?:([^/]+)\/)?(?:i\/)?status\/(\d+)/)
        || (href || '').match(/^\/([^/]+)\/status\/(\d+)/);
      if (!m) return null;
      const id = m[2] || m[1];               // guard against shape drift
      const author = (m[1] && m[1] !== 'i' && m[1] !== 'status') ? m[1] : null;
      return /^\d+$/.test(id) ? { id, author } : null;
    };
    // (1) Attribution badge first (highest confidence).
    const attr = art.querySelector(
      '[data-testid="socialContext"] a[href*="/status/"], a[href^="/i/status/"]');
    if (attr) {
      const p = parse(attr.getAttribute('href') || '');
      if (p && p.id !== ownId) return p;
    }
    // (2) Fallback heuristic.
    const ids = new Map(); // id -> author
    art.querySelectorAll('a[href*="/status/"]').forEach((a) => {
      const p = parse(a.getAttribute('href') || '');
      if (!p || p.id === ownId) return;
      if (!ids.has(p.id)) ids.set(p.id, p.author);
    });
    if (ids.size !== 1) return null;
    const [id, author] = [...ids.entries()][0];
    return { id, author };
  }

  // A post is a video post if it renders a video/player element.
  function isVideoPost(article) {
    return !!article.querySelector(CONFIG.selectors.videoPlayer);
  }

  // Article text can be authored or belong to a quoted post. It is not
  // reliable evidence that the parent is deleted. Until a verified classifier
  // exists, treat all such cases as unknown rather than dead.
  function isTombstone(_article) {
    return false;
  }

  function collectFromView(source, seen, out, stats) {
    stats.domArticles = Math.max(stats.domArticles,
      document.querySelectorAll(CONFIG.selectors.article).length);
    document.querySelectorAll(CONFIG.selectors.article).forEach((art) => {
      if (stats.queued >= stats.cap) return;              // target N reached — stop
      const own = articleOwnId(art);
      if (!own || !own.id) { stats.noId++; return; }
      if (seen.has(own.id)) { stats.alreadyHad++; return; } // posted/queued/handled
      seen.add(own.id);
      stats.scanned++;
      if (isTombstone(art)) { stats.tombstone++; log(`tombstone skipped ${own.id}`, 'warn'); return; }
      const mk = mediaKind(art);
      if (!mk) { stats.noMedia++; return; }               // no video/photo media
      if (mk === 'photo' && !CONFIG.harvestPhotos) { stats.photoSkip++; return; } // opt-in
      // Prefer the embedded ORIGINAL over a wrapper re-share (see above).
      const embed = resolveEmbeddedStatus(art, own.id);
      const finalId = embed ? embed.id : own.id;
      const finalAuthor = embed ? embed.author : own.author;
      if (finalId !== own.id && seen.has(finalId)) return; // original already taken
      seen.add(finalId);
      if (embed) { stats.resolved++; log(`resolved original ${finalId} (was wrapper ${own.id})`); }
      stats.queued++;
      out.push({
        id: finalId,
        url: buildUrl(finalId, finalAuthor, mk),
        kind: 'link',
        media: mk,
        wrapperId: embed ? own.id : null,
        source,
        state: 'queued',
        day: 0, session: 0, slot: 0,
        scheduledAt: null,
        harvestedAt: new Date().toISOString(),
        errors: [],
      });
    });
  }

  // Harvest is RESUME-AWARE. The dedupe set (everything already queued/posted) is
  // the checkpoint — nothing is ever re-queued. Two modes, chosen by targetN:
  //   • targetN 0 / blank  → "new only": collect from the top and STOP at the first
  //     screen that's entirely already-harvested. New bookmarks/likes always sit at
  //     the very top, so a known screen means we've caught up. Cheapest everyday run.
  //   • targetN = N        → "next N": fast-forward past everything already harvested
  //     (short scroll pauses, no processing), then collect N genuinely-new posts from
  //     the backlog frontier downward and stop. This is "harvest the next 100/200".
  // NOTE (honest limit): X's feed is virtualised — there is no way to jump to post
  // #101, you must scroll through the earlier ones. Fast-forward makes that cheap
  // (short pauses, skipped processing) but it still loads them. The permanent fix
  // for the backlog is unbookmark-after-post (roadmap), which drops done posts off
  // the list so the top is always the frontier. Likes can't be pruned non-destructively.
  async function harvest(targetN) {
    const kind = pageKind();
    if (kind === 'other') {
      log('Open History → Bookmarks (x.com/i/history) or Likes (x.com/i/history/likes), then tap Harvest.', 'warn');
      return;
    }
    const target = Number(targetN) > 0 ? Number(targetN) : 0;
    log(`Harvesting ${target ? 'next ' + target : 'new'} from ${kind}…`);
    const posted = store.getPosted();
    const existing = new Set(store.getQueue().map((x) => x.id));
    const seen = new Set([...posted, ...existing]);
    const hadBacklog = seen.size > 0;
    const found = [];
    const stats = { domArticles: 0, scanned: 0, noId: 0, tombstone: 0,
      noMedia: 0, photoSkip: 0, resolved: 0, queued: 0, alreadyHad: 0,
      cap: target > 0 ? target : Infinity };
    let lastH = 0, stable = 0, prevQ = 0, knownStreak = 0;
    // Auto-scroll — Data Saver on. Stop at target, or when the page stops growing.
    while (stable < 3 && stats.queued < stats.cap) {
      collectFromView(kind, seen, found, stats);
      const gotNew = stats.queued - prevQ; prevQ = stats.queued;
      // "New only" mode: once we hit a couple of all-already-harvested screens in a
      // row, we've caught up to last time — stop instead of re-scrolling the backlog.
      if (!target && hadBacklog) {
        if (gotNew === 0 && stats.alreadyHad > 0) { if (++knownStreak >= 2) break; }
        else knownStreak = 0;
      }
      window.scrollBy(0, window.innerHeight * 0.9);
      // Fast-forward: a screen with nothing new is scrolled past quickly (save data);
      // a screen with fresh posts gets the full pause so media/links render first.
      await sleep(gotNew === 0 && stats.domArticles > 0 ? jitter(250, 200) : jitter(900, 500));
      if (document.body.scrollHeight === lastH) stable++; else { stable = 0; lastH = document.body.scrollHeight; }
    }
    found.forEach((it) => store.upsert(it));
    store.setQueue(dedupeQueue(store.getQueue()));
    // Remember this batch so it can be undone in one tap if links look wrong.
    GM_setValue(KEYS.lasthv, JSON.stringify({
      at: new Date().toISOString(), source: kind, ids: found.map((x) => x.id),
    }));
    const hitTarget = target && stats.queued >= stats.cap ? ` (hit target ${target})` : '';
    log(`Harvest done: ${found.length} new ${kind} link(s) queued${hitTarget}.`);
    log(`  scan — posts on page:${stats.domArticles} new:${stats.scanned} `
      + `skipped-known:${stats.alreadyHad} noMedia:${stats.noMedia} `
      + `photosOff:${stats.photoSkip} tombstone:${stats.tombstone} resolved:${stats.resolved}`);
    if (!found.length) {
      if (stats.domArticles === 0) log('  ↳ 0 posts on page — you are NOT on the History/Likes list (or it hasn\'t loaded). Scroll once, then Harvest.', 'warn');
      else if (stats.scanned === 0 && stats.alreadyHad > 0) log('  ↳ all visible posts were already harvested. Type a number (e.g. 100) in the box next to Harvest to fast-forward past them into older posts.', 'warn');
      else if (stats.photoSkip > 0 && stats.noMedia === 0) log('  ↳ all matches were photos — tap Photos to turn photo harvesting ON.', 'warn');
      else log('  ↳ posts seen but none had detectable video/photo media.', 'warn');
    }
  }

  // --------------------------------------------------- HARVEST MAINTENANCE
  // Remove a bad harvest without wiping the whole queue.
  // Undo the LAST harvest batch (only items still 'queued' — never touches
  // anything already scheduled/posted).
  function undoLastHarvest() {
    const last = JSON.parse(GM_getValue(KEYS.lasthv, '{"ids":[]}'));
    if (!last.ids || !last.ids.length) { log('No recorded last harvest to undo.', 'warn'); return; }
    const ids = new Set(last.ids);
    const q = store.getQueue();
    const kept = q.filter((x) => !(ids.has(x.id) && x.state === 'queued'));
    const removed = q.length - kept.length;
    store.setQueue(kept);
    GM_setValue(KEYS.lasthv, JSON.stringify({ at: new Date().toISOString(), source: last.source, ids: [] }));
    log(`Undo harvest: removed ${removed} queued item(s) from the last ${last.source || ''} batch.`);
  }

  // Remove one item by pasted status URL or bare id (accepts wrapper or original).
  function removeItem(term) {
    if (!term) return;
    const id = extractStatusId(String(term)) || String(term).trim();
    const q = store.getQueue();
    const kept = q.filter((x) => x.id !== id && x.wrapperId !== id && !(x.url || '').includes(id));
    const removed = q.length - kept.length;
    store.setQueue(kept);
    log(removed ? `Removed ${removed} item(s) matching "${id}".` : `No queue item matched "${id}".`);
  }

  // Wipe only 'queued' items (never scheduled/posted) — for a clean re-harvest.
  function clearQueued() {
    const q = store.getQueue();
    const kept = q.filter((x) => x.state !== 'queued');
    const removed = q.length - kept.length;
    store.setQueue(kept);
    GM_setValue(KEYS.lasthv, JSON.stringify({ at: new Date().toISOString(), source: null, ids: [] }));
    log(`Cleared ${removed} queued item(s) (incl. any parked pictures). Scheduled/posted kept.`);
  }

  // FULL reset of harvest memory. Clear-Q only drops un-built items but the
  // dedupe checkpoint (already-harvested + posted ids) still makes Harvest SKIP
  // everything it saw before — so "re-harvest all my likes" needs this. It wipes
  // the whole queue AND that checkpoint, so the next Harvest re-collects your
  // entire Likes/Bookmarks list from scratch. Captions are kept. Destructive to
  // the "already done" memory: with dryRun ON nothing was ever posted so it's
  // safe now; once you go live, forgetting posted-ids means it could re-schedule
  // posts you already sent — so this always asks first.
  function resetHarvest() {
    const q = store.getQueue();
    const posted = store.getPosted().size;
    const ok = window.confirm(
      `RE-HARVEST RESET\n\nDelete ALL ${q.length} queued/built item(s) AND forget the ` +
      `${posted} already-harvested/posted id(s)?\n\nThe next Harvest will then re-collect your ` +
      `whole Likes/Bookmarks list from the top. Captions are kept.\n\nProceed?`);
    if (!ok) { log('Reset cancelled — nothing changed.', 'warn'); return; }
    store.setQueue([]);
    GM_setValue(KEYS.posted, '[]');
    GM_setValue(KEYS.lasthv, JSON.stringify({ at: new Date().toISOString(), source: null, ids: [] }));
    log(`Reset done: queue emptied, ${posted} harvested-id(s) forgotten. Harvest again to re-collect everything.`);
  }

  // ------------------------------------------------------------- SEARCH
  // Build a filtered X search URL from CONFIG.search (popular native videos by
  // keyword) and open it. From there you can Like the results (collection), then
  // review/unlike and Harvest from your Likes. Pure navigation — posts nothing.
  function buildSearchUrl(term) {
    const s = CONFIG.search;
    const parts = [String(term || '').trim()];
    if (s.onlyNativeVideo) parts.push('filter:native_video');
    if (s.excludeReplies) parts.push('-filter:replies');
    if (s.minFaves > 0) parts.push(`min_faves:${s.minFaves}`);
    if (s.lang) parts.push(`lang:${s.lang}`);
    return `https://x.com/search?q=${encodeURIComponent(parts.filter(Boolean).join(' '))}&f=live`;
  }
  function openSearch() {
    const term = prompt(
      `Search keyword (e.g. your client's name).\nWill be filtered to native videos`
      + `${CONFIG.search.minFaves ? ` with ≥${CONFIG.search.minFaves} likes` : ''}`
      + `${CONFIG.search.excludeReplies ? ', no replies' : ''}.`);
    if (term === null) return;
    const url = buildSearchUrl(term);
    log(`Opening filtered search: q="${decodeURIComponent(url.split('q=')[1].split('&')[0])}" (Latest tab). Then tap Like search, or Harvest from your Likes after.`);
    location.assign(url);
  }

  // Read-only DOM dump of the first few posts in the current view: own id, every
  // status link, media flags, and any "From <name>" attribution. If a harvested
  // link still points at a wrapper instead of the original, tap this on the
  // Likes/Bookmarks page and send xbs-inspect.json so the selector can be tuned.
  function inspectView() {
    const arts = [...document.querySelectorAll(CONFIG.selectors.article)].slice(0, 5);
    const articles = arts.map((art, i) => {
      const own = articleOwnId(art);
      // Every /status/ href (own, embedded original, analytics…).
      const statusLinks = [...art.querySelectorAll('a[href*="/status/"]')]
        .map((a) => a.getAttribute('href')).filter(Boolean).slice(0, 16);
      // The video "From <creator>" attribution — the authoritative original link,
      // but X only mounts it once the player renders. Capture it AND note presence.
      const socialCtx = [...art.querySelectorAll('[data-testid="socialContext"]')]
        .map((e) => ({ text: (e.textContent || '').trim().slice(0, 50),
          hrefs: [...e.querySelectorAll('a')].map((a) => a.getAttribute('href')) }));
      const attribution = [...art.querySelectorAll('span, div, a')]
        .filter((e) => /^From\s/i.test((e.textContent || '').trim()) && e.children.length <= 4)
        .slice(0, 3)
        .map((e) => ({ text: e.textContent.trim().slice(0, 50),
          hrefs: [...e.querySelectorAll('a')].map((a) => a.getAttribute('href')) }));
      // Bare-link / quoted-URL re-shares: the unfurled card points at the source.
      const card = art.querySelector('[data-testid="card.wrapper"], [data-testid="card.layoutLarge.media"]');
      const cardLinks = card ? [...card.querySelectorAll('a')]
        .map((a) => a.getAttribute('href')).filter(Boolean).slice(0, 6) : [];
      // What resolveEmbeddedStatus would decide for this post, right now.
      const resolved = own && own.id ? resolveEmbeddedStatus(art, own.id) : null;
      const text = (art.querySelector('[data-testid="tweetText"]') || {}).textContent || '';
      return { i, ownId: own && own.id, ownAuthor: own && own.author,
        media: { video: isVideoPost(art), photo: !!art.querySelector(CONFIG.selectors.tweetPhoto) },
        text: text.trim().slice(0, 80),
        wouldResolveTo: resolved,   // null = keeps own id (looks native)
        socialCtx, attribution, cardLinks, statusLinks };
    });
    const res = { at: new Date().toISOString(), url: location.href, articles };
    console.log('[XBS] XBS_INSPECT=' + JSON.stringify(res));
    try {
      const u = URL.createObjectURL(new Blob([JSON.stringify(res, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a'); a.href = u; a.download = 'xbs-inspect.json';
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000);
    } catch (e) { /* console copy is enough */ }
    log(`Inspect: dumped ${articles.length} post(s) → xbs-inspect.json.`);
  }

  // ------------------------------------------------- DEAD-LINK CHECK (oEmbed)
  // Layer 2: ping oEmbed; dead posts historically returned 404. No API key.
  // 2026-09-23: publish.x.com/oembed now returns 402 (paywalled) to our tests,
  // so this is OFF by default (CONFIG.useOembedCheck). Article text is not a
  // reliable deletion signal; no confirmed-dead classifier is currently active.
  // A failed lookup does not establish deletion.
  function oembedCheck(id, author) {
    return new Promise((resolve) => {
      if (!CONFIG.useOembedCheck) { resolve(true); return; } // skip → treat alive
      const bare = `https://x.com/${author || 'i'}/status/${id}`; // no /video/1
      GM_xmlhttpRequest({
        method: 'GET',
        url: `https://publish.x.com/oembed?url=${encodeURIComponent(bare)}`,
        timeout: 8000,
        // 404 = dead. 402/others = inconclusive → don't falsely kill it.
        onload: (r) => resolve(r.status !== 404),
        onerror: () => resolve(true),
        ontimeout: () => resolve(true),
      });
    });
  }

  // ---------------------------------------------- WRAPPER → ORIGINAL (syndication)
  // The History feed does NOT expose the embedded original (BUGS.md 2026-09-26 —
  // the "From <creator>" badge only mounts on the post's own page). So we resolve
  // wrapper → original per-post from X's own free, no-auth embed data:
  //   cdn.syndication.twimg.com/tweet-result?id=<ID>&token=<t>   (react-tweet's API)
  // GM_xmlhttpRequest runs OUTSIDE page CSP, so this is not blocked like a page
  // fetch. Returns {id, author} of the ORIGINAL when the post re-shares/quotes
  // another tweet (or its video is sourced from one), else null (native post).
  function synToken(id) {
    // Well-known react-tweet token derivation ( .toString(6**2) === base 36 ).
    return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
  }
  function synFetch(id) {
    const url = `https://cdn.syndication.twimg.com/tweet-result?id=${id}`
      + `&lang=en&token=${synToken(id)}`;
    return new Promise((resolve) => {
      GM_xmlhttpRequest({
        method: 'GET', url, timeout: 9000, headers: { Accept: 'application/json' },
        onload: (r) => { try { resolve(r.status === 200 ? JSON.parse(r.responseText) : null); }
          catch (e) { resolve(null); } },
        onerror: () => resolve(null), ontimeout: () => resolve(null),
      });
    });
  }
  // Dig the original (id + handle) out of a syndication tweet object.
  function originalFromSyndication(d, wrapperId) {
    if (!d || typeof d !== 'object') return null;
    const pick = (id, author) => (id && /^\d+$/.test(String(id)) && String(id) !== wrapperId)
      ? { id: String(id), author: author || null } : null;
    // 1) Quote / retweet of another post — what Share → "Post Video" creates.
    const q = d.quoted_tweet || d.retweeted_status;
    let hit = q && pick(q.id_str || q.id, q.user && q.user.screen_name);
    if (hit) return hit;
    // 2) Re-shared video: the media entity carries its SOURCE tweet.
    const media = (d.mediaDetails || [])
      .concat((d.extended_entities && d.extended_entities.media) || [])
      .concat((d.entities && d.entities.media) || []);
    for (const m of media) {
      const su = (m.additional_media_info && m.additional_media_info.source_user)
        || m.source_user;
      hit = pick(m.source_status_id_str, su && su.screen_name);
      if (hit) return hit;
    }
    return null;
  }

  // One-tap pass over queued VIDEO links: ask X's embed data whether each is a
  // re-share and, if so, rewrite it to the ORIGINAL poster's link. Idempotent —
  // each item is checked once (resolvedVia stamp), so re-tapping is cheap. Gentle
  // ~0.5s spacing keeps it low-data and unobtrusive. Native posts are left as-is.
  async function resolveQueueLinks() {
    if (RESOLVING) { log('Fix Links already running.', 'warn'); return; }
    RESOLVING = true;
    try {
      const q = store.getQueue();
      const targets = q.filter((x) => (x.kind || 'link') === 'link' && x.media === 'video'
        && x.state === 'queued' && !x.resolvedVia);
      if (!targets.length) { log('Fix Links: nothing new to check (video links, once each).', 'warn'); return; }
      log(`Fix Links: checking ${targets.length} video link(s) via X embed data…`);
      let fixed = 0, native = 0, failed = 0;
      for (const item of targets) {
        if (!RESOLVING) { log('Fix Links stopped.', 'warn'); break; }
        const checkId = item.wrapperId || item.id;   // the id as it sits on X
        const d = await synFetch(checkId);
        if (d === null) { failed++; await sleep(jitter(500, 400)); continue; }
        const orig = originalFromSyndication(d, checkId);
        if (orig && orig.id !== item.id) {
          item.wrapperId = item.wrapperId || item.id;
          item.id = orig.id;
          item.url = buildUrl(orig.id, orig.author, item.media);
          item.resolvedVia = 'syndication'; fixed++;
          log(`  fixed wrapper ${item.wrapperId} → original ${orig.id}${orig.author ? ' (@' + orig.author + ')' : ''}`);
        } else { item.resolvedVia = 'native'; native++; }
        await sleep(jitter(500, 400));
      }
      // De-dupe (two wrappers can share one original), then persist once.
      const kept = dedupeQueue(q);
      store.setQueue(kept);
      log(`Fix Links done: ${fixed} rewritten to original, ${native} native/kept, ${failed} unresolved. Queue now ${kept.length}.`);
    } finally { RESOLVING = false; }
  }

  // ------------------------------------------------------------- SHUFFLE
  // Mixes the un-posted pool so the posting timeline is varied instead of running
  // in harvest order (where the same account/batch sits back-to-back). Only
  // 'queued' items are touched; Build reads them IN ARRAY ORDER, so reordering
  // here decides the posting order. Two modes:
  //   • Free Shuffle   — uniform Fisher-Yates over the whole pool (no value).
  //   • Spread Shuffle — value-based (groups of N): deals across groups so links
  //     that were near each other in your Likes end up far apart. See
  //     spreadShuffleQueue() below.
  // Both finish with a best-effort pass that nudges apart any two neighbours from
  // the SAME account so you don't post the same creator twice in a row.
  const authorOf = (x) =>
    (String(x.url || '').match(/(?:x|twitter)\.com\/([^/]+)\/status/) || [])[1] ||
    x.source || '';

  // Queue records use `id` / `wrapperId`; core/queue.js aliases are
  // `statusId` / `originalStatusId` / `wrapperStatusId`. Project just for the
  // decision and map the kept records back, so the stored shape is unchanged.
  function dedupeQueue(items) {
    const list = Array.isArray(items) ? items : [];
    const core = typeof globalThis === 'object' ? globalThis.QueuebirdCore : null;
    if (core && core.queue && typeof core.queue.dedupe === 'function') {
      const originals = new Map();
      const projected = list.map((item) => {
        if (typeof item !== 'object' || item === null) return item;
        const copy = { ...item, statusId: item.id, wrapperStatusId: item.wrapperId };
        originals.set(copy, item);
        return copy;
      });
      return core.queue.dedupe(projected).map((item) => originals.get(item) || item);
    }
    // Fallback: id-only dedupe that keeps records without an id.
    const seen = new Set();
    const out = [];
    for (const item of list) {
      const id = item && item.id;
      if (id !== undefined && id !== null) {
        if (seen.has(id)) continue;
        seen.add(id);
      }
      out.push(item);
    }
    return out;
  }

  function spreadOrder(items, groupSize, seed) {
    const core = typeof globalThis === 'object' ? globalThis.QueuebirdCore : null;
    if (!core || !core.spread || typeof core.spread.spread !== 'function') return null;
    return core.spread.spread(items, { groupSize, seed });
  }

  function spreadSameAuthor(a) {
    // Pure swaps only — never adds or drops an item.
    for (let i = 1; i < a.length; i++) {
      if (authorOf(a[i]) !== authorOf(a[i - 1])) continue;
      let swap = -1;
      for (let k = i + 1; k < a.length; k++) {
        if (authorOf(a[k]) !== authorOf(a[i - 1])) { swap = k; break; }
      }
      if (swap > -1) { const t = a[i]; a[i] = a[swap]; a[swap] = t; }
    }
  }

  function shuffleQueue() {
    const pr = shufflePoolRest();
    if (!pr) return;
    fisherYates(pr.pool);
    commitShuffle(pr.pool, pr.rest,
      `Free-shuffled ${pr.pool.length} un-posted link(s) into a random order. Tap Build to re-schedule.`);
  }

  // Shared: pull the schedulable un-posted pool out of the queue. Parked photos
  // stay in `rest` when Mix Pics is OFF; when ON they're part of the pool.
  function shufflePoolRest() {
    const q = store.getQueue();
    const pool = q.filter((x) => x.state === 'queued' && isSchedulable(x));
    const rest = q.filter((x) => !(x.state === 'queued' && isSchedulable(x)));
    if (pool.length < 2) {
      log('Nothing to shuffle — need 2+ un-posted, schedulable links in the pool.', 'warn');
      return null;
    }
    return { pool, rest };
  }
  function fisherYates(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
  }
  // Commit a freshly-ordered pool as the new posting order + best-effort same-
  // author spacing. A re-shuffle invalidates any stamped schedule, so clear it —
  // Build re-lays the whole pool in the new order.
  function commitShuffle(pool, rest, msg) {
    spreadSameAuthor(pool);
    pool.forEach((x) => { x.scheduledAt = null; x.day = 0; x.session = 0; x.slot = 0; });
    store.setQueue([...rest, ...pool]);
    log(msg);
  }

  // SPREAD shuffle (by group size N) — for when similar likes sit in runs (e.g.
  // 15–20 similar posts in a row). Splits the pool into consecutive groups of N in
  // harvest order (group A = links 1..N, group B = N+1..2N, …), shuffles inside
  // each group AND the group order, then DEALS one link at a time from a different
  // group each step (like dealing cards off several piles), re-randomising the
  // group order every pass. Result: links that were near each other end up far
  // apart, and the sequence is still random — NOT a fixed "1..10 then 11..20"
  // order, but e.g. one from 1..10, then 61..70, then 91..100, then 51..60…
  // Smaller N = more groups = similar links spread wider.
  function spreadShuffleQueue(groupSize) {
    const pr = shufflePoolRest();
    if (!pr) return;
    const n = Math.max(2, Math.floor(Number(groupSize) || 10));
    const { pool, rest } = pr;
    const seed = Math.floor(Math.random() * 0x100000000);
    const result = spreadOrder(pool, n, seed);
    if (!result || !result.ok) {
      log('Spread shuffle needs the core bundle; nothing changed.', 'warn');
      return;
    }
    commitShuffle(result.items, rest,
      `Spread-shuffled ${result.items.length} link(s) in ${Math.ceil(pool.length / n)} group(s) of ${n} — similar/adjacent links pulled apart (seed ${seed}). Tap Build to re-schedule.`);
  }

  // ------------------------------------------------------------- LIKE BOT
  // Likes the posts currently in view (scrolling to load more) up to a cap, so
  // the owner can use Likes as a collection surface: filter a search, Like N,
  // then review/unlike by hand, then Harvest from Likes.
  //
  // SAFETY, honestly: automated bulk-liking is exactly what X's platform-
  // manipulation systems watch for. Doing too many, too fast, risks YOUR account
  // (rate-limit → temp lock → in the worst case suspension). So this is:
  //   • OFF by default — obeys CONFIG.dryRun (preview-only until you flip it),
  //   • confirmed once per page load before the first LIVE like,
  //   • capped (never more than CONFIG.like.maxPerRun in a run),
  //   • paced with human-ish gaps (NOT to evade anything — to stay under limits).
  // A search for a name also surfaces OTHER people's posts, so it will like some
  // accounts that aren't your client — tighten the search filters first, and the
  // review-then-unlike step is your safety net.
  let LIKING = false;

  // Is this button already in the liked state? X swaps testid like→unlike.
  const isLikedBtn = (b) => b.getAttribute('data-testid') === 'unlike' ||
    b.getAttribute('aria-pressed') === 'true';

  // One like, with a fallback event sequence. A bare .click() sometimes lands
  // on X's React wrapper without toggling the control, and X often REPLACES the
  // button node after a like — so we verify by re-finding the post by id, not by
  // trusting the old element reference.
  async function clickLikeOnce(b, own) {
    const nowLiked = () => {
      if (!own) return isLikedBtn(b);
      const arts = [...document.querySelectorAll(CONFIG.selectors.article)];
      for (const a of arts) {
        const o = articleOwnId(a);
        if (o && o.id === own.id) return !!a.querySelector('[data-testid="unlike"]');
      }
      return false;
    };
    b.click();
    await sleep(700);
    if (nowLiked()) return true;
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      b.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, button: 0 }));
      await sleep(40);
    }
    await sleep(700);
    return nowLiked();
  }

  async function likeVisible(targetN) {
    if (LIKING) { log('Already liking.', 'warn'); return; }
    const want = Math.min(Number(targetN) > 0 ? Number(targetN) : CONFIG.like.cap, CONFIG.like.maxPerRun);
    const preview = !!CONFIG.likeDryRun;
    // Works anywhere posts render — search results, a profile, or the feed. A
    // profile or a filtered search is the sane use (you know whose content it is).
    const path = location.pathname;
    const knownPage = /\/search|\/home/.test(path) ||
      /^\/[^/]+(\/(with_replies|media|likes|highlights)?)?$/.test(path);
    if (!knownPage) log('Tip: Like is meant for a filtered search or a profile. Liking whatever is in view here.', 'warn');
    if (!preview && !likeVisible._ok) {
      const ok = window.confirm(
        `LIKE BOT — live mode\n\nAbout to LIKE up to ${want} posts in view, ~1.8–3.4s apart.\n\n` +
        `These are REAL likes on other people's posts and count as automation, ` +
        `which can get your account rate-limited or locked. Only proceed on a ` +
        `search you've filtered to your client's content.\n\nProceed?`);
      if (!ok) { log('Like cancelled.', 'warn'); return; }
      likeVisible._ok = true; // confirmed for the rest of this page load
    }
    LIKING = true;
    log(preview
      ? `[dryRun] Preview: would like up to ${want} post(s). Toggle "Likes: live" to actually like.`
      : `liking up to ${want} post(s)…`);

    // Each post is handled ONCE per run, keyed by its status id. Without this,
    // a preview run (where nothing changes on the page) would re-count the same
    // visible posts forever instead of moving down the page.
    const seen = new Set();
    let done = 0, dryPasses = 0, fails = 0;
    try {
      while (done < want && LIKING && fails < 3 && dryPasses < 40) {
        const btns = [...document.querySelectorAll(`${CONFIG.selectors.article} ${CONFIG.selectors.likeButton}, ${CONFIG.selectors.article} [data-testid="unlike"]`)];
        let fresh = 0;
        for (const b of btns) {
          if (!LIKING || done >= want) break;
          const art = b.closest(CONFIG.selectors.article);
          if (!art) continue;
          const own = articleOwnId(art);
          const key = own ? `id:${own.id}` : null;
          if (key ? seen.has(key) : b.dataset.xbsSeen === '1') continue;
          if (key) seen.add(key); else b.dataset.xbsSeen = '1';
          const tag = own ? own.id : '?';
          fresh++;

          if (preview) {
            if (isLikedBtn(b)) { log(`[dryRun] already liked ${tag} — skipped`); continue; }
            log(`[dryRun] would like ${tag} (${done + 1}/${want})`);
            done++;
            continue;
          }
          if (isLikedBtn(b)) { log(`already liked ${tag} — skipped`); continue; }
          const ok = await clickLikeOnce(b, own);
          if (ok) {
            done++; fails = 0;
            log(`liked ${tag} (${done}/${want})`);
          } else {
            fails++;
            log(`like did NOT register on ${tag} — X's like button shape may have changed. Stopping to avoid noise.`, 'warn');
            if (fails >= 3) break;
          }
          await sleep(jitter(CONFIG.like.minGapMs, CONFIG.like.gapSpread));
        }

        if (preview) {
          // Preview never changes the page, so just walk down it quickly.
          if (fresh === 0) dryPasses++; else dryPasses = 0;
          if (done < want) { window.scrollBy(0, window.innerHeight * 0.9); await sleep(250); }
        } else if (fresh === 0) {
          window.scrollBy(0, window.innerHeight * 0.9);
          await sleep(jitter(900, 500));
        }
      }
      log(preview
        ? `[dryRun] Preview done: ${done} post(s) shown. Nothing was liked. Toggle "Likes: live" to run it for real.`
        : `Like run done: ${done} post(s)${done >= want ? '' : ' (ran out / stopped)'}. Review & unlike any you don't want, then Harvest from Likes.`);
    } finally { LIKING = false; }
  }

  // --------------------------------------------------------- SCHEDULE (math)
  // Photo links are a SEPARATE pool from videos. A photo is only eligible for
  // scheduling when CONFIG.mixPictures is ON; otherwise it stays parked (saved,
  // never Built/Run). Captions and video links are always schedulable.
  const isPhotoItem = (x) => x.media === 'photo';
  const isSchedulable = (x) => !isPhotoItem(x) || CONFIG.mixPictures;

  // Pure, local, no DOM, no network. Splits queued items into day/session/slot
  // and stamps each with a WAT timestamp. Idempotent: re-runnable any time.
  function buildSchedule() {
    const p = CONFIG.presets[CONFIG.active];
    const perDay = p.postsPerSession * p.sessions;
    const all = store.getQueue().filter((x) => x.state === 'queued');
    const queue = all.filter(isSchedulable);
    const parkedPics = all.length - queue.length;
    if (!queue.length) {
      log(parkedPics
        ? `Nothing schedulable — ${parkedPics} picture(s) are parked. Turn Mix Pics ON to include them.`
        : 'Nothing queued to schedule.', 'warn');
      return;
    }

    const [sh, sm] = CONFIG.startTime.split(':').map(Number);
    const evenGapMin = Math.max(0, Math.floor(Number(CONFIG.gapMinutes) || 0));
    let n = 0;
    const cap = Math.min(queue.length, CONFIG.daysAhead * perDay, CONFIG.dailyCap * CONFIG.daysAhead);
    for (let i = 0; i < cap; i++) {
      const item = queue[i];
      const day = Math.floor(n / perDay);
      const within = n % perDay;
      const session = Math.floor(within / p.postsPerSession);
      const slot = within % p.postsPerSession;

      const d = new Date();
      d.setDate(d.getDate() + day);
      d.setHours(sh, sm, 0, 0);
      if (evenGapMin > 0) {
        // Steady drip: every post evenGapMin minutes apart from startTime.
        // Sessions/slots still recorded for reference but don't shape the time.
        d.setMinutes(d.getMinutes() + within * evenGapMin);
      } else {
        // Preset session bursts: sessionHours between sessions, gapSeconds within.
        // (jittered spacing handled at run time)
        d.setHours(d.getHours() + session * p.sessionHours);
        d.setSeconds(d.getSeconds() + slot * p.gapSeconds);
      }

      item.day = day; item.session = session; item.slot = slot;
      item.scheduledAt = d.toISOString();
      store.upsert(item);
      n++;
    }
    const spacing = evenGapMin > 0 ? `${evenGapMin} min apart (drip)` : `${CONFIG.active} bursts`;
    log(`Schedule built: ${cap} posts across ${Math.ceil(cap / perDay)} day(s), ${spacing}.`
      + (parkedPics ? `  (${parkedPics} picture(s) parked — Mix Pics is OFF.)` : ''));
  }

  // ---------------------------------------------------- COMPOSER INSERT
  // Live X (2026-12-01) uses a textarea now, not Draft.js contenteditable.
  // Setting .value through the prototype setter and firing input shows text but
  // leaves React's state empty, so the Post button stays disabled. Use the
  // browser's own insertText command and verify the editor afterwards. Never
  // append: any existing, different draft aborts so the user's work survives.
  function insertIntoComposer(box, text) {
    if (!box) return false;
    const isTextarea = box.tagName === 'TEXTAREA';
    const read = () => (isTextarea ? box.value : box.innerText) || '';
    const before = read();

    // Prefer the shared decision layer: it never appends, treats an identical
    // editor as a no-op and aborts on someone else's draft.
    const core = typeof globalThis !== 'undefined' ? globalThis.QueuebirdCore : null;
    if (core && core.composer) {
      const plan = core.composer.planComposerInsert({ draft: before, text });
      if (!plan.ok) return false;
      if (plan.action === 'none') return true;
      box.focus();
      try {
        if (!document.execCommand('insertText', false, text)) return false;
      } catch (e) {
        return false;
      }
      const check = core.composer.verifyComposerContent(read(), text);
      return check.ok === true;
    }

    // Fallback for a copy built without the core bundle.
    if (before === text) return true;
    if (before.trim()) return false;
    box.focus();
    let ok = false;
    try { ok = document.execCommand('insertText', false, text); } catch (e) { ok = false; }
    return ok && read() === text;
  }

  // ------------------------------------------------- SCHEDULE PICKER (DOM)
  // Mapped on-device 2026-09-26: the picker is native <select>s on the
  // /compose/post/schedule route (Month/Day/Year/Hour/Minute/AM-PM) + Confirm.
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];
  const pad2 = (n) => String(n).padStart(2, '0');

  // React tracks <select> value on the instance; use the prototype setter then
  // fire input+change so React's onChange sees it.
  function setNativeSelect(sel, value) {
    const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    desc.set.call(sel, value);
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // Pick the option whose visible text equals `text`, or (fallback) whose
  // numeric value equals Number(text). Sets it via the React-safe setter.
  function selectOption(sel, text) {
    const want = String(text);
    let opt = [...sel.options].find((o) => o.textContent.trim() === want);
    if (!opt) opt = [...sel.options].find((o) => Number(o.textContent) === Number(want));
    if (!opt) return false;
    setNativeSelect(sel, opt.value);
    return true;
  }

  const optMax = (sel) => Math.max(...[...sel.options].map((o) => Number(o.textContent) || 0));

  // Resolve the 6 selects. Prefer X's ids; if those miss, classify by option
  // signature so a future id change doesn't break scheduling.
  function findScheduleSelects() {
    const S = CONFIG.selectors.schedule;
    const byId = {
      month: document.querySelector(S.month), day: document.querySelector(S.day),
      year: document.querySelector(S.year), hour: document.querySelector(S.hour),
      minute: document.querySelector(S.minute), ampm: document.querySelector(S.ampm),
    };
    if (Object.values(byId).every(Boolean)) return byId;
    const sels = [...document.querySelectorAll('select')];
    const out = { month: null, day: null, year: null, hour: null, minute: null, ampm: null };
    sels.forEach((s) => {
      const texts = [...s.options].map((o) => o.textContent.trim());
      if (texts.includes('December')) out.month = s;
      else if (texts.includes('AM') || texts.includes('PM')) out.ampm = s;
      else if (texts.some((t) => /^20\d\d$/.test(t))) out.year = s;
      else if (optMax(s) >= 32) out.minute = s;
      else if (optMax(s) <= 12) out.hour = s;
      else out.day = s;
    });
    return out;
  }

  // Find a clickable element by exact visible text (e.g. "Confirm").
  function findByText(text) {
    return [...document.querySelectorAll('[role="button"], button, [data-testid]')]
      .find((el) => (el.textContent || '').trim() === text) || null;
  }

  // Open the picker (if needed), set all six selects to the WAT wall-clock time
  // of whenISO, then click Confirm. The device is on WAT and the picker is WAT,
  // so local getters map 1:1 (verified Check 3). Throws on any missing field.
  async function setSchedulePicker(whenISO) {
    if (!SCHEDULER_MAPPED) throw new Error('Schedule picker not mapped.');
    const d = new Date(whenISO);
    // Open the schedule route if the selects aren't already present.
    if (!document.querySelector(CONFIG.selectors.schedule.month)) {
      const btn = document.querySelector(CONFIG.selectors.scheduleButton);
      if (!btn) throw new Error('schedule button not found');
      btn.click();
      for (let i = 0; i < 20 && !document.querySelector('select'); i++) await sleep(150);
    }
    const s = findScheduleSelects();
    const missing = Object.entries(s).filter(([, v]) => !v).map(([k]) => k);
    if (missing.length) throw new Error('picker fields missing: ' + missing.join(','));

    const hour12 = ((d.getHours() + 11) % 12) + 1;
    const ampm = d.getHours() < 12 ? 'AM' : 'PM';
    // Set year+month first so the day option list matches that month, then day.
    const steps = [
      [s.year, d.getFullYear()], [s.month, MONTHS[d.getMonth()]], [s.day, d.getDate()],
      [s.hour, hour12], [s.minute, pad2(d.getMinutes())], [s.ampm, ampm],
    ];
    for (const [sel, val] of steps) {
      if (!selectOption(sel, val)) throw new Error(`could not set ${val} on a picker select`);
      await sleep(120);
    }
    const confirm = findByText('Confirm');
    if (!confirm) throw new Error('Confirm button not found');
    confirm.click();
    await sleep(jitter(800, 500));
    return true;
  }

  async function schedulePost(item) {
    const text = item.text || item.url;   // caption items carry .text, links .url
    log(`${CONFIG.dryRun ? '[dryRun] ' : ''}scheduling ${item.kind || 'link'} ${item.id} for ${item.scheduledAt}`);
    if (CONFIG.dryRun) { item.state = 'scheduled'; store.upsert(item); return true; }
    if (!SCHEDULER_MAPPED) { log('Live scheduling blocked: native picker mapping stale (#96).', 'warn'); return false; }
    // Live path (enabled only after tests) --------------------------------
    location.assign('https://x.com/compose/post');
    await sleep(jitter(2500, 1500));
    const box = document.querySelector(CONFIG.selectors.composerBox);
    if (!box) { item.errors.push('composer not found'); item.state = 'rejected'; store.upsert(item); return false; }
    if (!insertIntoComposer(box, text)) { item.errors.push('insert failed'); item.state = 'rejected'; store.upsert(item); return false; }
    try { await setSchedulePicker(item.scheduledAt); } catch (e) { item.errors.push(String(e)); item.state = 'rejected'; store.upsert(item); return false; }
    // Submit the scheduled post via the composer's Post/Schedule button.
    const submit = document.querySelector(CONFIG.selectors.tweetButton);
    if (!submit) { item.errors.push('submit button not found'); item.state = 'rejected'; store.upsert(item); return false; }
    if (submit.getAttribute('aria-disabled') === 'true' || submit.disabled) {
      item.errors.push('submit disabled (possible queue ceiling)'); item.state = 'rejected'; store.upsert(item); return false;
    }
    submit.click();
    await sleep(jitter(2500, 1500));
    // Basic success check: composer closed. TODO(first live run): also confirm
    // the item appears in Unsent Posts before unbookmarking (trickled).
    if (document.querySelector(CONFIG.selectors.composerBox)) {
      item.errors.push('composer still open after submit — not confirmed'); item.state = 'rejected'; store.upsert(item); return false;
    }
    item.state = 'scheduled'; store.upsert(item); return true;
  }

  // ------------------------------------------------------------ ORCHESTRATE
  let RUNNING = false;
  let RESOLVING = false;

  async function runSchedule() {
    if (RUNNING) { log('Already running.', 'warn'); return; }
    RUNNING = true;
    try {
      const items = store.getQueue()
        .filter((x) => x.state === 'queued' && x.scheduledAt)
        .sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt));
      if (!items.length) { log('Nothing to run — tap Build first.', 'warn'); return; }
      log(`${CONFIG.dryRun ? '[dryRun] ' : ''}running ${items.length} posts…`);
      for (const item of items) {
        if (!RUNNING) { log('Stopped.', 'warn'); break; }
        // Layer 2 dead-link check right before scheduling — link items only.
        if ((item.kind || 'link') === 'link' && item.url) {
          const author = (item.url.match(/x\.com\/([^/]+)\/status/) || [])[1];
          const alive = await oembedCheck(item.id, author);
          if (!alive) { item.state = 'dead'; store.upsert(item); log(`dead, skipped ${item.id}`, 'warn'); continue; }
        }
        const ok = await schedulePost(item);
        if (ok && CONFIG.unbookmarkAfterPost && item.source === 'bookmarks') {
          await unbookmarkAfterPost(item);
        }
        await sleep(jitter(1500, 1500)); // trickle writes, human-ish
      }
      log('Run complete.');
    } finally { RUNNING = false; }
  }

  // Trickled unbookmark once a bookmarked item is safely scheduled — the
  // permanent backlog fix (keeps the top of Bookmarks as the un-done frontier).
  // Honest state: the remove control isn't DOM-mapped yet, so this only logs the
  // intent. When BOOKMARK_REMOVE_MAPPED flips true (after an on-device Inspect of
  // the ••• menu → "Remove from Bookmarks"), wire the real click here.
  async function unbookmarkAfterPost(item) {
    if (CONFIG.dryRun || !BOOKMARK_REMOVE_MAPPED) {
      log(`${CONFIG.dryRun ? '[dryRun] ' : ''}would unbookmark ${item.id} (remove control not mapped yet)`);
      return;
    }
    // TODO(on-device): open the post's ••• menu, click "Remove from Bookmarks".
    log(`unbookmark ${item.id}: mapping pending`, 'warn');
  }

  function panic() {
    RUNNING = false;
    RESOLVING = false;
    LIKING = false;
    log('PANIC: run halted. In-flight items left as-is.', 'warn');
  }

  // Multi-line stats readout (Status button). Pure read, always safe.
  function statusSummary() {
    const q = store.getQueue();
    const by = (s) => q.filter((x) => x.state === s).length;
    const unbuilt = q.filter((x) => x.state === 'queued' && !x.scheduledAt);
    const vidPool = unbuilt.filter((x) => x.media !== 'photo').length;   // videos + captions
    const picPool = unbuilt.filter((x) => x.media === 'photo').length;   // parked pictures
    const built = q.filter((x) => x.state === 'queued' && x.scheduledAt).length;
    const postedIds = store.getPosted().size;
    const today = new Date().toDateString();
    const schedToday = q.filter((x) => x.scheduledAt &&
      new Date(x.scheduledAt).toDateString() === today).length;
    const nextAt = q.filter((x) => x.state === 'queued' && x.scheduledAt)
      .map((x) => x.scheduledAt).sort()[0];
    const nextStr = nextAt
      ? new Date(nextAt).toLocaleString('en-GB', { timeZone: CONFIG.timezone })
      : '—';
    const p = CONFIG.presets[CONFIG.active];
    const perDay = p.postsPerSession * p.sessions;
    return [
      `videos+caps:${vidPool}  pictures(parked):${picPool}  ready(built):${built}  handed-to-X:${by('scheduled')}`,
      `dead:${by('dead')}  rejected:${by('rejected')}  posted-ids tracked:${postedIds}`,
      `scheduled today:${schedToday}  next:${nextStr}`,
      `preset:${CONFIG.active} (${p.postsPerSession}×${p.sessions}=${perDay}/day)  start:${CONFIG.startTime}  gap:${CONFIG.gapMinutes > 0 ? CONFIG.gapMinutes + 'min drip' : 'bursts'}  daysAhead:${CONFIG.daysAhead}  cap:${CONFIG.dailyCap}/day  mixPics:${CONFIG.mixPictures}  postDryRun:${CONFIG.dryRun}  likes:${CONFIG.likeDryRun ? 'dry' : 'LIVE'}  comm:${CONFIG.communityDryRun ? 'dry' : 'LIVE'}`,
      `account:@${ACCOUNT || '?'}  general:${getGeneral().length}`,
    ].join('\n');
  }

  // ------------------------------------------------------------- SELF-TEST
  // Runs the PURE logic — schedule math, shuffle/spread, picture parking,
  // search-URL builder, syndication parsing, dead-link regex, id/url helpers —
  // against synthetic data and reports PASS/FAIL in the panel log. It touches NO
  // X page, makes NO network calls, and posts/likes NOTHING. It snapshots your
  // real queue + settings and RESTORES them in a finally, so it never disturbs
  // your pool. (The DOM-dependent parts — like button, composer, picker, harvest
  // scan — can't be checked off the live page; those stay the on-device dryRun
  // tests + Probe.) Safe to tap anytime.
  function selfTest() {
    const results = [];
    const ok = (name, cond) => results.push({ name, pass: !!cond });
    const eqSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
    const snap = {
      queue: JSON.parse(JSON.stringify(store.getQueue())),
      posted: [...store.getPosted()],
      settings: GM_getValue(KEYS.settings, '{}'),
      general: GM_getValue(GENERAL_KEY, '[]'),
      account: ACCOUNT,
      active: CONFIG.active, mix: CONFIG.mixPictures, days: CONFIG.daysAhead,
      cap: CONFIG.dailyCap, start: CONFIG.startTime, gap: CONFIG.gapMinutes,
    };
    try {
      // -- id / url helpers --
      ok('extractStatusId', extractStatusId('/bob/status/12345/video/1') === '12345');
      ok('buildUrl video', buildUrl('123', 'bob', 'video').endsWith('/bob/status/123/video/1'));
      ok('buildUrl photo', buildUrl('123', 'bob', 'photo').endsWith('/bob/status/123/photo/1'));
      ok('authorOf', authorOf({ url: 'https://x.com/alice/status/1' }) === 'alice');
      // -- filtered search URL --
      const su = decodeURIComponent(buildSearchUrl('rosemary'));
      ok('search term', su.includes('rosemary'));
      ok('search native_video', su.includes('filter:native_video'));
      ok('search min_faves', su.includes('min_faves:1000'));
      // -- syndication (wrapper -> original) parsing --
      ok('syn quoted', (() => { const r = originalFromSyndication(
        { quoted_tweet: { id_str: '999', user: { screen_name: 'og' } } }, '111');
        return r && r.id === '999' && r.author === 'og'; })());
      ok('syn media source', (() => { const r = originalFromSyndication(
        { mediaDetails: [{ source_status_id_str: '888',
          additional_media_info: { source_user: { screen_name: 'src' } } }] }, '111');
        return r && r.id === '888' && r.author === 'src'; })());
      ok('syn native -> null', originalFromSyndication({ full_text: 'hi' }, '111') === null);
      ok('syn same-id -> null', originalFromSyndication({ quoted_tweet: { id_str: '111' } }, '111') === null);
      ok('synToken format', (() => { const t = synToken('1234567890123456789');
        return typeof t === 'string' && t.length > 0 && !/[0.]/.test(t); })());
      // -- dead-link (tombstone) regex --
      // -- untrusted article text does not prove parent deletion --
      const fakeArt = (txt, hasVideo) => ({
        querySelector: (s) => (hasVideo && /video/i.test(s)) ? {} : null, innerText: txt });
      ok('unavailable wording is inconclusive', isTombstone(fakeArt('This post was deleted.', false)) === false);
      ok('tombstone alive', isTombstone(fakeArt('This post was deleted.', true)) === false);
      // -- picture parking / isSchedulable --
      CONFIG.mixPictures = false;
      ok('park photo (mix off)', isSchedulable({ media: 'video' }) === true
        && isSchedulable({ media: 'photo' }) === false);
      CONFIG.mixPictures = true;
      ok('mix photo (mix on)', isSchedulable({ media: 'photo' }) === true);
      // -- schedule math (large pool, cap) --
      CONFIG.active = '12x4'; CONFIG.daysAhead = 1; CONFIG.dailyCap = 48;
      CONFIG.startTime = '00:00'; CONFIG.mixPictures = false;
      const p = CONFIG.presets['12x4'];
      const perDay = p.postsPerSession * p.sessions;                 // 48
      const mk = (i, media) => ({ id: 'T' + i, url: `https://x.com/u${i % 5}/status/${i}`,
        kind: 'link', media, state: 'queued', day: 0, session: 0, slot: 0,
        scheduledAt: null, source: 'selftest', errors: [] });
      const big = []; for (let i = 0; i < 50; i++) big.push(mk(i, 'video'));
      store.setQueue(big); buildSchedule();
      let q2 = store.getQueue();
      const built = q2.filter((x) => x.scheduledAt);
      ok('build caps at perDay', built.length === Math.min(50, perDay));
      ok('build all day 0', q2.filter((x) => x.scheduledAt && x.day === 0).length === built.length);
      ok('build session boundary', built[12] && built[12].session === 1 && built[12].slot === 0);
      ok('build last slot', built[47] && built[47].session === 3 && built[47].slot === 11);
      // -- per-post even spacing (gapMinutes drip) --
      CONFIG.gapMinutes = 30; CONFIG.startTime = '09:00';
      store.setQueue(big.map((x) => ({ ...x, state: 'queued', scheduledAt: null })));
      buildSchedule();
      const drip = store.getQueue().filter((x) => x.scheduledAt)
        .sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt));
      const t0 = new Date(drip[0].scheduledAt);
      const t1 = new Date(drip[1].scheduledAt);
      const t2 = new Date(drip[2].scheduledAt);
      ok('drip start honours startTime', t0.getHours() === 9 && t0.getMinutes() === 0);
      ok('drip gap = gapMinutes', (t1 - t0) === 30 * 60000 && (t2 - t1) === 30 * 60000);
      CONFIG.gapMinutes = 0; CONFIG.startTime = '00:00';
      // -- picture parking through Build (small pool) --
      const small = [mk(1, 'video'), mk(2, 'video'), mk(3, 'video'), mk(4, 'video'),
        mk(900, 'photo'), mk(901, 'photo')];
      CONFIG.mixPictures = false;
      store.setQueue(small.map((x) => ({ ...x }))); buildSchedule();
      q2 = store.getQueue();
      ok('build parks photos (mix off)',
        q2.filter((x) => x.media === 'video' && x.scheduledAt).length === 4
        && q2.filter((x) => x.media === 'photo' && x.scheduledAt).length === 0);
      CONFIG.mixPictures = true;
      store.setQueue(small.map((x) => ({ ...x }))); buildSchedule();
      q2 = store.getQueue();
      ok('build mixes photos (mix on)',
        q2.filter((x) => x.media === 'photo' && x.scheduledAt).length === 2);
      // -- shuffle: permutation, no loss/dupes --
      const beforeIds = big.map((x) => x.id);
      store.setQueue(big.map((x) => ({ ...x, state: 'queued', scheduledAt: null })));
      CONFIG.mixPictures = true; shuffleQueue();
      const afterIds = store.getQueue().map((x) => x.id);
      ok('shuffle keeps every id', eqSet(beforeIds, afterIds));
      ok('shuffle no dupes', new Set(afterIds).size === afterIds.length);
      // -- spread shuffle: permutation + strong diversification (groups of 10) --
      const tagged = big.map((x, i) => ({ ...x, grp: Math.floor(i / 10),
        state: 'queued', scheduledAt: null }));
      store.setQueue(tagged); CONFIG.mixPictures = true; spreadShuffleQueue(10);
      const outQ = store.getQueue();
      ok('spread keeps every id', eqSet(beforeIds, outQ.map((x) => x.id)));
      ok('spread no dupes', new Set(outQ.map((x) => x.id)).size === outQ.length);
      let sameGrpAdj = 0;
      for (let i = 1; i < outQ.length; i++) if (outQ[i].grp === outQ[i - 1].grp) sameGrpAdj++;
      ok('spread separates original groups', sameGrpAdj <= 8); // random baseline ~10
      // -- spreadSameAuthor separates a solvable case --
      const sp = [{ url: 'x.com/a/status/1' }, { url: 'x.com/a/status/2' },
        { url: 'x.com/b/status/3' }, { url: 'x.com/c/status/4' }];
      spreadSameAuthor(sp);
      let adj = 0; for (let i = 1; i < sp.length; i++)
        if (authorOf(sp[i]) === authorOf(sp[i - 1])) adj++;
      ok('spread separates authors', adj === 0);
      // -- queue dedupe through core/queue.js (id + wrapper aliases) --
      ok('dedupe by id', dedupeQueue([{ id: 'D1' }, { id: 'D1' }]).length === 1);
      ok('dedupe wrapper alias',
        dedupeQueue([{ id: 'D2', wrapperId: 'D3' }, { id: 'D3' }]).length === 1);
      ok('dedupe keeps malformed', dedupeQueue([{ nope: 1 }, { nope: 1 }]).length === 2);
      // -- core spread repeats for a given seed --
      const seedPool = [{ id: 'S1' }, { id: 'S2' }, { id: 'S3' }, { id: 'S4' }];
      const s1 = spreadOrder(seedPool, 2, 42);
      const s2 = spreadOrder(seedPool, 2, 42);
      ok('spread deterministic seed', s1 && s2 && s1.ok === true
        && s1.items.map((x) => x.id).join(',') === s2.items.map((x) => x.id).join(','));
      // -- account scoping: pools are per handle --
      const prevAcct = ACCOUNT;
      setAccount('alice', false);
      ok('scopedKey namespaced', scopedKey('xbs_queue') === 'xbs_queue::alice');
      ok('v2 key namespaced', v2Key('queue') === 'queue::alice');
      setAccount('bob', false);
      ok('scopedKey switches account', scopedKey('xbs_queue') === 'xbs_queue::bob');
      ok('v2 key switches account', v2Key('queue') === 'queue::bob');
      ACCOUNT = '';
      ok('scopedKey unscoped fallback', scopedKey('xbs_queue') === 'xbs_queue');
      ok('v2 key defaults when unscoped', v2Key('queue') === 'queue::default');
      setAccount(prevAcct, false);
      // -- v2 pool round-trip through the shipped store --
      ok('v2 store roundtrip', (() => {
        store.setQueue([{ id: 'V2', state: 'queued' }]);
        const out = store.getQueue();
        return out.length === 1 && out[0].id === 'V2';
      })());
      // -- general queue: dedupe on add, skip posted/queued on pull --
      setGeneral([]);
      const g1 = mk(1, 'video'), g2 = mk(2, 'video');
      ok('general add', generalAdd([g1, g2], 'niche') === 2);
      ok('general add dedupes', generalAdd([g1], 'niche') === 0);
      ok('general tag stored', getGeneral().every((x) => x.genTag === 'niche'));
      store.setQueue([]);
      store.addPosted('T2');
      ok('general pull skips posted', generalPull('', 0) === 1 && store.getQueue().length === 1);
      ok('general pull clears tag', store.getQueue()[0].source === 'general'
        && !('genTag' in store.getQueue()[0]));
      ok('general pull dedupes queued', generalPull('', 0) === 0);
      setGeneral([]);
      // -- community planner: per-community cap + no repeat of done posts --
      const cpool = [mk(1, 'video'), mk(2, 'video'), mk(3, 'video'), mk(4, 'video')];
      cpool[0].communities = ['All'];
      const plan = planCommunityPosts(
        { name: 'test', communities: [{ name: 'All', url: 'u1' }, { name: 'Niche', url: 'u2' }] },
        cpool, 2);
      ok('community plan caps per community',
        plan.filter((p) => p.community === 'All').length === 2
        && plan.filter((p) => p.community === 'Niche').length === 2);
      ok('community plan skips already-posted community',
        !plan.some((p) => p.community === 'All' && p.id === 'T1'));
      // Second plan with the first plan's ids recorded must pick different links.
      const doneMap = { All: ['T2', 'T3'], Niche: ['T2', 'T3'] };
      const plan2 = planCommunityPosts(
        { name: 'test', communities: [{ name: 'All', url: 'u1' }, { name: 'Niche', url: 'u2' }] },
        cpool, 2, doneMap);
      ok('community plan does not repeat previous plan',
        plan2.every((p) => !doneMap[p.community].includes(p.id)));
      ok('session collections persist (in SETTABLE)', SETTABLE.includes('sessionCollections'));
    } catch (e) {
      results.push({ name: 'EXCEPTION: ' + (e && e.message || e), pass: false });
    } finally {
      setAccount(snap.account, false);
      store.setQueue(snap.queue);
      store.setPosted(snap.posted);
      GM_setValue(KEYS.settings, snap.settings);
      GM_setValue(GENERAL_KEY, snap.general);
      CONFIG.active = snap.active; CONFIG.mixPictures = snap.mix;
      CONFIG.daysAhead = snap.days; CONFIG.dailyCap = snap.cap; CONFIG.startTime = snap.start;
      CONFIG.gapMinutes = snap.gap;
    }
    const passed = results.filter((r) => r.pass).length;
    const failed = results.filter((r) => !r.pass);
    log(`Self-Test: ${passed}/${results.length} passed${failed.length ? '' : ' — all green, your pool untouched.'}`);
    failed.forEach((r) => log(`  FAIL: ${r.name}`, 'warn'));
    return { passed, total: results.length, failed: failed.map((r) => r.name) };
  }

  // "Timing" button — edit the schedule shape without touching code (owner is
  // non-technical). prompt()-based so it works on mobile; persists via saveSettings.
  function editTiming() {
    const presetKeys = Object.keys(CONFIG.presets);
    const pr = prompt(`Preset — how many posts per day.\nOptions: ${presetKeys.join(' , ')}\nBlank = keep (${CONFIG.active}).`);
    if (pr && CONFIG.presets[pr.trim()]) CONFIG.active = pr.trim();
    else if (pr && pr.trim()) { log(`Unknown preset "${pr.trim()}" — kept ${CONFIG.active}.`, 'warn'); }

    const st = prompt(`Daily start time, 24h HH:MM (WAT).\nBlank = keep (${CONFIG.startTime}).`);
    if (st && /^\d{1,2}:\d{2}$/.test(st.trim())) CONFIG.startTime = st.trim();
    else if (st && st.trim()) log(`"${st.trim()}" isn't HH:MM — kept ${CONFIG.startTime}.`, 'warn');

    const gm = prompt(`Space between posts, in MINUTES.\n0 = preset bursts (tight, then long gaps).\nAny number = steady drip that many minutes apart (e.g. 30, 60).\nBlank = keep (${CONFIG.gapMinutes}).`);
    if (gm !== null && gm.trim() !== '') {
      const v = Number(gm.trim());
      if (v >= 0 && Number.isFinite(v)) CONFIG.gapMinutes = Math.floor(v);
      else log(`"${gm.trim()}" isn't a number — kept gap ${CONFIG.gapMinutes} min.`, 'warn');
    }

    const da = prompt(`How many days ahead to schedule per run.\nBlank = keep (${CONFIG.daysAhead}).`);
    if (da && Number(da) > 0) CONFIG.daysAhead = Math.floor(Number(da));

    const cap = prompt(`Daily cap (safety ceiling; X free-tier ≈ 50).\nBlank = keep (${CONFIG.dailyCap}).`);
    if (cap && Number(cap) > 0) CONFIG.dailyCap = Math.floor(Number(cap));

    saveSettings();
    const p = CONFIG.presets[CONFIG.active];
    const gapTxt = CONFIG.gapMinutes > 0 ? `${CONFIG.gapMinutes} min apart` : `${CONFIG.active} bursts`;
    log(`Timing saved: ${CONFIG.active} (${p.postsPerSession * p.sessions}/day), start ${CONFIG.startTime}, ${gapTxt}, ${CONFIG.daysAhead} day(s) ahead, cap ${CONFIG.dailyCap}. Tap Build to apply.`);
  }

  // -------------------------------------------------------- CAPTION ENGINE
  // A local caption pool. captions-only scheduling picks captions with no
  // repeat until the pool is exhausted, then reshuffles. Pure text posts.
  const captions = {
    all() { return JSON.parse(GM_getValue(KEYS.captions, '{"pool":[],"used":[]}')); },
    save(c) { GM_setValue(KEYS.captions, JSON.stringify(c)); },
    add(lines) {
      const c = this.all();
      const set = new Set(c.pool);
      lines.map((s) => s.trim()).filter(Boolean).forEach((s) => set.add(s));
      c.pool = [...set];
      this.save(c);
      return c.pool.length;
    },
    // Non-repeating pick: draw from pool minus used; reshuffle when exhausted.
    next() {
      const c = this.all();
      if (!c.pool.length) return null;
      let avail = c.pool.filter((s) => !c.used.includes(s));
      if (!avail.length) { c.used = []; avail = c.pool.slice(); } // exhausted → reshuffle
      const pick = avail[Math.floor(Math.random() * avail.length)];
      c.used.push(pick);
      this.save(c);
      return pick;
    },
  };

  // Queue N caption-only items (kind:'caption', no url) then stamp times via
  // the same buildSchedule() slotting. captions-only mode == this + Run.
  function buildCaptionSchedule(n) {
    const pool = captions.all().pool;
    if (!pool.length) { log('Caption pool empty — add captions first.', 'warn'); return; }
    const count = Math.max(1, Number(n) || 0);
    const now = Date.now();
    for (let i = 0; i < count; i++) {
      const text = captions.next();
      if (!text) break;
      store.upsert({
        id: `cap_${now}_${i}`,
        kind: 'caption', text,
        source: 'caption', state: 'queued',
        day: 0, session: 0, slot: 0,
        scheduledAt: null,
        harvestedAt: new Date().toISOString(),
        errors: [],
      });
    }
    log(`Queued ${count} caption post(s). Tap Build to stamp times, then Run.`);
    buildSchedule();
  }

  // ------------------------------------------------- SHARED POOL (export/import)
  // Zero-cost backup + cross-account sharing via a local JSON file. Storage is
  // per browser profile, so this is the manual bridge between accounts. The
  // per-profile `posted` set is the automatic per-account "used" tracking, so
  // importing a pool into account B never double-posts what B already sent.
  function exportQueue() {
    const blob = {
      exportedAt: new Date().toISOString(),
      account: ACCOUNT || null,
      queue: store.getQueue(),
      posted: [...store.getPosted()],
      general: getGeneral(),       // carries the shared queue to another browser
      captions: captions.all(),
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(blob, null, 2)],
      { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `xbs-pool-${ACCOUNT || 'acct'}-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    log(`Exported @${ACCOUNT || '?'}: ${blob.queue.length} pool item(s) + ${blob.general.length} general + ${blob.posted.length} posted id(s).`);
  }

  function importQueue() {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'application/json,.json';
    inp.addEventListener('change', () => {
      const file = inp.files && inp.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const data = JSON.parse(reader.result);
          const posted = store.getPosted();       // this account's used-tracking
          const q = store.getQueue();
          const byId = new Map(q.map((x) => [x.id, x]));
          let added = 0, skipped = 0;
          dedupeQueue(data.queue || []).forEach((it) => {
            if (posted.has(it.id)) { skipped++; return; } // already posted here
            if (byId.has(it.id)) { skipped++; return; }    // already queued here
            // reset scheduling for this account; keep source/kind/text/url.
            byId.set(it.id, { ...it, state: 'queued', day: 0, session: 0, slot: 0,
              scheduledAt: null, errors: [] });
            added++;
          });
          store.setQueue([...byId.values()]);
          if (data.captions && Array.isArray(data.captions.pool)) captions.add(data.captions.pool);
          let genAdded = 0;
          if (Array.isArray(data.general)) {
            genAdded = generalAdd(data.general.map((g) => ({ ...g, genFrom: g.genFrom || data.account || 'import' })), null);
          }
          log(`Imported @${data.account || '?'}: ${added} new, ${skipped} skipped (already posted/queued here)` +
            (genAdded ? ` · ${genAdded} general link(s) merged.` : '.'));
          log(statusSummary());
        } catch (e) { log(`Import failed: ${e}`, 'warn'); }
      };
      reader.readAsText(file);
    });
    inp.click();
  }

  // ------------------------------------------------- GENERAL QUEUE (shared)
  // A browser-wide push/pull pool for moving links between ACCOUNTS and
  // BROWSERS. Tampermonkey storage is per browser profile, so:
  //   • same browser (up to 5 accounts): all accounts push/pull the same
  //     xbs_general key automatically.
  //   • different browsers (Firefox / Brave / ...): Export includes General and
  //     Import merges it back, so one file carries the queue across.
  // Nothing enters General automatically — you decide per item.
  const GENERAL_KEY = 'xbs_general';
  function getGeneral() { return JSON.parse(GM_getValue(GENERAL_KEY, '[]')); }
  function setGeneral(a) { GM_setValue(GENERAL_KEY, JSON.stringify(a)); }

  function generalAdd(items, tag) {
    const g = getGeneral();
    const have = new Set(g.map((x) => x.id));
    let added = 0;
    dedupeQueue(items || []).forEach((it) => {
      if (have.has(it.id)) return;
      g.push({ ...it, state: 'general', genTag: tag || 'all', genFrom: ACCOUNT || '?',
        genAt: new Date().toISOString(), day: 0, session: 0, slot: 0, scheduledAt: null });
      have.add(it.id); added++;
    });
    setGeneral(g);
    return added;
  }

  function generalPull(tag, n) {
    const g = getGeneral();
    const posted = store.getPosted();
    const q = store.getQueue();
    const qIds = new Set(q.map((x) => x.id));
    const wantTag = (tag || '').trim().toLowerCase();
    const cap = Number(n) > 0 ? Number(n) : 0;
    let added = 0;
    for (const it of g) {
      if (cap && added >= cap) break;
      if (wantTag && wantTag !== 'all' && (it.genTag || 'all') !== wantTag) continue;
      if (posted.has(it.id) || qIds.has(it.id)) continue;
      const { genTag, genFrom, genAt, ...rest } = it;   // strip general-only metadata
      q.push({ ...rest, source: 'general', state: 'queued', day: 0, session: 0,
        slot: 0, scheduledAt: null, errors: [] });
      qIds.add(it.id); added++;
    }
    store.setQueue(q);
    return added;
  }

  // Panel flow: choose which of THIS account's links to share, then a tag.
  function addToGeneral() {
    const scope = prompt(
      `Add to GENERAL queue (shared with your other accounts/browsers).\n\n` +
      `all    = every queued link in this account\n` +
      `last   = just the last harvest\n` +
      `ids    = paste status links/ids (comma-separated)\n\nWhich?`, 'last');
    if (!scope) return;
    const q = store.getQueue();
    let items = [];
    const s = scope.trim().toLowerCase();
    if (s === 'all') items = q.filter((x) => x.state === 'queued');
    else if (s === 'last') {
      const last = JSON.parse(GM_getValue(KEYS.lasthv, '{"ids":[]}'));
      const ids = new Set(last.ids || []);
      items = q.filter((x) => ids.has(x.id));
    } else {
      const terms = scope.split(/[,\s]+/).filter(Boolean);
      const ids = new Set(terms.map((t) => extractStatusId(t) || t));
      items = q.filter((x) => ids.has(x.id));
    }
    if (!items.length) { log('Nothing matched — nothing added to General.', 'warn'); return; }
    const tag = prompt('Tag this batch so accounts can pull only what fits.\nBlank = all.\n(e.g. all, niche, longform)', 'all') || 'all';
    const added = generalAdd(items, tag.trim() || 'all');
    log(`General: added ${added} link(s) tagged "${tag.trim() || 'all'}" (from @${ACCOUNT || 'unknown'}). Total in General: ${getGeneral().length}.`);
  }

  function pullFromGeneral() {
    const before = getGeneral().length;
    if (!before) { log('General queue is empty on this browser. Export it from the other browser and Import here.', 'warn'); return; }
    const tag = prompt(`Pull from GENERAL into @${ACCOUNT || 'this account'}.\n\nTag to pull (blank/all = everything), or type "all".`, 'all');
    if (tag === null) return;
    const n = prompt('How many? Blank = all available.', '');
    const added = generalPull(tag.trim(), n && Number(n) > 0 ? Number(n) : 0);
    log(added
      ? `General: pulled ${added} link(s) into this account. Tap Shuffle/Build.`
      : 'General: nothing new to pull (all already queued or posted here).', added ? undefined : 'warn');
  }

  // ------------------------------------------- COMMUNITY COLLECTIONS (planner)
  // X's native scheduler only handles personal posts — community posts can't be
  // scheduled, so community posting is a NOW action you run while at the phone.
  // This planner decides WHICH links go to WHICH community (capped, no repeats)
  // and saves the plan; the click-through path stays gated until a community
  // compose page is DOM-mapped (COMMUNITY_MAPPED).
  const COMMUNITY_MAPPED = false;
  const COMMUNITY_KEY = 'xbs_communities';
  const COMMUNITY_PLAN_KEY = 'xbs_community_plan';
  const COMMUNITY_DONE_KEY = 'xbs_community_done';
  function getCollections() { return JSON.parse(GM_getValue(COMMUNITY_KEY, '[]')); }
  function setCollections(a) { GM_setValue(COMMUNITY_KEY, JSON.stringify(a)); }

  // Pure allocation: for each community in the collection, take up to `per`
  // queued links that this account hasn't already posted to that community.
  function planCommunityPosts(collection, queue, perCommunity, alreadyDone) {
    const cap = Math.max(1, Math.floor(Number(perCommunity) || 3));
    const pool = queue.filter((x) => x.state === 'queued');
    const done = alreadyDone || {};
    const plan = [];
    ((collection && collection.communities) || []).forEach((c) => {
      const posted = new Set(done[c.name] || []);
      let taken = 0;
      for (const it of pool) {
        if (taken >= cap) break;
        if (posted.has(it.id)) continue;
        if ((it.communities || []).includes(c.name)) continue;
        plan.push({ community: c.name, url: c.url, id: it.id, link: it.url });
        taken++;
      }
    });
    return plan;
  }

  // Prefer the plan's own URL when present; fall back to the community compose
  // route X uses for posting inside a community.
  function composerBoxEl() {
    return document.querySelector(CONFIG.selectors.composerBox) ||
      document.querySelector('[contenteditable="true"][role="textbox"]');
  }
  function submitBtnEl() {
    return document.querySelector('[data-testid="tweetButtonInline"]') ||
      document.querySelector(CONFIG.selectors.tweetButton);
  }

  // Post ONE planned link into ONE community. Community posts cannot be
  // scheduled, so this is a now-action, one tap = one post, with its own
  // dry/live switch and a confirm before the first live post of a page load.
  async function postCommunityStep(step) {
    const text = step.link;
    const preview = !!CONFIG.communityDryRun;
    log(`${preview ? '[dryRun] ' : ''}community ${step.community}: ${step.id}`);

    // Step 1 — make sure we're inside the community.
    if (!location.href.startsWith(step.url.split('?')[0])) {
      log(`Opening ${step.community}… when it loads, tap "Post Community" again.`);
      location.assign(step.url);
      return false;
    }

    if (preview) {
      log(`[dryRun] would post ${step.id} into ${step.community}. Toggle "Comm: live" to actually post.`);
      return false;
    }
    if (!postCommunityStep._ok) {
      const ok = window.confirm(
        `COMMUNITY POST — live\n\nOne real post (${step.id}) into "${step.community}".\n\n` +
        `Community posts cannot be scheduled or undone in bulk. Proceed?`);
      if (!ok) { log('Community post cancelled.', 'warn'); return false; }
      postCommunityStep._ok = true;
    }

    const box = composerBoxEl();
    if (!box) {
      log('Community composer not found on this page. Post by hand once, then send me an Inspect so I can map it.', 'warn');
      return false;
    }
    if (!insertIntoComposer(box, text)) { log('Community insert failed.', 'warn'); return false; }
    await sleep(jitter(900, 400));
    const submit = submitBtnEl();
    if (!submit) { log('Community Post button not found.', 'warn'); return false; }
    if (submit.getAttribute('aria-disabled') === 'true') { log('Community Post button disabled — is the text actually in the box?', 'warn'); return false; }
    submit.click();
    await sleep(jitter(2500, 1200));
    if (composerBoxEl()) { log('Composer still open after submit — post not confirmed. Check by hand.', 'warn'); return false; }

    // Record it on the queue item so the planner never repeats it there.
    const q = store.getQueue();
    const it = q.find((x) => x.id === step.id);
    if (it) {
      it.communities = it.communities || [];
      if (!it.communities.includes(step.community)) it.communities.push(step.community);
      store.upsert(it);
    }
    let done = {};
    try { done = JSON.parse(GM_getValue(COMMUNITY_DONE_KEY, '{}')) || {}; } catch (e) { done = {}; }
    (done[step.community] = done[step.community] || []).push(step.id);
    GM_setValue(COMMUNITY_DONE_KEY, JSON.stringify(done));
    log(`Posted ${step.id} into ${step.community}.`);
    return true;
  }

  async function nextCommunityPost() {
    let plan = [];
    try { plan = (JSON.parse(GM_getValue(COMMUNITY_PLAN_KEY, '{}')) || {}).plan || []; } catch (e) { plan = []; }
    if (!plan.length) { log('No community plan yet — tap Communities → plan first.', 'warn'); return; }
    let done = {};
    try { done = JSON.parse(GM_getValue(COMMUNITY_DONE_KEY, '{}')) || {}; } catch (e) { done = {}; }
    const step = plan.find((p) => !(done[p.community] || []).includes(p.id));
    if (!step) { log('Community plan finished — every planned link was posted. Make a new plan for more.', 'warn'); return; }
    await postCommunityStep(step);
  }

  function editCollections() {
    const cols = getCollections();
    const names = cols.map((c) => `${c.name}(${(c.communities || []).length})`).join(', ') || '(none yet)';
    const what = prompt(
      `COMMUNITY COLLECTIONS — ${names}\n\n` +
      `new    = create a collection (e.g. "all content")\n` +
      `comm   = add a community to a collection\n` +
      `plan   = plan posts for a collection now\n` +
      `list   = show collections\n` +
      `del    = delete a collection\n\nType one:`, 'list');
    if (!what) return;
    const op = what.trim().toLowerCase();
    if (op === 'new') {
      const name = prompt('Collection name (e.g. "all content", "niche"):');
      if (!name || !name.trim()) return;
      if (cols.some((c) => c.name.toLowerCase() === name.trim().toLowerCase())) { log('That collection already exists.', 'warn'); return; }
      cols.push({ name: name.trim(), communities: [] });
      setCollections(cols);
      log(`Collection "${name.trim()}" created. Add communities with "comm".`);
    } else if (op === 'comm') {
      if (!cols.length) { log('No collections yet — create one first.', 'warn'); return; }
      const cname = prompt(`Collection?\n${cols.map((c) => c.name).join(' / ')}`, cols[0].name);
      const col = cols.find((c) => c.name.toLowerCase() === String(cname || '').trim().toLowerCase());
      if (!col) { log('Collection not found.', 'warn'); return; }
      const url = prompt('Community URL (open the community and paste the address bar, e.g. https://x.com/i/communities/123456):');
      if (!url || !/^https?:\/\/x\.com\//.test(url.trim())) { log('That is not an x.com URL — nothing added.', 'warn'); return; }
      const cname2 = prompt('Short name for this community:', url.trim().split('/').pop());
      if (!cname2) return;
      col.communities.push({ name: cname2.trim(), url: url.trim() });
      setCollections(cols);
      log(`Added "${cname2.trim()}" to "${col.name}" (${col.communities.length} communities).`);
    } else if (op === 'sess') {
      // Assign one collection per posting session (1..sessions of the preset).
      if (!cols.length) { log('No collections yet — create one first.', 'warn'); return; }
      const p = CONFIG.presets[CONFIG.active];
      const map = Object.assign({}, CONFIG.sessionCollections || {});
      for (let s = 1; s <= p.sessions; s++) {
        const cur = map[String(s)] || '(none)';
        const v = prompt(`Session ${s} — collection?\nOptions: ${cols.map((c) => c.name).join(' / ')}\nBlank = keep (${cur}).`, cur === '(none)' ? '' : cur);
        if (v === null) break;
        if (!v.trim()) continue;
        if (v.trim().toLowerCase() === 'none' || v.trim() === '-') { delete map[String(s)]; continue; }
        const col = cols.find((c) => c.name.toLowerCase() === v.trim().toLowerCase());
        if (!col) { log(`"${v.trim()}" isn't a collection — session ${s} kept as is.`, 'warn'); continue; }
        map[String(s)] = col.name;
      }
      CONFIG.sessionCollections = map;
      saveSettings();
      log('Session collections: ' + (Object.keys(map).sort().map((k) => `S${k}=${map[k]}`).join(', ') || '(none set)'));
    } else if (op === 'plan') {
      if (!cols.length) { log('No collections yet.', 'warn'); return; }
      const sessN = prompt('Which session is this for? (1, 2, …)\nBlank = choose the collection by hand.', '');
      const sessCol = sessN && (CONFIG.sessionCollections || {})[String(Number(sessN))];
      const cname = prompt(`Plan for which collection?\n${cols.map((c) => c.name).join(' / ')}`,
        sessCol || cols[0].name);
      const col = cols.find((c) => c.name.toLowerCase() === String(cname || '').trim().toLowerCase());
      if (!col) { log('Collection not found.', 'warn'); return; }
      if (sessN) log(`Planning session ${Number(sessN)}${sessCol ? ` (assigned: "${sessCol}")` : ' (no collection assigned — using "' + col.name + '")'}.`);
      const per = prompt('How many posts per community this session? (e.g. 3)', '3');
      // Remember what was already planned for each community so a second plan
      // picks different links instead of repeating the same ones.
      let done = {};
      try { done = JSON.parse(GM_getValue(COMMUNITY_DONE_KEY, '{}')) || {}; } catch (e) { done = {}; }
      const plan = planCommunityPosts(col, store.getQueue(), per, done);
      plan.forEach((p) => { (done[p.community] = done[p.community] || []).push(p.id); });
      GM_setValue(COMMUNITY_DONE_KEY, JSON.stringify(done));
      GM_setValue(COMMUNITY_PLAN_KEY, JSON.stringify({ at: new Date().toISOString(), collection: col.name, plan }));
      log(`Community plan for "${col.name}": ${plan.length} post(s) across ${col.communities.length} community(ies).`);
      if (!plan.length) log('  ↳ no fresh links left for these communities — harvest more first.', 'warn');
      plan.slice(0, 12).forEach((p) => log(`  ${p.community} ← ${p.id}`));
      log('Saved. Tap "Post Community" to work through it one post at a time (community posts can\'t be scheduled).');
    } else if (op === 'del') {
      const cname = prompt(`Delete which collection?\n${cols.map((c) => c.name).join(' / ')}`);
      const i = cols.findIndex((c) => c.name.toLowerCase() === String(cname || '').trim().toLowerCase());
      if (i < 0) { log('Not found.', 'warn'); return; }
      const gone = cols.splice(i, 1)[0];
      setCollections(cols);
      log(`Deleted collection "${gone.name}".`);
    } else {
      cols.forEach((c) => log(`${c.name}: ${(c.communities || []).map((x) => x.name).join(', ') || '(empty)'}`));
      if (!cols.length) log('No collections yet — type "new" to create one.');
    }
  }


  // SCANS ONLY. Never deletes. Lists what a given rule WOULD delete so the
  // owner can confirm before any live delete is ever built (Phase 3, gated).
  // Run this on your OWN profile page (x.com/<yourhandle>).
  const DELETE_RULES = ['all', 'firstN', 'pastWeek', 'linkDeadEmbed', 'liveMedia'];
  const EMBED_DEAD_RE = /(this post is unavailable|this post was deleted|no longer exists|account.*suspended)/i;

  function classifyForDelete(art, rule, firstN, count) {
    const hasMedia = isVideoPost(art) || !!art.querySelector('[data-testid="tweetPhoto"]');
    // A quoted/embedded status card inside this post.
    const embed = art.querySelector('[role="link"] a[href*="/status/"], [aria-labelledby] a[href*="/status/"]');
    const embedDead = EMBED_DEAD_RE.test(art.innerText || '') && !hasMedia;
    const t = art.querySelector('time');
    const ts = t ? Date.parse(t.getAttribute('datetime')) : NaN;
    const weekMs = 7 * 24 * 3600 * 1000;
    switch (rule) {
      case 'all': return 'all';
      case 'firstN': return count < firstN ? `first ${firstN}` : null;
      case 'pastWeek': return (!isNaN(ts) && Date.now() - ts <= weekMs) ? 'past 7 days' : null;
      case 'linkDeadEmbed': return (embed && embedDead) ? 'link-only, embed dead' : null;
      case 'liveMedia': return hasMedia ? 'has own media' : null;
      default: return null;
    }
  }

  async function deleteScan(rule, firstN) {
    if (!DELETE_RULES.includes(rule)) { log(`Unknown delete rule: ${rule}`, 'warn'); return; }
    const handle = (location.pathname.match(/^\/([^/]+)\/?$/) || [])[1];
    if (!handle) { log('Open your OWN profile page first, then scan.', 'warn'); return; }
    log(`[dry-run] scanning "${handle}" for rule: ${rule}${rule === 'firstN' ? ` (N=${firstN || 100})` : ''}…`);
    const seen = new Set(); const candidates = []; const N = Number(firstN) || 100;
    let lastH = 0, stable = 0, count = 0;
    while (stable < 3) {
      document.querySelectorAll(CONFIG.selectors.article).forEach((art) => {
        const link = art.querySelector(CONFIG.selectors.statusLink);
        const id = link && extractStatusId(link.getAttribute('href') || '');
        if (!id || seen.has(id)) return;
        seen.add(id);
        const reason = classifyForDelete(art, rule, N, count);
        count++;
        if (reason) candidates.push({ id, url: `https://x.com/${handle}/status/${id}`, reason });
      });
      if (rule === 'firstN' && count >= N) break;
      window.scrollBy(0, window.innerHeight * 0.9);
      await sleep(jitter(900, 500));
      if (document.body.scrollHeight === lastH) stable++; else { stable = 0; lastH = document.body.scrollHeight; }
    }
    GM_setValue(KEYS.delcand, JSON.stringify({ rule, handle, at: new Date().toISOString(), candidates }));
    log(`[dry-run] ${candidates.length} post(s) MATCH rule "${rule}". Nothing deleted.`);
    candidates.slice(0, 8).forEach((c) => log(`  would delete ${c.id} — ${c.reason}`));
    if (candidates.length > 8) log(`  …and ${candidates.length - 8} more (saved to storage).`);
  }

  // ------------------------------------------------------------ DIAGNOSTIC PROBE
  // One-tap on-device version of DESKTOP-TESTING Checks 1, 2, 5. Read-only:
  // inserts throwaway text, opens (then you close) the schedule dialog, pings
  // oEmbed. Makes NO post. Open x.com/compose/post logged in, then tap Probe;
  // it downloads xbs-probe.json to send back.
  function gmGet(url) {
    return new Promise((resolve) => {
      GM_xmlhttpRequest({ method: 'GET', url, timeout: 8000,
        onload: (r) => resolve({ status: r.status, body: (r.responseText || '').slice(0, 200) }),
        onerror: () => resolve({ status: 'error', body: '' }),
        ontimeout: () => resolve({ status: 'timeout', body: '' }) });
    });
  }

  async function probe() {
    const res = { at: new Date().toISOString(), url: location.href };
    const box = document.querySelector(CONFIG.selectors.composerBox);
    if (!box) { log('Probe: open x.com/compose/post first, then tap Probe.', 'warn'); return; }
    try {
      box.focus();
      const okExec = document.execCommand('insertText', false, 'XBS-PROBE');
      res.check1 = { okExec, contains: (box.innerText || '').includes('XBS-PROBE') };
    } catch (e) { res.check1 = { error: String(e) }; }
    try {
      const btn = document.querySelector(CONFIG.selectors.scheduleButton);
      res.check2 = { scheduleButton: !!btn };
      if (btn) {
        btn.click();
        await sleep(1400);
        res.check2.labels = [...document.querySelectorAll('label, [role="button"], select, [aria-label]')]
          .map((e) => e.getAttribute('aria-label') || e.textContent.trim()).filter(Boolean).slice(0, 60);
        const dlg = document.querySelector('[aria-labelledby][role="dialog"]');
        res.check2.dialogHTML = dlg ? dlg.outerHTML.slice(0, 4000) : 'no dialog';
      }
    } catch (e) { res.check2 = { error: String(e) }; }
    try {
      res.check5 = {
        alive: await gmGet('https://publish.x.com/oembed?url=' + encodeURIComponent('https://x.com/jack/status/20')),
        dead: await gmGet('https://publish.x.com/oembed?url=' + encodeURIComponent('https://x.com/twitter/status/1111111111111111111')),
      };
    } catch (e) { res.check5 = { error: String(e) }; }
    console.log('[XBS] XBS_PROBE=' + JSON.stringify(res));
    try {
      const u = URL.createObjectURL(new Blob([JSON.stringify(res, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a'); a.href = u; a.download = 'xbs-probe.json';
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000);
    } catch (e) { /* full result is in the console regardless */ }
    log(`Probe: insert=${res.check1 && res.check1.contains ? 'ok' : 'no'}, schedBtn=${res.check2 && res.check2.scheduleButton}, saved xbs-probe.json. Close the dialog (Esc).`);
  }

  // ------------------------------------------------------------------- UI
  function buildPanel() {
    if (document.getElementById('xbs-panel')) return;
    const wrap = document.createElement('div');
    wrap.id = 'xbs-panel';
    wrap.style.cssText = 'position:fixed;z-index:99999;right:8px;bottom:8px;width:230px;font:12px/1.4 sans-serif;background:#15202b;color:#fff;border:1px solid #38444d;border-radius:10px;padding:8px;box-shadow:0 4px 12px rgba(0,0,0,.4)';
    wrap.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center">
        <b>Queuebird</b>
        <span id="xbs-version" title="Installed version" style="opacity:.65;font-size:11px"></span>
        <span id="xbs-min" style="cursor:pointer;padding:0 6px">_</span>
      </div>
      <div id="xbs-body">
        <div style="display:flex;flex-wrap:wrap;gap:4px;margin:6px 0">
          <button data-a="harvest" style="flex:2">Harvest</button>
          <input id="xbs-hvn" type="number" min="0" inputmode="numeric" placeholder="all"
            title="How many NEW posts to grab. Blank = just the newly-added ones at the top. A number (e.g. 100) fast-forwards past what you already harvested and grabs that many older ones."
            style="width:46px;background:#0b1015;color:#fff;border:1px solid #38444d;border-radius:6px;padding:2px 4px;text-align:center"/>
          <button data-a="build"   style="flex:1">Build</button>
          <button data-a="run"     style="flex:1">Run</button>
        </div>
        <div style="display:flex;gap:4px;margin-bottom:6px">
          <button data-a="fixlinks" style="flex:1;background:#268">Fix Links (wrapper→original)</button>
        </div>
        <div style="display:flex;gap:4px;margin-bottom:6px;align-items:center">
          <button data-a="shuffle" style="flex:2;background:#725"
            title="Free Shuffle: fully random reorder of the whole pool (no value used).">Free Shuffle</button>
          <button data-a="spread" style="flex:2;background:#537"
            title="Spread Shuffle: uses the number box. Splits links into groups of N in the order you liked them, then deals one from a different group at a time so similar/adjacent likes land far apart.">Spread Shuffle</button>
          <input id="xbs-shufn" type="number" min="2" inputmode="numeric" placeholder="10"
            title="Spread Shuffle group size (default 10). Bigger = bigger groups; smaller spreads similar links wider apart."
            style="width:46px;background:#0b1015;color:#fff;border:1px solid #38444d;border-radius:6px;padding:2px 4px;text-align:center"/>
        </div>
        <div style="display:flex;gap:4px;margin-bottom:6px;align-items:center">
          <button data-a="like" style="flex:2;background:#b25">Like search</button>
          <input id="xbs-liken" type="number" min="1" inputmode="numeric" placeholder="50"
            title="How many posts in view to like (default 50). Run this on a SEARCH page you've filtered."
            style="width:46px;background:#0b1015;color:#fff;border:1px solid #38444d;border-radius:6px;padding:2px 4px;text-align:center"/>
          <button data-a="search" style="flex:1;background:#158">Search</button>
        </div>
        <div style="display:flex;gap:4px;margin-bottom:6px">
          <button data-a="likemode" style="flex:1;background:#555" id="xbs-likemode"
            title="Separate from posting. DRY = preview only. LIVE = actually likes (asks once per page load).">Likes: dry</button>
        </div>
        <div style="display:flex;gap:4px;margin-bottom:6px">
          <button data-a="status" style="flex:1">Status</button>
          <button data-a="timing" style="flex:1">Timing</button>
          <button data-a="clear"  style="flex:1">Clear-Q</button>
          <button data-a="stop"   style="flex:1;background:#a01">Stop</button>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px">
          <button data-a="captions" style="flex:1">Captions</button>
          <button data-a="export"   style="flex:1">Export</button>
          <button data-a="import"   style="flex:1">Import</button>
          <button data-a="delscan"  style="flex:1">Del-Scan</button>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px">
          <button data-a="undo"    style="flex:1">Undo Hv</button>
          <button data-a="remove"  style="flex:1">Remove</button>
          <button data-a="inspect" style="flex:1">Inspect</button>
          <button data-a="photos"  style="flex:1" id="xbs-photos">Photos: off</button>
        </div>
        <div style="display:flex;gap:4px;margin-bottom:6px">
          <button data-a="mixpics" style="flex:1" id="xbs-mixpics">Mix Pics: off</button>
          <button data-a="reset"   style="flex:1;background:#a01">Reset (re-harvest)</button>
        </div>
        <div style="display:flex;gap:4px;margin-bottom:6px">
          <button data-a="gento" style="flex:1;background:#275"
            title="Copy links from THIS account's pool into the browser-wide General queue (tagged), so other accounts can pull them.">To General</button>
          <button data-a="genfrom" style="flex:1;background:#275"
            title="Pull links from the General queue into THIS account's pool.">From General</button>
          <button data-a="communities" style="flex:1;background:#654"
            title="Collections of communities + a per-session posting plan.">Communities</button>
        </div>
        <div style="display:flex;gap:4px;margin-bottom:6px">
          <button data-a="commnext" style="flex:2;background:#963"
            title="Post the next planned link into its community (NOW — community posts cannot be scheduled). One tap = one post.">Post Community</button>
          <button data-a="commmode" style="flex:1;background:#555" id="xbs-commmode"
            title="DRY = show the next planned step only. LIVE = actually post (asks once per page load).">Comm: dry</button>
        </div>
        <div style="display:flex;gap:4px;margin-bottom:6px">
          <button data-a="selftest" style="flex:1;background:#26a">Self-Test (logic)</button>
          <button data-a="probe" style="flex:1;background:#1a6">Probe (run tests)</button>
        </div>
        <pre id="xbs-log" style="height:120px;overflow:auto;background:#0b1015;margin:0;padding:4px;border-radius:6px;white-space:pre-wrap"></pre>
      </div>`;
    document.body.appendChild(wrap);

    // GM_info is the manager's own metadata, so the readout is the version the
    // manager actually installed, not a second hardcoded copy. Outside a manager
    // it stays empty rather than guessing.
    try {
      const installed = typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version;
      const versionNode = wrap.querySelector('#xbs-version');
      if (installed && versionNode) versionNode.textContent = `v${installed}`;
    } catch (_) {}

    const acts = {
      harvest: () => { const el = document.getElementById('xbs-hvn');
        harvest(el && el.value ? Number(el.value) : 0); },
      build: buildSchedule, run: runSchedule, stop: panic,
      fixlinks: resolveQueueLinks,
      shuffle: shuffleQueue,
      spread: () => { const el = document.getElementById('xbs-shufn');
        spreadShuffleQueue(el && el.value ? Number(el.value) : 10); },
      like: () => { const el = document.getElementById('xbs-liken');
        likeVisible(el && el.value ? Number(el.value) : 0); },
      likemode: () => {
        CONFIG.likeDryRun = !CONFIG.likeDryRun;
        saveSettings();
        const b = document.getElementById('xbs-likemode');
        if (b) {
          b.textContent = `Likes: ${CONFIG.likeDryRun ? 'dry' : 'live'}`;
          b.style.background = CONFIG.likeDryRun ? '#555' : '#b25';
        }
        log(CONFIG.likeDryRun
          ? 'Likes: DRY — Like search only previews; nothing is liked. (Posting is unaffected.)'
          : 'Likes: LIVE — Like search will really like posts, asking once per page load. Posting stays in its own dry mode.');
      },
      status: () => log(statusSummary()),
      timing: editTiming,
      clear: clearQueued,
      reset: resetHarvest,
      search: openSearch,
      selftest: selfTest,
      export: exportQueue,
      import: importQueue,
      captions: () => {
        const raw = prompt('Paste captions (one per line) to ADD to the pool, or leave blank to just schedule from the existing pool:');
        if (raw && raw.trim()) log(`Caption pool now ${captions.add(raw.split('\n'))} entr(y/ies).`);
        const n = prompt('How many caption-only posts to queue now? (blank = skip)');
        if (n && Number(n) > 0) buildCaptionSchedule(n);
      },
      delscan: () => {
        const rule = prompt(`Delete-SCAN (dry-run, deletes nothing). Rule?\n${DELETE_RULES.join(' / ')}`, 'liveMedia');
        if (!rule) return;
        const firstN = rule.trim() === 'firstN' ? prompt('How many (N)?', '100') : null;
        deleteScan(rule.trim(), firstN);
      },
      undo: undoLastHarvest,
      remove: () => {
        const t = prompt('Remove which link from the queue? Paste the status URL or id:');
        if (t) removeItem(t);
      },
      inspect: inspectView,
      photos: () => {
        CONFIG.harvestPhotos = !CONFIG.harvestPhotos;
        saveSettings();
        const b = document.getElementById('xbs-photos');
        if (b) b.textContent = `Photos: ${CONFIG.harvestPhotos ? 'on' : 'off'}`;
        log(`Photo harvesting ${CONFIG.harvestPhotos ? 'ON — Harvest will now collect picture posts too (kept as a parked pool).' : 'OFF — Harvest collects videos only.'}`);
      },
      mixpics: () => {
        CONFIG.mixPictures = !CONFIG.mixPictures;
        saveSettings();
        const b = document.getElementById('xbs-mixpics');
        if (b) b.textContent = `Mix Pics: ${CONFIG.mixPictures ? 'on' : 'off'}`;
        log(CONFIG.mixPictures
          ? 'Mix Pics ON — parked pictures will be scheduled alongside videos. Tap Shuffle/Build to fold them in.'
          : 'Mix Pics OFF — pictures stay parked (saved) and are NOT scheduled until you turn this on.');
      },
      gento: addToGeneral,
      genfrom: pullFromGeneral,
      communities: editCollections,
      commnext: nextCommunityPost,
      commmode: () => {
        CONFIG.communityDryRun = !CONFIG.communityDryRun;
        saveSettings();
        const b = document.getElementById('xbs-commmode');
        if (b) {
          b.textContent = `Comm: ${CONFIG.communityDryRun ? 'dry' : 'live'}`;
          b.style.background = CONFIG.communityDryRun ? '#555' : '#963';
        }
        log(CONFIG.communityDryRun
          ? 'Community posting: DRY — shows the next planned step only.'
          : 'Community posting: LIVE — one tap posts one planned link into one community (asks once per page load). Community posts cannot be scheduled.');
      },
      probe,
    };
    wrap.querySelectorAll('button[data-a]').forEach((b) =>
      b.addEventListener('click', () => acts[b.dataset.a]()));
    wrap.querySelector('#xbs-min').addEventListener('click', () => {
      const body = wrap.querySelector('#xbs-body');
      body.style.display = body.style.display === 'none' ? 'block' : 'none';
    });
    // Reflect persisted toggle states on the buttons.
    const pb = document.getElementById('xbs-photos');
    if (pb) pb.textContent = `Photos: ${CONFIG.harvestPhotos ? 'on' : 'off'}`;
    const mb = document.getElementById('xbs-mixpics');
    if (mb) mb.textContent = `Mix Pics: ${CONFIG.mixPictures ? 'on' : 'off'}`;
    const lb = document.getElementById('xbs-likemode');
    if (lb) {
      lb.textContent = `Likes: ${CONFIG.likeDryRun ? 'dry' : 'live'}`;
      lb.style.background = CONFIG.likeDryRun ? '#555' : '#b25';
    }
    const cb = document.getElementById('xbs-commmode');
    if (cb) {
      cb.textContent = `Comm: ${CONFIG.communityDryRun ? 'dry' : 'live'}`;
      cb.style.background = CONFIG.communityDryRun ? '#555' : '#963';
    }
    log(`ready — ${statusSummary()}`);
  }

  // ----------------------------------------------------------------- INIT
  function init() {
    if (!document.body) { setTimeout(init, 500); return; }
    // Route storage to the signed-in account before anything reads the pool.
    const h = detectAccount();
    if (h) setAccount(h, false);
    else migrateStorage();
    buildPanel();
  }

  // Browser-only bootstrap. Requiring this file under Node exports the pure
  // internals and never touches a document.
  if (typeof document !== 'undefined' && typeof MutationObserver === 'function') {
    init();
    // Re-attach panel across X's client-side navigations, and re-detect the
    // account if the user switches accounts without a full page reload.
    let lastSeenAccount = ACCOUNT;
    let lastAcctCheck = 0;
    new MutationObserver(() => {
      if (!document.getElementById('xbs-panel')) buildPanel();
      // X mutates the DOM constantly; checking the account on every mutation is a
      // lot of work on a phone. Once per 2 s is plenty for an account switch.
      const now = Date.now();
      if (now - lastAcctCheck < 2000) return;
      lastAcctCheck = now;
      const h = detectAccount();
      if (h && h !== lastSeenAccount) { lastSeenAccount = h; setAccount(h, true); }
    }).observe(document.documentElement, { childList: true, subtree: true });
  }

  // Test hook — a NO-OP under Tampermonkey (module is undefined there). Lets the
  // local node harness (test/selftest.node.js) import the pure logic and run
  // selfTest() off-device, so bugs are caught before the script ever hits X.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      CONFIG, store, selfTest, buildSchedule, shuffleQueue, spreadShuffleQueue,
      spreadSameAuthor, authorOf, isSchedulable, isPhotoItem, buildSearchUrl,
      synToken, originalFromSyndication, isTombstone, insertIntoComposer,
      buildUrl, extractStatusId,
      statusSummary,
      // v0.11.0: account scoping + general queue + community planner
      scopedKey, setAccount, getAccount: () => ACCOUNT,
      v2Key, pool, migrateStorage, dedupeQueue, spreadOrder,
      getGeneral, setGeneral, generalAdd, generalPull,
      planCommunityPosts, getCollections, setCollections, SETTABLE,
    };
  }
})();
