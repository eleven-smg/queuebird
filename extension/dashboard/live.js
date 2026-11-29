'use strict';

/*
 * Dashboard page glue.
 *
 * The page is generated from docs/prototype/shell.html; this file is the only
 * hand-written script it loads. It asks the worker for a status snapshot and
 * writes the result into the existing status strip. No DOM is built here beyond
 * one status line, and no data is invented: an unreachable worker shows as
 * unreachable.
 */
(function () {
  var messages = globalThis.QueuebirdMessages;
  var model = globalThis.QueuebirdDashboardModel;
  if (!messages || !model) return;

  var HYDRATION_RETRY_MS = 250;
  var MAX_HYDRATION_RETRIES = 20;
  var hydrationRetries = 0;
  var retryTimer = null;

  function send(message) {
    return new Promise(function (resolve) {
      try {
        chrome.runtime.sendMessage(message, function (response) {
          // Reading lastError keeps Chrome from logging an unchecked error.
          void chrome.runtime.lastError;
          resolve(response && typeof response === 'object' ? response : null);
        });
      } catch (_) {
        resolve(null);
      }
    });
  }

  function collect() {
    return send({ type: messages.TYPES.PING }).then(function (ping) {
      var entries = {};
      if (!ping || ping.ok !== true) return { ping: ping, entries: entries };
      return send({ type: messages.TYPES.LIST }).then(function (list) {
        var keys = list && list.ok === true && Array.isArray(list.keys) ? list.keys : [];
        return keys
          .reduce(function (chain, key) {
            return chain.then(function () {
              return send({ type: messages.TYPES.READ, key: key }).then(function (record) {
                if (record && record.ok === true) {
                  entries[key] = { value: record.value, revision: record.revision };
                }
              });
            });
          }, Promise.resolve())
          .then(function () {
            return { ping: ping, entries: entries };
          });
      });
    });
  }

  function setText(selector, value) {
    var node = document.querySelector(selector);
    if (node) node.textContent = value;
  }

  function render(state) {
    setText('[data-status="account"] dd', 'not connected');
    setText('[data-status="dry-run"] dd', 'on');
    setText('[data-status="queue"] .count', String(state.queued));
    setText('[data-status="next-slot"] dd', state.nextSlot);

    var line = document.getElementById('queuebird-live-status');
    if (line) line.textContent = state.label;
    document.body.setAttribute(
      'data-queuebird-connected',
      state.connected ? 'yes' : 'no'
    );

    // Hydration is asynchronous and writes nothing, so it emits no storage
    // change. Without a retry the strip would sit on "Loading storage" until a
    // manual reload. Retry briefly, then stop so a stuck worker cannot spin.
    if (state.hydrated) {
      hydrationRetries = 0;
    } else if (state.connected && hydrationRetries < MAX_HYDRATION_RETRIES) {
      scheduleRetry();
    }
  }

  function scheduleRetry() {
    if (retryTimer !== null) return;
    hydrationRetries += 1;
    retryTimer = setTimeout(function () {
      retryTimer = null;
      refresh();
    }, HYDRATION_RETRY_MS);
  }

  function refresh() {
    collect()
      .then(function (snapshot) {
        render(model.buildDashboardState(snapshot));
      })
      .catch(function () {
        render(model.buildDashboardState({ ping: null, entries: {} }));
      });
  }

  function mount() {
    var header = document.querySelector('.app-header');
    if (header && !document.getElementById('queuebird-live-status')) {
      var line = document.createElement('p');
      line.id = 'queuebird-live-status';
      line.className = 'brand-note';
      line.setAttribute('role', 'status');
      line.textContent = 'Connecting';
      header.appendChild(line);
    }
    refresh();
    try {
      chrome.storage.onChanged.addListener(refresh);
    } catch (_) {
      // Storage events are a refresh hint, not a requirement.
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount);
  } else {
    mount();
  }
})();
