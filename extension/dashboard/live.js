'use strict';

/*
 * Dashboard page glue.
 *
 * The page is generated from docs/prototype/shell.html; this file is the only
 * hand-written script it loads besides the vendored core and the pure view
 * models. It asks the worker for a status snapshot, writes the result into the
 * existing status strip, and renders the Accounts workspace from the stored
 * profile book. No data is invented: an unreachable worker shows as
 * unreachable, and a profile book that cannot be read is reported, not repaired.
 */
(function () {
  var messages = globalThis.QueuebirdMessages;
  var model = globalThis.QueuebirdDashboardModel;
  var accounts = globalThis.QueuebirdAccountsModel;
  if (!messages || !model) return;

  var HYDRATION_RETRY_MS = 250;
  var MAX_HYDRATION_RETRIES = 20;
  var hydrationRetries = 0;
  var retryTimer = null;
  var selectSignature = null;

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

  function setNote(text) {
    var node = document.getElementById('profile-note');
    if (node) node.textContent = text;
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

  function renderAccounts(snapshot) {
    if (!accounts) return;

    var state = accounts.buildAccountsState(snapshot);
    var select = document.querySelector('[data-profile-select]');
    var addForm = document.querySelector('[data-profile-add]');
    var addInput = addForm ? addForm.querySelector('input[name="handle"]') : null;
    var addButton = addForm ? addForm.querySelector('button[type="submit"]') : null;

    setText('[data-status="account"] dd', accountLabel(state));
    setText('[data-profile="stage"]', state.active ? 'Stage ' + state.active.warmupStage : 'not set');
    setText('[data-profile="status"]', statusLabel(state));
    setText('[data-profile="timezone"]', state.active ? state.active.timezone : '-');
    setText(
      '[data-profile="cap"]',
      state.active ? state.active.limits.posts + ' posts' : '-'
    );

    if (select) {
      var signature =
        state.state +
        '|' +
        state.profiles
          .map(function (profile) {
            return profile.handle + ':' + profile.displayName;
          })
          .join(',') +
        '|' +
        (state.selected || '');
      if (signature !== selectSignature) {
        selectSignature = signature;
        while (select.options.length > 1) select.remove(1);
        state.profiles.forEach(function (profile) {
          var option = document.createElement('option');
          option.value = profile.handle;
          option.textContent = '@' + profile.handle + ' · ' + profile.displayName;
          select.appendChild(option);
        });
        select.value = state.selected || '';
      }
      select.disabled = state.state === accounts.CORRUPT;
    }

    var blocked = state.state === accounts.CORRUPT;
    if (addInput) addInput.disabled = blocked;
    if (addButton) addButton.disabled = blocked;

    if (state.state === accounts.CORRUPT) {
      setNote('Stored profiles could not be read. They were left untouched; add and switch are disabled.');
    } else if (state.count === 0) {
      setNote('No profiles yet. Add a handle to create a local profile.');
    } else if (!state.active) {
      setNote('Choose a profile to make it active.');
    } else {
      setNote('Acting as @' + state.active.handle + '. Stored locally only.');
    }
  }

  function accountLabel(state) {
    if (state.state === accounts.CORRUPT) return 'profile unreadable';
    return state.active ? '@' + state.active.handle : 'no profile';
  }

  function statusLabel(state) {
    if (state.state === accounts.CORRUPT) return 'unreadable';
    return state.active ? state.active.status : 'no profile';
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
        renderAccounts(snapshot);
      })
      .catch(function () {
        render(model.buildDashboardState({ ping: null, entries: {} }));
      });
  }

  function readProfiles() {
    return send({ type: messages.TYPES.READ, key: 'profiles' }).then(function (record) {
      if (!record || record.ok !== true) {
        return { ok: false, value: null, revision: 0, reason: 'unreadable' };
      }
      return { ok: true, value: record.value, revision: record.revision, reason: 'ok' };
    });
  }

  function writeProfiles(book, revision) {
    var value = accounts.toStorageValue(book);
    if (value === null) {
      setNote('Cannot save: the profile book is not valid.');
      return Promise.resolve(false);
    }
    return send({
      type: messages.TYPES.WRITE,
      key: 'profiles',
      value: value,
      expectedRevision: revision,
    }).then(function (written) {
      if (written && written.ok === true) {
        setNote('Saved.');
        refresh();
        return true;
      }
      setNote('Not saved: ' + ((written && written.reason) || 'unknown error'));
      return false;
    });
  }

  function onAdd(event) {
    event.preventDefault();
    var input = event.target.querySelector('input[name="handle"]');
    var handle = input ? input.value.trim() : '';
    if (handle.length === 0) {
      setNote('Enter a handle first.');
      return;
    }

    readProfiles().then(function (record) {
      if (!record.ok) {
        setNote('Cannot add: stored profiles are unreadable.');
        return;
      }
      var result = accounts.addProfile(record.value, handle);
      if (!result.ok) {
        setNote('Cannot add @' + handle + ': ' + result.reason);
        return;
      }
      writeProfiles(result.book, record.revision).then(function (saved) {
        if (saved && input) input.value = '';
      });
    });
  }

  function onSelect(event) {
    var handle = event.target.value;
    if (!handle) return;

    readProfiles().then(function (record) {
      if (!record.ok) {
        setNote('Cannot switch: stored profiles are unreadable.');
        return;
      }
      var result = accounts.selectProfile(record.value, handle);
      if (!result.ok) {
        setNote('Cannot switch to @' + handle + ': ' + result.reason);
        return;
      }
      writeProfiles(result.book, record.revision);
    });
  }

  function onExport() {
    readProfiles().then(function (record) {
      if (!record.ok) {
        setNote('Cannot export: stored profiles are unreadable.');
        return;
      }
      var exported = accounts.exportProfileData(record.value);
      if (!exported.ok) {
        setNote('Cannot export: ' + exported.reason);
        return;
      }
      var blob = new Blob([JSON.stringify(exported.value, null, 2)], {
        type: 'application/json',
      });
      var url = URL.createObjectURL(blob);
      var link = document.createElement('a');
      link.href = url;
      link.download = 'queuebird-profiles.json';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(function () {
        URL.revokeObjectURL(url);
      }, 0);
      setNote('Exported ' + exported.value.profiles.length + ' profile(s).');
    });
  }

  function bindAccounts() {
    var addForm = document.querySelector('[data-profile-add]');
    if (addForm) addForm.addEventListener('submit', onAdd);

    var select = document.querySelector('[data-profile-select]');
    if (select) select.addEventListener('change', onSelect);

    var refreshButton = document.querySelector('[data-profile-refresh]');
    if (refreshButton) refreshButton.addEventListener('click', refresh);

    var exportButton = document.querySelector('[data-profile-export]');
    if (exportButton) exportButton.addEventListener('click', onExport);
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
    bindAccounts();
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
