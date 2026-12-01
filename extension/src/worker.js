'use strict';

/*
 * Queuebird MV3 service worker.
 *
 * Classic worker on purpose: the shared modules are plain scripts so the same
 * files load under Node in tests. It owns the chrome APIs only; every decision
 * lives in router.js, messages.js or core/.
 */

if (typeof importScripts === 'function') {
  importScripts(
    '../vendor/queuebird-core.js',
    'storage-adapter.js',
    'messages.js',
    'router.js'
  );
}

const adapter = QueuebirdStorageAdapter.createStorageAdapter({
  storage: chrome.storage.local,
  area: 'local',
  prefix: 'qb:',
  onError: function onError(failure) {
    console.warn('[queuebird] storage ' + failure.op + ' failed', failure.key, failure.error);
  },
});

const store = QueuebirdCore.storage.createStore(adapter);
const router = QueuebirdRouter.createRouter({
  store: store,
  adapter: adapter,
  version: chrome.runtime.getManifest().version,
});

const hydrated = adapter.hydrate();
adapter.startWatching();

function openDashboard() {
  chrome.tabs.create({ url: chrome.runtime.getURL('dashboard/index.html') });
}

/*
 * Finds the X tab that will receive a publish request. Host permissions for
 * x.com/twitter.com let `tabs.query` filter by URL without the broad `tabs`
 * permission. The active match wins; otherwise the first match is used.
 */
function findPublishTab() {
  return new Promise(function (resolve) {
    chrome.tabs.query(
      { url: ['https://x.com/*', 'https://twitter.com/*'] },
      function (tabs) {
        void chrome.runtime.lastError;
        const list = Array.isArray(tabs) ? tabs : [];
        const active = list.filter(function (tab) {
          return tab && tab.active === true;
        })[0];
        resolve(active || list[0] || null);
      }
    );
  });
}

/*
 * One request, one response. The worker never retries: a dropped response is
 * reported to the dashboard, and the content script's publish guard decides
 * whether another attempt is safe.
 */
function forwardPublish(request) {
  return findPublishTab().then(function (tab) {
    if (!tab || typeof tab.id !== 'number') {
      return { ok: false, reason: 'no-x-tab' };
    }
    return new Promise(function (resolve) {
      chrome.tabs.sendMessage(tab.id, request, function (response) {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, reason: 'x-tab-unreachable' });
          return;
        }
        resolve(response || { ok: false, reason: 'empty-response' });
      });
    });
  });
}

chrome.runtime.onMessage.addListener(function onMessage(message, sender, sendResponse) {
  if (sender && sender.id && sender.id !== chrome.runtime.id) return false;
  const response = router.handle(message);
  if (response && response.action === 'open-dashboard') {
    openDashboard();
    sendResponse(response);
    return false;
  }
  if (response && response.action === 'publish') {
    forwardPublish(response.request).then(
      function (result) {
        sendResponse(result);
      },
      function () {
        sendResponse({ ok: false, reason: 'publish-failed' });
      }
    );
    return true;
  }
  sendResponse(response);
  return false;
});

chrome.action.onClicked.addListener(openDashboard);

chrome.runtime.onInstalled.addListener(function onInstalled() {
  // The worker may be restarted at any time; report a failed hydration once.
  hydrated.catch(function onHydrationFailure(error) {
    console.warn('[queuebird] storage hydration failed', error);
  });
});
