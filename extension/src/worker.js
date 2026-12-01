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

chrome.runtime.onMessage.addListener(function onMessage(message, sender, sendResponse) {
  if (sender && sender.id && sender.id !== chrome.runtime.id) return false;
  const response = router.handle(message);
  if (response && response.action === 'open-dashboard') openDashboard();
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
