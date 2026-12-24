'use strict';

/*
 * Content script for x.com / twitter.com.
 *
 * It adds one launcher button, answers one read-only harvest request, owns
 * the explicit live publish path, and owns the like/save run. Live publish is
 * off unless the message carries `dryRun: false` and the per-run confirmation
 * string, and the page's detected handle matches the requested profile. The
 * like/save run is gated the same way: an explicit confirm flag, the acting
 * handle, an identity match, and a stop signal. It never follows.
 *
 * It also answers one read-only DM inbox scan (`DM_SCAN`) for the open
 * conversation. Sending DMs is deliberately NOT wired: the DM composer has
 * never been live-probed, so `DM_REPLY` fails closed with
 * `dm-send-not-verified` until the live DM check verifies the composer.
 *
 * The publish flow uses the DOM contract verified on 2026-12-01:
 *   textarea[aria-label="What's happening?"] -> schedule button -> picker
 *   dialog with a day grid and input[type=time] -> chip "Will send on ..." ->
 *   submit. The decision layer is core/composer.js; the picker formatting is
 *   publish-adapter.js.
 */
(function () {
  var messages = globalThis.QueuebirdMessages;
  var launcher = globalThis.QueuebirdLauncher;
  var core = globalThis.QueuebirdCore;
  var publishAdapter = globalThis.QueuebirdPublishAdapter;
  if (!messages || !launcher) return;

  var mounted = null;
  var liveInFlight = false;
  var publishGuard =
    core && core.composer && typeof core.composer.createPublishGuard === 'function'
      ? core.composer.createPublishGuard()
      : null;

  function observationId(observation) {
    if (!core || !core.url || !observation) return null;
    var href = observation.href;
    // Live X renders relative hrefs ("/user/status/123"); the literal URL
    // parser only accepts absolute https URLs, so resolve against the page.
    if (typeof href === 'string' && href.charAt(0) === '/') {
      try {
        href = location.origin + href;
      } catch (_) {
        return null;
      }
    }
    var parsed = core.url.parseStatusUrl(href);
    return parsed && parsed.ok === true ? parsed.id : null;
  }

  function documentHeight() {
    var root = document.documentElement;
    var body = document.body;
    return Math.max(
      root ? root.scrollHeight : 0,
      body ? body.scrollHeight : 0
    );
  }

  function harvestResult(observations, stats, selectorVersion) {
    return {
      ok: true,
      reason: 'ok',
      observations: observations,
      stats: stats,
      selectorVersion: selectorVersion,
    };
  }

  /**
   * Read the open page. `limit` is how many NEW posts to collect (1-200);
   * `knownIds` are Library ids to skip; `scroll` (default true) scrolls the page
   * and waits for more posts until the target is reached or the page stops
   * growing.
   *
   * The Library is the resume checkpoint: everything already stored is passed
   * in `knownIds`, so a second run keeps scrolling instead of collecting the top
   * of the page again.
   */
  function harvest(options) {
    var input = options && typeof options === 'object' ? options : {};
    if (!core || !core.harvest || !core.selectors || !core['harvest-window']) {
      return Promise.resolve({
        ok: false,
        reason: 'core-unavailable',
        observations: [],
        stats: null,
      });
    }
    var set = core.selectors.createSelectorSet();
    if (!set.ok) {
      return Promise.resolve({
        ok: false,
        reason: 'selectors-unavailable',
        observations: [],
        stats: null,
      });
    }

    var limit = input.limit === undefined || input.limit === null ? 50 : input.limit;
    var scroll = input.scroll !== false;
    // Photo posts are opt-in: off (default) they are counted and skipped, on
    // they are collected and parked in the photo pool by the dashboard.
    var photos = input.photos === true;
    var known = Array.isArray(input.knownIds) ? input.knownIds.slice() : [];

    // Only the surfaces the owner chose may be harvested. X embeds recommended
    // posts into pages nobody chose (Settings, Explore, single posts), so an
    // unguarded collector would silently collect those. `anyPage` is the
    // dashboard's explicit escape hatch.
    var surface = core.surface && typeof core.surface.shouldHarvest === 'function'
      ? core.surface.shouldHarvest({
          pathname: location.pathname,
          anyPage: input.anyPage === true,
        })
      : { ok: true, surface: null, reason: 'guard-unavailable' };
    if (!surface.ok) {
      return Promise.resolve({
        ok: false,
        reason: 'surface-unsupported',
        detail: surface.reason,
        observations: [],
        stats: null,
      });
    }
    var picked = [];
    var pickedIds = [];
    var unresolved = 0;
    var photosSkipped = 0;
    var photosSkippedKeys = {};
    var duplicates = 0;
    var scrolls = 0;
    var stable = 0;
    var lastArticles = 0;
    var stoppedAtTarget = false;

    function pass() {
      var result = core.harvest.collect(document, {
        selectors: set.set.groups.harvest,
        limit: 200,
        wrappers: true,
      });
      lastArticles = result.stats ? result.stats.articles : 0;
      // Resolve relative hrefs to absolute URLs on the X page so the URL parser accepts them
      var absoluteObservations = [];
      for (var index = 0; index < result.observations.length; index += 1) {
        var observation = result.observations[index];
        var href = observation.href;
        if (typeof href === 'string' && href.charAt(0) === '/') {
          try { href = location.origin + href; } catch (_) { href = null; }
        }
        var embedHrefs = [];
        if (typeof observation.embedHrefs !== 'undefined' && observation.embedHrefs !== null && observation.embedHrefs.length) {
          for (var e = 0; e < observation.embedHrefs.length; e += 1) {
            var embedHref = observation.embedHrefs[e];
            if (typeof embedHref === 'string' && embedHref.charAt(0) === '/') {
              try { embedHref = location.origin + embedHref; } catch (_) { embedHref = null; }
            }
            if (typeof embedHref === 'string' && embedHref.length > 0) embedHrefs.push(embedHref);
          }
        }
        absoluteObservations.push({
          href: href,
          text: observation.text,
          hasVideo: observation.hasVideo,
          hasPhoto: observation.hasPhoto,
          photoSrc: typeof observation.photoSrc === 'string' ? observation.photoSrc : null,
          embedHrefs: embedHrefs,
          socialContext: typeof observation.socialContext === 'string' ? observation.socialContext : null,
        });
      }

      var items = [];
      var unresolvedThisPass = 0;
      for (var index = 0; index < absoluteObservations.length; index += 1) {
        var observation = absoluteObservations[index];
        if (!photos && observation.hasPhoto === true && observation.hasVideo !== true) {
          // Count each skipped photo post once across scroll passes: the same
          // card stays in the DOM after scrolling and would otherwise inflate
          // the report on every pass.
          var skipKey = null;
          if (observation.href) {
            var skippedParsed = core.url.parseStatusUrl(observation.href);
            skipKey = skippedParsed && skippedParsed.ok === true ? skippedParsed.id : observation.href;
          }
          if (skipKey === null) {
            photosSkipped += 1;
          } else if (!photosSkippedKeys[skipKey]) {
            photosSkippedKeys[skipKey] = true;
            photosSkipped += 1;
          }
          continue;
        }
        var href = observation.href;
        var statusId = null;
        if (href) {
          var parsed = core.url.parseStatusUrl(href);
          if (parsed && parsed.ok === true) statusId = parsed.id;
        }
        if (statusId === null) {
          unresolvedThisPass += 1;
          continue;
        }
        items.push({ statusId: statusId, observation: observation });
      }
      unresolved += unresolvedThisPass;
      var pickedWindow = core['harvest-window'].pickNew({
        items: items,
        known: known,
        seen: pickedIds,
        target: Math.max(1, limit - picked.length),
      });
      if (!pickedWindow.ok) return { added: 0, reason: pickedWindow.reason };
      duplicates += pickedWindow.duplicates;
      for (var added = 0; added < pickedWindow.items.length; added += 1) {
        picked.push(pickedWindow.items[added].observation);
        pickedIds.push(pickedWindow.items[added].statusId);
      }
      return { added: pickedWindow.items.length, reason: 'ok' };
    }

    function finish() {
      var saturated = stoppedAtTarget && scroll;
      return harvestResult(
        picked,
        {
          articles: lastArticles,
          collected: picked.length,
          duplicates: duplicates,
          unresolved: unresolved,
          photosSkipped: photosSkipped,
          errors: 0,
          truncated: saturated,
          scrolls: scrolls,
        },
        set.set.version
      );
    }

    function loop() {
      var result = pass();
      if (result.reason !== 'ok') {
        return Promise.resolve({ ok: false, reason: result.reason, observations: [], stats: null });
      }
      if (picked.length >= limit) {
        stoppedAtTarget = true;
        return Promise.resolve(finish());
      }
      if (!scroll) return Promise.resolve(finish());

      var beforeHeight = documentHeight();
      var beforeCount = picked.length;
      try {
        window.scrollTo(0, beforeHeight);
      } catch (_) {
        return Promise.resolve(finish());
      }
      scrolls += 1;

      return sleep(1200).then(function () {
        var afterHeight = documentHeight();
        if (picked.length === beforeCount && afterHeight <= beforeHeight) {
          stable += 1;
        } else {
          stable = 0;
        }
        if (stable >= 2 || scrolls >= 40) return finish();
        return loop();
      });
    }

    return loop().then(
      function (value) {
        return value;
      },
      function () {
        return { ok: false, reason: 'harvest-failed', observations: [], stats: null };
      }
    );
  }

  /*
   * Like / save run.
   *
   * This is a real write tool, gated like publish: an explicit confirm flag,
   * the acting handle, and the page's detected handle must match. It works
   * from the CURRENT scroll position on any page that renders posts (the
   * owner chose Home included), takes the next N posts with no built-in
   * ceiling, and stops on demand.
   *
   * Safety rails (default on, owner's choice per run): a per-run cap of 50
   * and a ~1.8-3s pace between actions. The pace is never disabled - it is
   * pacing, not a cap. Posts already liked/saved are skipped and do not
   * consume the count. Three consecutive unverified actions stop the run:
   * that means X's button contract changed, and continuing would only make
   * noise.
   */

  var likeInFlight = false;
  var likeStopRequested = false;

  var LIKE_PACE_MS = 1800;
  var LIKE_PACE_SPREAD = 1200;
  var LIKE_RAILS_PER_RUN = 50;

  // Queried from inside an article. Live X (2026-12) no longer puts
  // data-testid attributes on the action bar; the like button is only
  // aria-label ("1450 Likes. Like"), the liked state reads ". Liked", and the
  // bookmarked state reads "Remove bookmark". The " i" flag makes the
  // attribute matching case-insensitive.
  var LIKE_SELECTORS = {
    like:
      'button[aria-label$=". Like" i], button[aria-label$=". Liked" i], ' +
      'button[aria-label$=". Unlike" i]',
    bookmark: 'button[aria-label$="bookmark" i]',
  };

  function actioned(button, kind) {
    if (button.getAttribute('aria-pressed') === 'true') return true;
    var label = (button.getAttribute('aria-label') || '').toLowerCase();
    if (kind === 'like') {
      return label.endsWith('. liked') || label.endsWith('. unlike');
    }
    return label.indexOf('remove') !== -1;
  }

  function articleStatusId(article) {
    if (!article || typeof article.querySelector !== 'function') return null;
    var link = null;
    try {
      link = article.querySelector('a[href*="/status/"]');
    } catch (_) {
      return null;
    }
    var href = link ? link.getAttribute('href') : null;
    if (typeof href !== 'string' || href.length === 0) return null;
    if (href.charAt(0) === '/') href = location.origin + href;
    if (!core || !core.url) return null;
    var parsed = core.url.parseStatusUrl(href);
    return parsed && parsed.ok === true ? parsed.id : null;
  }

  function verifiedActioned(statusId, kind) {
    if (statusId === null) return null;
    var articles = document.querySelectorAll('article');
    for (var i = 0; i < articles.length; i += 1) {
      if (articleStatusId(articles[i]) !== statusId) continue;
      var buttons = articles[i].querySelectorAll(LIKE_SELECTORS[kind]);
      for (var j = 0; j < buttons.length; j += 1) {
        if (actioned(buttons[j], kind)) return true;
      }
      return false;
    }
    // The article left the DOM (virtualised list): treat the click as applied
    // but unverifiable, and let the failure counter decide.
    return null;
  }

  function findButton(article, kind) {
    try {
      return article.querySelector(LIKE_SELECTORS[kind]);
    } catch (_) {
      return null;
    }
  }

  /** Re-finds the action button for a post: X re-renders the bar constantly,
   * so a captured element can be detached within milliseconds. */
  function freshButton(statusId, kind) {
    var articles = document.querySelectorAll('article');
    for (var i = 0; i < articles.length; i += 1) {
      if (articleStatusId(articles[i]) !== statusId) continue;
      var button = findButton(articles[i], kind);
      if (button) return button;
    }
    return null;
  }

  function performAction(button, statusId, kind) {
    return new Promise(function (resolve) {
      var current = freshButton(statusId, kind) || button;
      try {
        current.click();
      } catch (_) {
        resolve(false);
        return;
      }
      sleep(700)
        .then(function () {
          var state = verifiedActioned(statusId, kind);
          if (state === true) {
            resolve(true);
            return;
          }
          var types = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'];
          var index = 0;
          function fire() {
            if (index >= types.length) {
              sleep(700).then(function () {
                resolve(verifiedActioned(statusId, kind) === true);
              });
              return;
            }
            try {
              current = freshButton(statusId, kind) || current;
              current.dispatchEvent(
                new MouseEvent(types[index], {
                  bubbles: true,
                  cancelable: true,
                  view: window,
                  button: 0,
                })
              );
            } catch (_) {
              // The readback decides.
            }
            index += 1;
            sleep(40).then(fire);
          }
          fire();
        });
    });
  }

  /*
   * Harvest-time cleanup: unlike / unbookmark the posts a harvest just
   * collected.
   *
   * It is deliberately its own message, sent by the dashboard only AFTER the
   * posts are safely stored in the Library. If the save fails, the owner keeps
   * every like and bookmark; nothing is ever removed before the copy exists.
   *
   * Same rails as the like/save run: a human pace between actions, no
   * duplicates, and three consecutive unverified results stop the run.
   */
  var CLEANUP_PACE_MS = 1500;
  var CLEANUP_PACE_SPREAD = 900;
  var CLEANUP_MAX_IDS = 200;
  var CLEANUP_FAILURE_LIMIT = 3;
  var cleanupInFlight = false;

  function emptyCleanupSummary(reason) {
    return {
      ok: false,
      reason: reason,
      planned: 0,
      done: 0,
      already: 0,
      missing: 0,
      failed: 0,
      stopped: false,
      results: [],
    };
  }

  /**
   * Read-only Cleanup workspace scan (rebuild Stage B).
   *
   * Allowed only on the owner's own Likes and Bookmarks tabs; every other page
   * is refused before anything is read. Uses the verified harvest reader with
   * timestamps so the rule engine can decide post age. It never clicks and
   * never stores anything.
   */
  function cleanupScan(options) {
    var input = options && typeof options === 'object' ? options : {};
    if (!core || !core.harvest || !core.selectors || !core.url) {
      return Promise.resolve({
        ok: false,
        reason: 'core-unavailable',
        surface: null,
        items: [],
        stats: null,
      });
    }
    if (!core.surface || typeof core.surface.classify !== 'function') {
      return Promise.resolve({
        ok: false,
        reason: 'surface-unsupported',
        detail: 'guard-unavailable',
        surface: null,
        items: [],
        stats: null,
      });
    }
    var found = core.surface.classify(location.pathname);
    if (!found.ok || (found.surface !== 'likes' && found.surface !== 'bookmarks')) {
      return Promise.resolve({
        ok: false,
        reason: 'surface-unsupported',
        detail: found.ok ? found.surface : found.reason,
        surface: found.ok ? found.surface : null,
        items: [],
        stats: null,
      });
    }
    var set = core.selectors.createSelectorSet();
    if (!set.ok) {
      return Promise.resolve({
        ok: false,
        reason: 'selectors-unavailable',
        surface: found.surface,
        items: [],
        stats: null,
      });
    }

    var limit = input.limit === undefined || input.limit === null ? 50 : input.limit;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) limit = 50;
    var scroll = input.scroll !== false;

    var items = [];
    var seen = {};
    var unresolved = 0;
    var duplicates = 0;
    var scrolls = 0;
    var stable = 0;
    var lastArticles = 0;
    var stoppedAtTarget = false;

    function pass() {
      var result = core.harvest.collect(document, {
        selectors: set.set.groups.harvest,
        limit: 200,
        wrappers: true,
        timestamps: true,
      });
      if (!result || result.ok !== true) return false;
      lastArticles = result.stats ? result.stats.articles : 0;
      var passSeen = {};
      for (var index = 0; index < result.observations.length; index += 1) {
        if (items.length >= limit) break;
        var observation = result.observations[index];
        var href = observation && observation.href;
        if (typeof href === 'string' && href.charAt(0) === '/') {
          try {
            href = location.origin + href;
          } catch (_) {
            href = null;
          }
        }
        var statusId = null;
        if (typeof href === 'string' && href.length > 0) {
          var parsed = core.url.parseStatusUrl(href);
          if (parsed && parsed.ok === true) statusId = parsed.id;
        }
        if (statusId === null) {
          unresolved += 1;
          continue;
        }
        if (passSeen[statusId]) {
          duplicates += 1;
          continue;
        }
        passSeen[statusId] = true;
        // The same card stays in the DOM after scrolling; count it once.
        if (seen[statusId]) continue;
        seen[statusId] = true;
        items.push({
          id: statusId,
          text: typeof observation.text === 'string' ? observation.text : '',
          hasVideo: observation.hasVideo === true,
          hasPhoto: observation.hasPhoto === true,
          at:
            Number.isSafeInteger(observation.at) && observation.at >= 0
              ? observation.at
              : null,
        });
      }
      return true;
    }

    function finish() {
      return {
        ok: true,
        reason: 'ok',
        surface: found.surface,
        items: items,
        stats: {
          articles: lastArticles,
          collected: items.length,
          duplicates: duplicates,
          unresolved: unresolved,
          truncated: stoppedAtTarget && scroll,
          scrolls: scrolls,
        },
      };
    }

    function loop() {
      if (!pass()) {
        return Promise.resolve({
          ok: false,
          reason: 'harvest-failed',
          surface: found.surface,
          items: [],
          stats: null,
        });
      }
      if (items.length >= limit) {
        stoppedAtTarget = true;
        return Promise.resolve(finish());
      }
      if (!scroll) return Promise.resolve(finish());

      var beforeHeight = documentHeight();
      var beforeCount = items.length;
      try {
        window.scrollTo(0, beforeHeight);
      } catch (_) {
        return Promise.resolve(finish());
      }
      scrolls += 1;

      return sleep(1200).then(function () {
        var afterHeight = documentHeight();
        if (items.length === beforeCount && afterHeight <= beforeHeight) {
          stable += 1;
        } else {
          stable = 0;
        }
        if (stable >= 2 || scrolls >= 40) return finish();
        return loop();
      });
    }

    return loop().then(
      function (value) {
        return value;
      },
      function () {
        return {
          ok: false,
          reason: 'cleanup-scan-failed',
          surface: found.surface,
          items: [],
          stats: null,
        };
      }
    );
  }

  function locateButton(statusId, kind, tries) {
    var attempt = 0;
    function step() {
      var button = freshButton(statusId, kind);
      if (button) return Promise.resolve(button);
      if (attempt >= tries) return Promise.resolve(null);
      attempt += 1;
      try {
        window.scrollBy(0, Math.floor(window.innerHeight * 0.9));
      } catch (_) {
        return Promise.resolve(null);
      }
      return sleep(700).then(step);
    }
    return step();
  }

  /** One removal: click the action button until the state flips, or give up. */
  function performRemoval(startButton, statusId, kind) {
    return new Promise(function (resolve) {
      var current = startButton;
      if (!current || !actioned(current, kind)) {
        resolve('already');
        return;
      }
      try {
        current.click();
      } catch (_) {
        resolve('failed');
        return;
      }
      sleep(700).then(function () {
        if (verifiedActioned(statusId, kind) === false) {
          resolve('done');
          return;
        }
        var types = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'];
        var index = 0;
        function fire() {
          if (index >= types.length) {
            sleep(700).then(function () {
              var state = verifiedActioned(statusId, kind);
              if (state === false) resolve('done');
              else if (state === null) resolve('gone');
              else resolve('failed');
            });
            return;
          }
          try {
            current = freshButton(statusId, kind) || current;
            current.dispatchEvent(
              new MouseEvent(types[index], {
                bubbles: true,
                cancelable: true,
                view: window,
                button: 0,
              })
            );
          } catch (_) {
            // The readback decides.
          }
          index += 1;
          sleep(40).then(fire);
        }
        fire();
      });
    });
  }

  function cleanupRun(request) {
    if (cleanupInFlight) {
      return Promise.resolve(emptyCleanupSummary('already-running'));
    }
    if (!core || !core['harvest-action'] || !core.surface) {
      return Promise.resolve(emptyCleanupSummary('core-unavailable'));
    }
    var input = request && typeof request === 'object' ? request : {};
    var statusIds = Array.isArray(input.statusIds) ? input.statusIds.slice(0, CLEANUP_MAX_IDS) : [];
    var unlike = input.unlike === true;
    var unbookmark = input.unbookmark === true;
    var dryRun = input.dryRun === true;
    var paceMs =
      Number.isSafeInteger(input.paceMs) && input.paceMs >= 300 && input.paceMs <= 10000
        ? input.paceMs
        : CLEANUP_PACE_MS;

    var surface = core.surface.classify(location.pathname);
    var plan = core['harvest-action'].planActions({
      surface: surface.ok === true ? surface.surface : null,
      unlike: unlike,
      unbookmark: unbookmark,
      // The dry-run count comes from a real plan; nothing is executed below
      // when the owner asked for a dry run.
      dryRun: false,
      statusIds: statusIds,
    });
    if (!plan.ok) {
      return Promise.resolve(emptyCleanupSummary(plan.reason));
    }

    var summary = {
      ok: true,
      reason: plan.reason,
      planned: plan.actions.length,
      done: 0,
      already: 0,
      missing: 0,
      failed: 0,
      stopped: false,
      surface: surface.ok === true ? surface.surface : null,
      // One entry per attempted id in plan order: { statusId, outcome } with
      // outcome 'done' | 'already' | 'missing' | 'failed'. Ids never reached
      // because of a stop keep no entry and stay pending in the ledger.
      results: [],
    };
    if (plan.actions.length === 0) return Promise.resolve(summary);
    if (dryRun) {
      summary.reason = 'dry-run';
      return Promise.resolve(summary);
    }

    cleanupInFlight = true;
    likeStopRequested = false;
    // The harvest left the page scrolled to the end of the collected range.
    // Walk it again from the top so the posts are on screen in the same order
    // they were collected.
    try {
      window.scrollTo(0, 0);
    } catch (_) {
      // Positions are best effort; the locator scrolls if it must.
    }

    var failures = 0;
    var chain = Promise.resolve();
    plan.actions.forEach(function (action) {
      chain = chain.then(function () {
        if (summary.stopped) return;
        if (likeStopRequested) {
          summary.stopped = true;
          summary.reason = 'user-stop';
          return;
        }
        if (failures >= CLEANUP_FAILURE_LIMIT) {
          summary.stopped = true;
          summary.reason = 'verification-failed';
          return;
        }
        return locateButton(action.statusId, action.kind, 3).then(function (button) {
          if (!button) {
            summary.missing += 1;
            summary.results.push({ statusId: action.statusId, outcome: 'missing' });
            return;
          }
          return performRemoval(button, action.statusId, action.kind).then(function (outcome) {
            if (outcome === 'done') {
              summary.done += 1;
              summary.results.push({ statusId: action.statusId, outcome: 'done' });
              failures = 0;
            } else if (outcome === 'already') {
              summary.already += 1;
              summary.results.push({ statusId: action.statusId, outcome: 'already' });
            } else if (outcome === 'gone') {
              summary.missing += 1;
              summary.results.push({ statusId: action.statusId, outcome: 'missing' });
            } else {
              summary.failed += 1;
              summary.results.push({ statusId: action.statusId, outcome: 'failed' });
              failures += 1;
            }
            return sleep(paceMs + Math.floor(Math.random() * CLEANUP_PACE_SPREAD));
          });
        });
      });
    });

    return chain.then(function () {
      cleanupInFlight = false;
      if (summary.reason === 'ok' && summary.done + summary.already === summary.planned) {
        summary.reason = 'ok';
      }
      return summary;
    });
  }

  function likeRun(request) {
    if (likeInFlight) {
      return Promise.resolve({ ok: false, reason: 'already-running' });
    }
    if (!core || !core.url) {
      return Promise.resolve({ ok: false, reason: 'core-unavailable' });
    }
    var set = selectorSet();
    if (!set) {
      return Promise.resolve({ ok: false, reason: 'selectors-unavailable' });
    }

    var detected = detectedHandle();
    var blocked = identityReason(request.handle, detected);
    if (blocked) {
      return Promise.resolve({
        ok: false,
        reason: blocked,
        detectedHandle: detected,
      });
    }

    likeInFlight = true;
    likeStopRequested = false;

    var want = request.count;
    var cappedByRails = false;
    if (request.rails === true && want > LIKE_RAILS_PER_RUN) {
      want = LIKE_RAILS_PER_RUN;
      cappedByRails = true;
    }

    var wantLike = request.like === true;
    var wantBookmark = request.bookmark === true;
    var seen = Object.create(null);
    var liked = 0;
    var bookmarked = 0;
    var skippedAlready = 0;
    var noId = 0;
    var failures = 0;
    var stable = 0;
    var scrolls = 0;
    var stopped = false;
    var stopReason = null;

    function finish() {
      likeInFlight = false;
      return {
        ok: true,
        reason: 'ok',
        handled: liked + bookmarked,
        liked: liked,
        bookmarked: bookmarked,
        skippedAlready: skippedAlready,
        noId: noId,
        failures: failures,
        stopped: stopped,
        stopReason: stopReason,
        stoppedByUser: stopped && stopReason === 'user-stop',
        cappedByRails: cappedByRails,
        target: want,
        scrolls: scrolls,
        detectedHandle: detected,
        selectorVersion: set.version,
      };
    }

    function pace() {
      return sleep(LIKE_PACE_MS + Math.floor(Math.random() * LIKE_PACE_SPREAD));
    }

    function handleArticle(article) {
      var statusId = articleStatusId(article);
      if (statusId === null) {
        noId += 1;
        return Promise.resolve('idle');
      }
      if (seen[statusId]) return Promise.resolve('idle');
      seen[statusId] = true;

      var jobs = [];
      if (wantLike) {
        var likeButton = findButton(article, 'like');
        if (likeButton && !actioned(likeButton, 'like')) {
          jobs.push({ kind: 'like', button: likeButton });
        } else if (likeButton) {
          skippedAlready += 1;
        }
      }
      if (wantBookmark) {
        var markButton = findButton(article, 'bookmark');
        if (markButton && !actioned(markButton, 'bookmark')) {
          jobs.push({ kind: 'bookmark', button: markButton });
        } else if (markButton) {
          skippedAlready += 1;
        }
      }
      if (jobs.length === 0) return Promise.resolve('idle');

      var inner = Promise.resolve(false);
      jobs.forEach(function (job) {
        inner = inner.then(function (any) {
          if (likeStopRequested) return any;
          return performAction(job.button, statusId, job.kind).then(function (applied) {
            if (applied) {
              if (job.kind === 'like') liked += 1;
              else bookmarked += 1;
              failures = 0;
              return true;
            }
            failures += 1;
            return any;
          });
        });
      });
      return inner.then(function (any) {
        return pace().then(function () {
          return any ? 'acted' : 'failed';
        });
      });
    }

    function pass() {
      var articles;
      try {
        articles = document.querySelectorAll('article');
      } catch (_) {
        return Promise.resolve('idle');
      }
      var chain = Promise.resolve('idle');
      for (var i = 0; i < articles.length; i += 1) {
        (function (article) {
          chain = chain.then(function (prev) {
            if (prev === 'acted' || prev === 'failed') return prev;
            if (likeStopRequested || handledCount() >= want || failures >= 3) return prev;
            return handleArticle(article);
          });
        })(articles[i]);
      }
      return chain;
    }

    function handledCount() {
      return liked + bookmarked;
    }

    function loop() {
      if (likeStopRequested) {
        stopped = true;
        stopReason = 'user-stop';
        return Promise.resolve(finish());
      }
      if (handledCount() >= want) return Promise.resolve(finish());
      if (failures >= 3) {
        stopped = true;
        stopReason = 'verification-failed';
        return Promise.resolve(finish());
      }

      return pass().then(function (state) {
        if (likeStopRequested) {
          stopped = true;
          stopReason = 'user-stop';
          return Promise.resolve(finish());
        }
        if (handledCount() >= want) return Promise.resolve(finish());
        if (failures >= 3) {
          stopped = true;
          stopReason = 'verification-failed';
          return Promise.resolve(finish());
        }

        var fresh = state === 'acted' || state === 'failed';
        if (!fresh) stable += 1;
        else stable = 0;
        if (stable >= 3 || scrolls >= 60) return Promise.resolve(finish());

        try {
          window.scrollBy(0, Math.floor(window.innerHeight * 0.9));
        } catch (_) {
          return Promise.resolve(finish());
        }
        scrolls += 1;
        return sleep(1100).then(function () {
          return loop();
        });
      });
    }

    return loop().then(
      function (value) {
        return value;
      },
      function (error) {
        likeInFlight = false;
        return {
          ok: false,
          reason: 'like-failed',
          detail: String((error && error.message) || error),
        };
      }
    );
  }

  function selectorSet() {
    if (!core || !core.selectors) return null;
    var result = core.selectors.createSelectorSet();
    return result.ok ? result.set : null;
  }

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function waitFor(check, timeoutMs) {
    var started = Date.now();
    return new Promise(function (resolve) {
      function step() {
        var value = null;
        try {
          value = check();
        } catch (_) {
          value = null;
        }
        if (value) {
          resolve(value);
          return;
        }
        if (Date.now() - started >= timeoutMs) {
          resolve(null);
          return;
        }
        setTimeout(step, 100);
      }
      step();
    });
  }

  function detectedHandle() {
    if (!publishAdapter) return '';
    var set = selectorSet();
    if (!set) return '';
    return publishAdapter.detectedHandleFromDom(document, set.groups.account);
  }

  function identityReason(handle, detected) {
    if (
      core &&
      core.profiles &&
      typeof core.profiles.identityGuard === 'function'
    ) {
      var result = core.profiles.identityGuard({
        profile: { handle: handle, status: 'active' },
        detectedHandle: detected,
      });
      return result.ok === true ? null : result.reason;
    }
    if (!publishAdapter) return 'identity-unconfirmed';
    var seen = publishAdapter.normalizeHandle(detected);
    if (seen === null) return 'identity-unconfirmed';
    return seen === handle ? null : 'identity-mismatch';
  }

  /**
   * Read-only DM inbox scan for the currently open conversation.
   *
   * Runs only on an open conversation page (`/messages/<id>`), never clicks,
   * never types, never sends. It reads the rendered bubbles with the `dm`
   * selector group, builds one thread record, and hands it to the pure
   * `core/dm-scan.js` parser, which fails closed leaf by leaf. Every selector
   * in the `dm` group is UNPROBED (the DM page has never been live-probed), so
   * a value that does not match the real page reports a clear reason and a
   * counted skip — never a wrong action. The reply log and the hourly cap are
   * enforced later by the dashboard planner, not here.
   */
  function dmScan() {
    if (!core || !core.selectors || !core['dm-scan']) {
      return Promise.resolve({
        ok: false,
        reason: 'core-unavailable',
        messages: [],
        counts: null,
      });
    }

    // Surface check: only an open conversation page may be scanned. The
    // conversation list (`/messages`) has no bubbles to read.
    var path = '';
    try {
      path = location.pathname || '';
    } catch (_) {
      path = '';
    }
    var match = path.match(/^\/messages\/(\d{1,25})\/?$/);
    if (!match) {
      return Promise.resolve({
        ok: false,
        reason: 'not-a-conversation',
        detail: 'Open a conversation at x.com/messages/<id> and scan again.',
        messages: [],
        counts: null,
      });
    }
    var threadId = match[1];

    var set = selectorSet();
    if (!set || !set.groups.dm) {
      return Promise.resolve({
        ok: false,
        reason: 'selectors-unavailable',
        messages: [],
        counts: null,
      });
    }
    var dm = set.groups.dm;

    var root = null;
    try {
      root = document.querySelector(dm.conversation);
    } catch (_) {
      root = null;
    }
    if (!root) {
      return Promise.resolve({
        ok: false,
        reason: 'dm-conversation-missing',
        detail: 'The DM conversation container did not match; the dm selectors are unprobed.',
        messages: [],
        counts: null,
      });
    }

    // Group vs direct: a group marker proves a group, a direct marker proves
    // 1:1; neither leaves the state unproven, and dm-scan skips fail-closed.
    var isGroup = null;
    try {
      if (root.querySelector(dm.group)) isGroup = true;
      else if (root.querySelector(dm.direct)) isGroup = false;
    } catch (_) {
      isGroup = null;
    }

    // Partner handle: the conversation header's profile link.
    var partner = null;
    try {
      var link = root.querySelector(dm.partner);
      if (link) {
        var href = link.getAttribute('href') || '';
        var pm = href.match(/^\/([A-Za-z0-9_]{1,15})\/?$/);
        if (pm) partner = pm[1];
      }
    } catch (_) {
      partner = null;
    }

    var rows = [];
    try {
      rows = Array.prototype.slice.call(root.querySelectorAll(dm.message));
    } catch (_) {
      rows = [];
    }

    var messages = rows.map(function (row) {
      // Direction: the outgoing/incoming marker may sit on the row or a child.
      var inbound = null;
      try {
        if (matchesOrContains(row, dm.outgoing)) inbound = false;
        else if (matchesOrContains(row, dm.incoming)) inbound = true;
      } catch (_) {
        inbound = null;
      }

      var text = null;
      try {
        var node = row.querySelector(dm.text);
        if (node) text = node.textContent;
        else if (typeof row.textContent === 'string') text = row.textContent;
      } catch (_) {
        text = null;
      }

      // Absolute time only, from a <time datetime="...">. A relative label
      // ("2m") is never turned into a timestamp.
      var at = null;
      try {
        var timeEl = row.querySelector(dm.time);
        if (timeEl) {
          var dt = timeEl.getAttribute('datetime');
          if (dt) {
            var ms = Date.parse(dt);
            if (Number.isFinite(ms)) at = ms;
          }
        }
      } catch (_) {
        at = null;
      }

      // Message id: read defensively from generic attributes. X's DM DOM is
      // unprobed, so a missing id is passed through as null and dm-scan
      // counts it as a skip rather than inventing one.
      var id = null;
      try {
        var rawId =
          row.getAttribute('data-message-id') ||
          row.getAttribute('data-id') ||
          row.id ||
          null;
        if (typeof rawId === 'string' && /^[0-9]{1,25}$/.test(rawId.trim())) {
          id = rawId.trim();
        }
      } catch (_) {
        id = null;
      }

      return { id: id, text: text, at: at, inbound: inbound };
    });

    var result = core['dm-scan'].scanThreads({
      threads: [{ id: threadId, isGroup: isGroup, partner: partner, messages: messages }],
    });

    return Promise.resolve({
      ok: true,
      reason: 'ok',
      messages: result.messages,
      counts: result.counts,
      problems: result.problems,
      selectorVersion: set.version,
    });
  }

  /** True if `node` matches `selector` or any descendant does. */
  function matchesOrContains(node, selector) {
    if (!node || !selector) return false;
    if (typeof node.matches === 'function' && node.matches(selector)) return true;
    return node.querySelector(selector) !== null;
  }

  function readDraft(editor) {
    if (!editor) return null;
    if (typeof editor.value === 'string') return editor.value;
    if (typeof editor.innerText === 'string') return editor.innerText;
    if (typeof editor.textContent === 'string') return editor.textContent;
    return null;
  }

  function publicPreview(preview) {
    return {
      text: preview.text,
      link: preview.link,
      at: preview.at,
      handle: preview.handle,
      timezone: preview.timezone,
      dryRun: preview.dryRun,
    };
  }

  function pickerRoot() {
    var dialogs = document.querySelectorAll('[role="dialog"]');
    var found = null;
    for (var i = 0; i < dialogs.length; i += 1) {
      var input = dialogs[i].querySelector('input[type="time"]');
      if (input) found = dialogs[i];
    }
    return found;
  }

  function monthTrigger(root) {
    return root.querySelector('button[data-slot="xds-menu-trigger"]');
  }

  function findDay(root, parts) {
    var buttons = root.querySelectorAll('[role="grid"] button[aria-label]');
    for (var i = 0; i < buttons.length; i += 1) {
      if (publishAdapter.dayLabelMatches(buttons[i].getAttribute('aria-label'), parts)) {
        return buttons[i];
      }
    }
    return null;
  }

  /*
   * The picker shows one month at a time. Click next/previous only when the
   * trigger names a month that is not the target; give the grid a moment to
   * re-render between clicks.
   */
  function selectDay(root, parts) {
    var attempts = 0;

    function step() {
      var button = findDay(root, parts);
      if (button) {
        button.click();
        return Promise.resolve(true);
      }
      if (attempts >= 14) return Promise.resolve(false);

      var trigger = monthTrigger(root);
      var current = publishAdapter.parseMonthLabel(
        trigger && typeof trigger.textContent === 'string' ? trigger.textContent : ''
      );
      if (!current) return Promise.resolve(false);

      var diff =
        parts.year * 12 + parts.month - (current.year * 12 + current.month);
      if (diff === 0) return Promise.resolve(false);

      var nav = root.querySelector(
        diff > 0 ? '[aria-label="Next month"]' : '[aria-label="Previous month"]'
      );
      if (!nav) return Promise.resolve(false);
      nav.click();
      attempts += 1;
      return sleep(150).then(step);
    }

    return step();
  }

  function applyTime(input, value) {
    if (!input) return false;
    if (input.value === value) return true;
    try {
      var setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value'
      ).set;
      setter.call(input, value);
    } catch (_) {
      try {
        input.value = value;
      } catch (__) {
        return false;
      }
    }
    try {
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    } catch (_) {
      // The readback below is the real check.
    }
    return input.value === value;
  }

  function readTimeInput(input, want) {
    if (!input) return null;
    var value = String(input.value || '');
    if (value !== want) return null;
    if (!/^\d{2}:\d{2}$/.test(value)) return null;
    return {
      hour: Number(value.slice(0, 2)),
      minute: Number(value.slice(3, 5)),
      second: 0,
    };
  }

  function timeOptions(root) {
    return root.querySelectorAll(
      '[role="listbox"][aria-label="Time"] [role="option"]'
    );
  }

  function clickTimeOption(root, parts) {
    var want = publishAdapter.normalizeLabel(publishAdapter.clockLabel(parts));
    var options = timeOptions(root);
    for (var i = 0; i < options.length; i += 1) {
      var label = options[i].getAttribute('aria-label') || options[i].textContent;
      if (publishAdapter.normalizeLabel(label) === want) {
        options[i].click();
        return true;
      }
    }
    return false;
  }

  /*
   * The live picker lists times in 15-minute steps and ignores a synthetic
   * value change. Choosing the listbox option sets the picker's state; the
   * input node may then be replaced, so always re-query it before reading.
   * The chip check after confirm is the authoritative gate either way.
   */
  function setTime(root, parts) {
    var input = root.querySelector('input[type="time"]');
    if (!input) return Promise.resolve(false);
    var want = publishAdapter.timeValue(parts);

    if (readTimeInput(input, want)) return Promise.resolve(true);

    try {
      input.click();
    } catch (_) {
      // The list may already be open.
    }

    var clicked = false;
    return sleep(150)
      .then(function () {
        clicked = clickTimeOption(root, parts);
        return sleep(150);
      })
      .then(function () {
        if (readTimeInput(root.querySelector('input[type="time"]'), want)) {
          return true;
        }
        // A matched option moves the picker state even when the DOM value
        // lags; proceed and let the chip comparison decide.
        if (clicked) return true;

        // Last resort: type into the input with a real editing command, then
        // fall back to a synthetic value change. The readback still decides.
        try {
          input.focus();
          input.select();
          document.execCommand('insertText', false, want);
        } catch (_) {
          // applyTime below is the final attempt.
        }
        return sleep(150).then(function () {
          var fresh = root.querySelector('input[type="time"]');
          if (readTimeInput(fresh, want)) return true;
          applyTime(fresh || input, want);
          return !!readTimeInput(root.querySelector('input[type="time"]'), want);
        });
      });
  }

  function clickConfirm(root) {
    var confirm = root.querySelector('button[data-slot="xds-button"].bg-btn-primary');
    if (!confirm) {
      var buttons = root.querySelectorAll('button');
      for (var i = 0; i < buttons.length; i += 1) {
        if (/^(Schedule|Confirm|Update)$/i.test((buttons[i].textContent || '').trim())) {
          confirm = buttons[i];
          break;
        }
      }
    }
    if (!confirm || confirm.disabled) return false;
    confirm.click();
    return true;
  }

  /*
   * The live chip is a plain button whose *text* starts with "Will send on";
   * some builds also carry it as an aria-label. Read both, and ignore hidden
   * nodes (the composer keeps a stale chip while the picker is open).
   */
  function chipLabel() {
    var buttons = document.querySelectorAll('button');
    var found = null;
    for (var i = 0; i < buttons.length; i += 1) {
      var node = buttons[i];
      if (
        typeof node.getClientRects === 'function' &&
        node.getClientRects().length === 0
      ) {
        continue;
      }
      var aria = node.getAttribute('aria-label');
      var text = (node.textContent || '').trim();
      var value = null;
      if (aria && aria.indexOf('Will send on') === 0) value = aria;
      else if (text.indexOf('Will send on') === 0) value = text;
      if (value) found = value;
    }
    return found;
  }

  function findSubmit(editor) {
    var scope = null;
    try {
      scope = editor && editor.closest ? editor.closest('form') : null;
    } catch (_) {
      scope = null;
    }
    var buttons = (scope || document).querySelectorAll('button');
    var fallback = null;
    for (var i = 0; i < buttons.length; i += 1) {
      // The composer's schedule *option* also says "Schedule"; the live submit
      // is the unlabelled form button (the 2026-12-01 contract).
      if (buttons[i].hasAttribute('aria-label')) continue;
      var text = (buttons[i].textContent || '').trim();
      if (text !== 'Post' && text !== 'Schedule' && text !== 'Post all') continue;
      if (
        typeof buttons[i].getClientRects === 'function' &&
        buttons[i].getClientRects().length === 0
      ) {
        continue;
      }
      if (buttons[i].disabled || buttons[i].getAttribute('aria-disabled') === 'true') {
        fallback = fallback || buttons[i];
        continue;
      }
      return buttons[i];
    }
    return fallback;
  }

  function refuse(token, reason, detected, extra) {
    if (publishGuard) publishGuard.resolve(token, 'not-submitted');
    var response = { ok: false, reason: reason, detectedHandle: detected };
    if (extra) {
      for (var key in extra) {
        if (Object.prototype.hasOwnProperty.call(extra, key)) response[key] = extra[key];
      }
    }
    return response;
  }

  function runLive(preview, set, token, detected) {
    var composer = set.groups.composer;
    var editor = document.querySelector(composer.composerBox);
    if (!editor) {
      return Promise.resolve(refuse(token, 'composer-not-found', detected));
    }

    var draft = readDraft(editor);
    var plan = core.composer.planComposerInsert({
      draft: draft === null ? '' : draft,
      text: preview.text,
    });
    if (!plan.ok) {
      return Promise.resolve(
        refuse(token, plan.reason, detected, { draftPreserved: true })
      );
    }

    var didInsert = false;
    if (plan.action === 'insert') {
      try {
        editor.focus();
      } catch (_) {
        // execCommand may still work without focus in some browsers.
      }
      var inserted = false;
      try {
        inserted = document.execCommand('insertText', false, preview.text);
      } catch (_) {
        inserted = false;
      }
      var verified = core.composer.verifyComposerContent(
        readDraft(editor),
        preview.text
      );
      if (!verified.ok) {
        return Promise.resolve(
          refuse(token, inserted ? verified.reason : 'insert-failed', detected, {
            inserted: inserted,
            occurrences: verified.occurrences,
          })
        );
      }
      didInsert = true;
    }

    var scheduleButton = document.querySelector(composer.scheduleButton);
    if (!scheduleButton || scheduleButton.disabled) {
      return Promise.resolve(refuse(token, 'schedule-button-not-found', detected));
    }
    scheduleButton.click();

    var parts = publishAdapter.partsInZone(preview.at, preview.timezone);
    if (!parts) {
      return Promise.resolve(refuse(token, 'invalid-timezone', detected));
    }

    // The native picker only offers 15-minute steps. Schedule the nearest one
    // and report the shift; never claim the exact requested minute.
    var rounded = publishAdapter.nearestQuarter(parts);
    if (!rounded) {
      return Promise.resolve(refuse(token, 'invalid-timezone', detected));
    }
    var roundedByMs = publishAdapter.wallClockDeltaMs(parts, rounded);

    return waitFor(pickerRoot, 5000).then(function (root) {
      if (!root) return refuse(token, 'picker-not-found', detected);

      return selectDay(root, rounded).then(function (dayOk) {
        if (!dayOk) return refuse(token, 'day-not-found', detected);

        return setTime(root, rounded).then(function (applied) {
          if (!applied) return refuse(token, 'time-not-set', detected);
          if (!clickConfirm(root)) {
            return refuse(token, 'picker-confirm-not-found', detected);
          }

          return waitFor(chipLabel, 5000).then(function (label) {
            if (!label) return refuse(token, 'chip-not-found', detected);

            var selected = publishAdapter.parseChipLabel(label);
            if (!selected) {
              return refuse(token, 'chip-unreadable', detected, { chip: label });
            }
            var pair = publishAdapter.instantPair(selected, rounded);
            var check = core.composer.verifyScheduledInstant(pair);
            if (!check.ok) {
              return refuse(token, check.reason, detected, {
                chip: label,
                deltaMs: check.deltaMs,
              });
            }

            // The chip can paint before the composer's submit button
            // re-renders: a live run on 2026-12-02 read the button once, found
            // nothing, and reported submit-not-found with the chip already
            // set. Wait for an enabled submit instead of sampling once.
            return waitFor(function () {
              var candidate = findSubmit(editor);
              if (!candidate) return null;
              if (
                candidate.disabled ||
                candidate.getAttribute('aria-disabled') === 'true'
              ) {
                return null;
              }
              return candidate;
            }, 3000).then(function (submit) {
              if (!submit) {
                var seen = findSubmit(editor);
                return refuse(
                  token,
                  seen ? 'submit-disabled' : 'submit-not-found',
                  detected,
                  { chip: label }
                );
              }

              // A click may have submitted. Lock the guard before returning, so
              // a lost response can never lead to a second post.
              submit.click();
              publishGuard.resolve(token, 'submitted');
              return {
                ok: true,
                mode: 'live',
                inserted: didInsert,
                submitted: true,
                chip: label,
                appliedAt:
                  typeof roundedByMs === 'number' ? preview.at + roundedByMs : null,
                roundedByMs: roundedByMs,
                detectedHandle: detected,
                selectorVersion: set.version,
                preview: publicPreview(preview),
              };
            });
          });
        });
      });
    });
  }

  /*
   * Post Now — immediate posting.
   *
   * Same guards as publish: the acting handle, the detected handle, and a
   * per-run confirmation string. The composer is filled with the caption text
   * (which may include a link) and Post is clicked, not Schedule. The post is
   * verified by the composer closing.
   */

  var postNowInFlight = false;
  var postNowStopRequested = false;

  function postImmediate(request) {
    if (!core || !core.composer || !publishAdapter) {
      return Promise.resolve({ ok: false, reason: 'core-unavailable' });
    }
    if (postNowInFlight) {
      return Promise.resolve({ ok: false, reason: 'in-flight' });
    }

    var set = selectorSet();
    if (!set) return Promise.resolve({ ok: false, reason: 'selectors-unavailable' });

    var detected = detectedHandle();
    var blocked = identityReason(request.handle, detected);
    if (blocked) {
      return Promise.resolve({ ok: false, reason: blocked, detectedHandle: detected });
    }

    if (request.confirm !== 'post-now @' + request.handle) {
      return Promise.resolve({
        ok: false,
        reason: 'confirmation-required',
        detectedHandle: detected,
      });
    }

    var composer = set.groups.composer;
    var editor = document.querySelector(composer.composerBox);
    if (!editor) {
      return Promise.resolve({ ok: false, reason: 'composer-not-found' });
    }

    var draft = readDraft(editor);
    var plan = core.composer.planComposerInsert({
      draft: draft === null ? '' : draft,
      text: request.text,
    });
    if (!plan.ok) {
      return Promise.resolve({ ok: false, reason: plan.reason, draftPreserved: true });
    }

    if (plan.action === 'insert') {
      try { editor.focus(); } catch (_) {}
      var inserted = false;
      try { inserted = document.execCommand('insertText', false, request.text); } catch (_) {}
      var verified = core.composer.verifyComposerContent(readDraft(editor), request.text);
      if (!verified.ok) {
        return Promise.resolve({
          ok: false,
          reason: inserted ? verified.reason : 'insert-failed',
          inserted: inserted,
        });
      }
    }

    // Find and click Post (not Schedule).
    var submit = findSubmit(editor);
    if (!submit) {
      return Promise.resolve({ ok: false, reason: 'submit-not-found' });
    }
    if (submit.disabled || submit.getAttribute('aria-disabled') === 'true') {
      return Promise.resolve({ ok: false, reason: 'submit-disabled' });
    }

    postNowInFlight = true;
    submit.click();

    // Verify the post really happened. X has two composers: a modal dialog
    // that closes after posting, and the inline Home box that stays mounted
    // and only clears. Waiting for "closed" alone reported composer-still-open
    // on Home even though the post had gone out (live run 2026-12-18), which
    // also left the Library id unused and would have double-posted on retry.
    return waitFor(function () {
      var box = document.querySelector(composer.composerBox);
      if (!box) return { closed: true };
      var draft = readDraft(box);
      if (typeof draft === 'string' && draft.trim() === '') {
        return { cleared: true };
      }
      return null;
    }, 15000).then(function (outcome) {
      postNowInFlight = false;
      if (!outcome) {
        return { ok: false, reason: 'composer-still-open', note: 'Check by hand — the post may not have gone through.' };
      }
      return {
        ok: true,
        mode: 'immediate',
        submitted: true,
        cleared: outcome.cleared === true,
        statusUrl: postedStatusUrl(),
        detectedHandle: detected,
        selectorVersion: set.version,
      };
    });
  }

  /**
   * Best-effort link to the post that was just sent: X's success toast
   * ("Your post was sent") carries a View link. Returns null when the toast
   * is gone or has no status link — the post is still verified by the
   * composer clearing/closing, this is only the evidence trail.
   */
  function postedStatusUrl() {
    try {
      var toasts = document.querySelectorAll('[data-testid="toast"]');
      for (var i = 0; i < toasts.length; i += 1) {
        var link = toasts[i].querySelector('a[href*="/status/"]');
        if (link && typeof link.href === 'string' && link.href.length > 0) {
          return link.href;
        }
      }
    } catch (_) {
      // A missing toast must never fail the run.
    }
    return null;
  }

  function publish(request) {
    if (!core || !core.composer || !publishGuard || !publishAdapter) {
      return Promise.resolve({ ok: false, reason: 'core-unavailable' });
    }
    if (liveInFlight) {
      return Promise.resolve({ ok: false, reason: 'in-flight' });
    }

    var set = selectorSet();
    if (!set) return Promise.resolve({ ok: false, reason: 'selectors-unavailable' });

    var built = core.composer.buildPublishPreview({
      text: request.text,
      link: request.link,
      at: request.at,
      handle: request.handle,
      timezone: request.timezone,
      dryRun: request.dryRun !== false,
    });
    if (!built.ok) return Promise.resolve({ ok: false, reason: built.reason });

    var preview = built.preview;
    var detected = detectedHandle();
    var blocked = identityReason(preview.handle, detected);
    if (blocked) {
      return Promise.resolve({
        ok: false,
        reason: blocked,
        detectedHandle: detected,
      });
    }

    if (preview.dryRun) {
      return Promise.resolve({
        ok: true,
        mode: 'preview',
        inserted: false,
        submitted: false,
        detectedHandle: detected,
        selectorVersion: set.version,
        preview: publicPreview(preview),
      });
    }

    // The dashboard sends this string only after the explicit live checkbox.
    if (request.confirm !== 'publish @' + preview.handle) {
      return Promise.resolve({
        ok: false,
        reason: 'confirmation-required',
        detectedHandle: detected,
      });
    }

    var claim = publishGuard.claim();
    if (!claim.ok) {
      return Promise.resolve({
        ok: false,
        reason: claim.reason,
        detectedHandle: detected,
      });
    }

    liveInFlight = true;
    return runLive(preview, set, claim.token, detected).then(
      function (result) {
        liveInFlight = false;
        return result;
      },
      function (error) {
        liveInFlight = false;
        // A throw may have happened after the submit click. Lock unless a
        // known pre-submit path already resolved the claim.
        if (publishGuard.status().state === 'in-flight') {
          publishGuard.resolve(claim.token, 'unknown');
        }
        return {
          ok: false,
          reason: 'live-failed',
          detail: String((error && error.message) || error),
          detectedHandle: detected,
        };
      }
    );
  }

  function openDashboard() {
    try {
      chrome.runtime.sendMessage({ type: messages.TYPES.OPEN }, function () {
        // Reading lastError keeps Chrome from logging an unchecked error when
        // the worker is restarting.
        void chrome.runtime.lastError;
      });
    } catch (_) {
      // A missing extension context must not break the host page.
    }
  }

  function mount() {
    if (mounted) return;
    mounted = launcher.mountLauncher(document, { onOpen: openDashboard });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount);
  } else {
    mount();
  }

  // X is a single-page app; the page body can be replaced. Re-mount when the
  // launcher disappears, but never stack a second one.
  var observer =
    typeof MutationObserver === 'function'
      ? new MutationObserver(function onMutation() {
          if (!document.getElementById(launcher.ID)) {
            mounted = null;
            mount();
          }
        })
      : null;
  if (observer) {
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  chrome.runtime.onMessage.addListener(function onMessage(message, sender, sendResponse) {
    if (!message || (sender && sender.id && sender.id !== chrome.runtime.id)) {
      return false;
    }

    if (message.type === messages.TYPES.HARVEST) {
      harvest({
        limit: message.limit,
        scroll: message.scroll,
        anyPage: message.anyPage,
        unlike: message.unlike,
        unbookmark: message.unbookmark,
        dryRun: message.dryRun,
        knownIds: message.knownIds,
      }).then(
        function (result) {
          sendResponse(result);
        },
        function () {
          sendResponse({ ok: false, reason: 'harvest-failed', observations: [], stats: null });
        }
      );
      return true;
    }

    if (message.type === messages.TYPES.HARVEST_CLEANUP) {
      cleanupRun(message).then(
        function (result) {
          sendResponse(result);
        },
        function () {
          sendResponse({
            ok: false,
            reason: 'cleanup-failed',
            planned: 0,
            done: 0,
            results: [],
          });
        }
      );
      return true;
    }

    if (message.type === messages.TYPES.CLEANUP_SCAN) {
      var scanRequest = messages.normalizeRequest(message);
      if (!scanRequest.ok) {
        sendResponse({ ok: false, reason: scanRequest.reason, surface: null, items: [], stats: null });
        return false;
      }
      cleanupScan(scanRequest).then(
        function (result) {
          sendResponse(result);
        },
        function () {
          sendResponse({
            ok: false,
            reason: 'cleanup-scan-failed',
            surface: null,
            items: [],
            stats: null,
          });
        }
      );
      return true;
    }

    if (message.type === messages.TYPES.PUBLISH) {
      var request = messages.normalizeRequest(message);
      if (!request.ok) {
        sendResponse({ ok: false, reason: request.reason });
        return false;
      }
      publish(request).then(
        function (result) {
          sendResponse(result);
        },
        function () {
          sendResponse({ ok: false, reason: 'live-failed' });
        }
      );
      return true;
    }

    if (message.type === messages.TYPES.POST_NOW) {
      var postNowRequest = messages.normalizeRequest(message);
      if (!postNowRequest.ok) {
        sendResponse({ ok: false, reason: postNowRequest.reason });
        return false;
      }
      postImmediate(postNowRequest).then(
        function (result) {
          sendResponse(result);
        },
        function () {
          postNowInFlight = false;
          sendResponse({ ok: false, reason: 'post-now-failed' });
        }
      );
      return true;
    }

    if (message.type === messages.TYPES.POST_NOW_STOP) {
      postNowStopRequested = true;
      sendResponse({ ok: true, stopping: postNowInFlight });
      return false;
    }

    if (message.type === messages.TYPES.LIKE_STOP) {
      likeStopRequested = true;
      sendResponse({ ok: true, stopping: likeInFlight });
      return false;
    }

    if (message.type === messages.TYPES.LIKE) {
      var likeRequest = messages.normalizeRequest(message);
      if (!likeRequest.ok) {
        sendResponse({ ok: false, reason: likeRequest.reason });
        return false;
      }
      likeRun(likeRequest).then(
        function (result) {
          sendResponse(result);
        },
        function () {
          sendResponse({ ok: false, reason: 'like-failed' });
        }
      );
      return true;
    }

    if (message.type === messages.TYPES.DM_SCAN) {
      // Read-only scan of the open conversation. No normalizeRequest needed:
      // DM_SCAN carries no payload (see messages.js).
      dmScan().then(
        function (result) {
          sendResponse(result);
        },
        function () {
          sendResponse({ ok: false, reason: 'dm-scan-failed', messages: [], counts: null });
        }
      );
      return true;
    }

    if (message.type === messages.TYPES.DM_REPLY) {
      // The DM send path is NOT built: typing and sending into X's DM composer
      // has never been live-probed (the test account was suspended), so this
      // fails closed instead of clicking into an unmapped composer. The
      // dashboard's dry-run planner is the supported path until the live DM
      // check verifies the composer contract. See docs/LIVE-CHECK-DM-BOT.md.
      var dmRequest = messages.normalizeRequest(message);
      if (!dmRequest.ok) {
        sendResponse({ ok: false, reason: dmRequest.reason });
        return false;
      }
      sendResponse({
        ok: false,
        reason: 'dm-send-not-verified',
        detail: 'DM sending is disabled until the live DM check verifies the composer.',
      });
      return false;
    }

    if (message.type === messages.TYPES.DM_STOP) {
      // No DM run can be in flight (sending is disabled), so stopping is a
      // harmless no-op that keeps the dashboard's stop button honest.
      sendResponse({ ok: true, stopping: false });
      return false;
    }

    return false;
  });
})();
