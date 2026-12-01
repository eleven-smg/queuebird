'use strict';

/*
 * Content script for x.com / twitter.com.
 *
 * It adds one launcher button and answers one read-only harvest request. It
 * never types, posts, follows, likes or edits anything.
 */
(function () {
  var messages = globalThis.QueuebirdMessages;
  var launcher = globalThis.QueuebirdLauncher;
  var core = globalThis.QueuebirdCore;
  if (!messages || !launcher) return;

  var mounted = null;

  function harvest(limit) {
    if (!core || !core.harvest || !core.selectors) {
      return { ok: false, reason: 'core-unavailable', observations: [], stats: null };
    }
    var set = core.selectors.createSelectorSet();
    if (!set.ok) {
      return { ok: false, reason: 'selectors-unavailable', observations: [], stats: null };
    }
    var result = core.harvest.collect(document, {
      selectors: set.set.groups.harvest,
      limit: limit,
    });
    return {
      ok: result.ok === true,
      reason: result.reason,
      observations: result.observations,
      stats: result.stats,
      selectorVersion: set.set.version,
    };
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
    if (!message || message.type !== messages.TYPES.HARVEST) return false;
    if (sender && sender.id && sender.id !== chrome.runtime.id) return false;
    sendResponse(harvest(message.limit));
    return false;
  });
})();
