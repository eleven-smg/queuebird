'use strict';

/*
 * Content script for x.com / twitter.com.
 *
 * It adds one launcher button and nothing else: no harvesting, no queue edits,
 * no composer access. The button asks the worker to open the dashboard tab.
 */
(function () {
  var messages = globalThis.QueuebirdMessages;
  var launcher = globalThis.QueuebirdLauncher;
  if (!messages || !launcher) return;

  var mounted = null;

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
})();
