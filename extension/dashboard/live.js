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
  var warmupModel = globalThis.QueuebirdWarmupModel;
  var publishModel = globalThis.QueuebirdPublishModel;
  var cleanupModel = globalThis.QueuebirdCleanupModel;
  if (!messages || !model) return;

  var HYDRATION_RETRY_MS = 250;
  var MAX_HYDRATION_RETRIES = 20;
  var hydrationRetries = 0;
  var retryTimer = null;
  var selectSignature = null;
  var warmupNoteUntil = 0;
  var publishProfile = null;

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
    if (!accounts) return null;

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

    return state;
  }

  function renderWarmup(snapshot, accountsState) {
    if (!warmupModel) return;

    var editor = document.querySelector('[data-warmup-days]');
    var active = accountsState && accountsState.active;
    var saveButton = document.querySelector('[data-warmup-save]');
    var csvButton = document.querySelector('[data-warmup-csv]');

    if (!active) {
      setWarmupText('[data-warmup="day"]', '-');
      setWarmupText('[data-warmup="level"]', '-');
      setWarmupText('[data-warmup="posts"]', '-');
      setWarmupText('[data-warmup="replies"]', '-');
      if (editor && editor.value === '') editor.value = '';
      if (saveButton) saveButton.disabled = true;
      if (csvButton) csvButton.disabled = true;
      showWarmupNote('Choose a profile to plan warm-up.');
      return;
    }

    var key = 'warmup:' + active.handle;
    var today = new Date().toISOString().slice(0, 10);
    var state = warmupModel.buildWarmupState({
      record: snapshot.entries[key],
      today: today,
      caps: active.limits,
      profile: { handle: active.handle },
    });

    if (editor && document.activeElement !== editor && editor.value !== state.text) {
      editor.value = state.text;
    }
    if (saveButton) saveButton.disabled = state.state === warmupModel.CORRUPT;
    if (csvButton) csvButton.disabled = state.state !== warmupModel.OK || !state.csv;

    if (state.state === warmupModel.CORRUPT) {
      setWarmupText('[data-warmup="day"]', '-');
      setWarmupText('[data-warmup="level"]', 'unreadable');
      setWarmupText('[data-warmup="posts"]', '-');
      setWarmupText('[data-warmup="replies"]', '-');
      showWarmupNote('Stored plan could not be read. It was left untouched.');
      return;
    }

    if (state.state === warmupModel.EMPTY) {
      setWarmupText('[data-warmup="day"]', '-');
      setWarmupText('[data-warmup="level"]', '-');
      setWarmupText('[data-warmup="posts"]', '-');
      setWarmupText('[data-warmup="replies"]', '-');
      showWarmupNote('No plan yet. Add one line per day and save.');
      return;
    }

    if (state.day === null) {
      setWarmupText('[data-warmup="day"]', 'outside plan');
      setWarmupText('[data-warmup="level"]', '-');
      setWarmupText('[data-warmup="posts"]', '-');
      setWarmupText('[data-warmup="replies"]', '-');
      showWarmupNote('Today is outside the plan window.');
      return;
    }

    var actions = state.status ? state.status.actions : null;
    setWarmupText('[data-warmup="day"]', 'Day ' + state.day + ' of ' + state.plan.days.length);
    setWarmupText('[data-warmup="level"]', state.status ? state.status.level : '-');
    setWarmupText('[data-warmup="posts"]', actions ? String(actions.posts.remaining) : '-');
    setWarmupText('[data-warmup="replies"]', actions ? String(actions.replies.remaining) : '-');
    if (state.status) {
      showWarmupNote(
        'Risk level ' + state.status.level + ' for @' + active.handle + '. Stored locally only.'
      );
    } else {
      showWarmupNote('Plan loaded.');
    }
  }

  function setWarmupText(selector, value) {
    setText(selector, value);
  }

  function publishText(selector, value) {
    var node = document.querySelector(selector);
    if (node) node.textContent = value;
  }

  function publishBadge(text, className) {
    var node = document.querySelector('[data-publish-badge]');
    if (!node) return;
    node.textContent = text;
    node.className = 'badge ' + className;
  }

  function clearPublishPreview(message) {
    publishBadge('not built', 'badge-preview');
    publishText('[data-publish-when]', 'no time');
    publishText('[data-publish-body]', 'Build a preview to see the exact payload.');
    publishText('[data-publish-linkout]', 'no link');
    if (message) setPublishNote(message);
  }

  function setPublishNote(text) {
    var node = document.getElementById('publish-note');
    if (node) node.textContent = text;
  }

  function renderPublish(accountsState) {
    if (!publishModel) return;

    var active = accountsState && accountsState.active;
    var handle = active ? active.handle : null;
    var button = document.querySelector('[data-publish-preview]');

    publishText('[data-publish-handle]', active ? '@' + active.handle : 'no profile');
    if (button) button.disabled = !active;

    if (handle !== publishProfile) {
      publishProfile = handle;
      clearPublishPreview(
        active ? 'Ready to preview for @' + active.handle + '.' : 'Choose a profile first.'
      );
    }
  }

  function publishReason(reason) {
    var known = {
      'invalid-at': 'Choose a date and time.',
      'invalid-link': 'The link must be an absolute http(s) URL.',
      'invalid-text': 'Add a caption.',
      'invalid-handle': 'The active profile has no valid handle.',
      'invalid-timezone': 'The active profile needs a timezone.',
      'invalid-input': 'The draft could not be read.',
      'invalid-dry-run': 'The draft could not be read.',
    };
    return known[reason] || 'Preview refused: ' + reason + '.';
  }

  function onPublishPreview() {
    if (!publishModel) return;
    var text = document.querySelector('[data-publish-text]');
    var link = document.querySelector('[data-publish-link]');
    var at = document.querySelector('[data-publish-at]');

    activeProfile().then(function (profile) {
      if (!profile) {
        setPublishNote('Choose a profile first.');
        return;
      }

      var state = publishModel.buildPublishState({
        text: text ? text.value : '',
        link: link ? link.value : '',
        at: at ? at.value : '',
        handle: profile.handle,
        timezone: profile.timezone,
      });

      if (state.state === publishModel.EMPTY) {
        clearPublishPreview('Enter a caption and a link to preview.');
        return;
      }
      if (!state.ok) {
        publishBadge('invalid', 'badge-unavailable');
        publishText('[data-publish-when]', 'no time');
        publishText('[data-publish-body]', 'No preview was built.');
        publishText('[data-publish-linkout]', 'no link');
        setPublishNote(publishReason(state.reason));
        return;
      }

      var preview = state.preview;
      publishBadge('preview', 'badge-preview');
      publishText('[data-publish-handle]', '@' + preview.handle);
      publishText(
        '[data-publish-when]',
        publishModel.formatWhen(preview) || state.atIso
      );
      publishText('[data-publish-body]', preview.text);
      publishText('[data-publish-linkout]', preview.link);
      setPublishNote('Preview built for @' + preview.handle + '. Nothing was posted.');
    });
  }

  function onPublishInput() {
    var badge = document.querySelector('[data-publish-badge]');
    if (!badge) return;
    if (badge.textContent === 'preview') {
      badge.textContent = 'stale';
      badge.className = 'badge badge-unknown';
      setPublishNote('The draft changed. Rebuild the preview.');
    }
  }

  function setCleanupNote(text) {
    var node = document.getElementById('cleanup-note');
    if (node) node.textContent = text;
  }

  function cleanupBadge(text, className) {
    var node = document.querySelector('[data-cleanup-badge]');
    if (!node) return;
    node.textContent = text;
    node.className = 'badge ' + className;
  }

  function setCleanupStat(name, value) {
    publishText('[data-cleanup="' + name + '"]', value);
  }

  function clearCleanupPreview(message) {
    cleanupBadge('not built', 'badge-preview');
    setCleanupStat('mode', '-');
    setCleanupStat('actions', '-');
    setCleanupStat('blocked', '-');
    setCleanupStat('next', '-');
    publishText('[data-cleanup-detail]', 'Paste a scan result to preview it.');
    if (message) setCleanupNote(message);
  }

  function cleanupReason(preview) {
    var line = preview.line === null ? '' : 'Line ' + preview.line + ': ';
    var known = {
      empty: 'Paste a scan result first.',
      'invalid-line': 'needs id,kind,proof-date.',
      'invalid-proof': 'the proof date is unreadable.',
      'invalid-kind': 'kind must be unlike, unbookmark or delete.',
      'invalid-id': 'the id is not valid.',
      'duplicate-id': 'the id appears twice.',
      'invalid-items': 'the plan has too many items (max 500).',
      'invalid-plan': 'the plan is not valid.',
      'invalid-input': 'the scan result could not be read.',
    };
    return line + (known[preview.reason] || 'refused: ' + preview.reason + '.');
  }

  function onCleanupPreview() {
    if (!cleanupModel) return;
    var editor = document.querySelector('[data-cleanup-text]');
    var preview = cleanupModel.previewScanText(editor ? editor.value : '');

    if (!preview.ok) {
      cleanupBadge('invalid', 'badge-unavailable');
      setCleanupStat('mode', '-');
      setCleanupStat('actions', '-');
      setCleanupStat('blocked', '-');
      setCleanupStat('next', '-');
      publishText('[data-cleanup-detail]', 'No preview was built.');
      setCleanupNote(cleanupReason(preview));
      return;
    }

    var blocked = preview.blocked
      .slice(0, 10)
      .map(function (item) {
        return item.id + ' (' + item.reason + ')';
      })
      .join(', ');
    var more = preview.blocked.length > 10 ? ' and ' + (preview.blocked.length - 10) + ' more' : '';

    cleanupBadge('dry run', 'badge-preview');
    setCleanupStat('mode', preview.mode);
    setCleanupStat('actions', String(preview.actions.length));
    setCleanupStat('blocked', String(preview.blocked.length));
    setCleanupStat(
      'next',
      preview.next ? preview.next.id + ' (' + preview.next.kind + ')' : 'none'
    );
    publishText(
      '[data-cleanup-detail]',
      preview.blocked.length > 0
        ? 'Blocked: ' + blocked + more + '. These are never actioned.'
        : 'No blocked items. Every item has a verified save proof.'
    );
    setCleanupNote(
      'Preview built: ' +
        preview.actions.length +
        ' actionable, ' +
        preview.blocked.length +
        ' blocked. Nothing was removed.'
    );
  }

  function onCleanupClear() {
    clearCleanupPreview('Preview cleared.');
  }

  function bindCleanup() {
    var form = document.querySelector('[data-cleanup-form]');
    if (form) {
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        onCleanupPreview();
      });
    }

    var previewButton = document.querySelector('[data-cleanup-preview]');
    if (previewButton) previewButton.addEventListener('click', onCleanupPreview);

    var clearButton = document.querySelector('[data-cleanup-clear]');
    if (clearButton) clearButton.addEventListener('click', onCleanupClear);
  }

  function bindPublish() {
    var form = document.querySelector('[data-publish-form]');
    if (form) {
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        onPublishPreview();
      });
    }

    var previewButton = document.querySelector('[data-publish-preview]');
    if (previewButton) previewButton.addEventListener('click', onPublishPreview);

    var clearButton = document.querySelector('[data-publish-clear]');
    if (clearButton) {
      clearButton.addEventListener('click', function () {
        clearPublishPreview('Preview cleared.');
      });
    }

    ['[data-publish-text]', '[data-publish-link]', '[data-publish-at]'].forEach(
      function (selector) {
        var node = document.querySelector(selector);
        if (node) node.addEventListener('input', onPublishInput);
      }
    );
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
        var accountsState = renderAccounts(snapshot);
        renderWarmup(snapshot, accountsState);
        renderPublish(accountsState);
      })
      .catch(function () {
        render(model.buildDashboardState({ ping: null, entries: {} }));
      });
  }

  function readProfiles() {
    return send({ type: messages.TYPES.READ, key: 'profiles' }).then(function (record) {
      if (record && record.ok === true) {
        return {
          ok: true,
          value: record.value,
          revision: record.revision,
          reason: 'ok',
          missing: false,
        };
      }
      // A fresh install has no record at all; that is not corruption.
      if (record && record.reason === 'missing') {
        return { ok: true, value: null, revision: 0, reason: 'missing', missing: true };
      }
      return { ok: false, value: null, revision: 0, reason: 'unreadable', missing: false };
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
      var result = accounts.addProfile(
        record.missing ? accounts.emptyBook() : record.value,
        handle
      );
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
      if (record.missing) {
        setNote('No profiles to switch.');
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
      if (record.missing) {
        setNote('No profiles to export.');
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

  function setWarmupNote(text) {
    warmupNoteUntil = Date.now() + 4000;
    var node = document.getElementById('warmup-note');
    if (node) node.textContent = text;
  }

  function showWarmupNote(text) {
    if (Date.now() < warmupNoteUntil) return;
    var node = document.getElementById('warmup-note');
    if (node) node.textContent = text;
  }

  function download(filename, text, type) {
    var blob = new Blob([text], { type: type });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 0);
  }

  function activeProfile() {
    return readProfiles().then(function (record) {
      if (!record.ok || record.missing) return null;
      var state = accounts.buildAccountsState({ entries: { profiles: record } });
      return state.active ? state.active : null;
    });
  }

  function onWarmupSave() {
    if (!warmupModel) return;
    var editor = document.querySelector('[data-warmup-days]');
    if (!editor) return;
    var text = editor.value;

    activeProfile().then(function (profile) {
      if (!profile) {
        setWarmupNote('Choose a profile first.');
        return;
      }

      var today = new Date().toISOString().slice(0, 10);
      var parsed = warmupModel.parsePlanText(text, today);
      if (!parsed.ok) {
        setWarmupNote('Not saved: one line per day as posts,replies,follows.');
        return;
      }

      var key = 'warmup:' + profile.handle;
      send({ type: messages.TYPES.READ, key: key }).then(function (record) {
        var missing = !record || record.reason === 'missing';
        if (!record || (record.ok !== true && !missing)) {
          setWarmupNote('Cannot save: stored plan is unreadable.');
          return;
        }
        var existing = record.ok === true ? record.value : null;
        var performed =
          existing && typeof existing === 'object' && existing.performed
            ? existing.performed
            : {};
        var value = warmupModel.toStorageValue(parsed.plan, performed);
        if (value === null) {
          setWarmupNote('Not saved: the plan is not valid.');
          return;
        }
        send({
          type: messages.TYPES.WRITE,
          key: key,
          value: value,
          expectedRevision: record.ok === true ? record.revision : 0,
        }).then(function (written) {
          if (written && written.ok === true) {
            setWarmupNote('Saved ' + parsed.plan.days.length + ' day(s) for @' + profile.handle + '.');
            refresh();
          } else {
            setWarmupNote('Not saved: ' + ((written && written.reason) || 'unknown error'));
          }
        });
      });
    });
  }

  function onWarmupCsv() {
    if (!warmupModel) return;
    activeProfile().then(function (profile) {
      if (!profile) {
        setWarmupNote('Choose a profile first.');
        return;
      }
      var key = 'warmup:' + profile.handle;
      send({ type: messages.TYPES.READ, key: key }).then(function (record) {
        if (!record || record.reason === 'missing') {
          setWarmupNote('No plan yet. Save one before exporting.');
          return;
        }
        if (record.ok !== true) {
          setWarmupNote('Cannot export: stored plan is unreadable.');
          return;
        }
        var today = new Date().toISOString().slice(0, 10);
        var state = warmupModel.buildWarmupState({
          record: record,
          today: today,
          caps: profile.limits,
          profile: { handle: profile.handle },
        });
        if (!state.ok || !state.csv) {
          setWarmupNote('Cannot export: ' + state.reason + '.');
          return;
        }
        download('queuebird-warmup-' + profile.handle + '.csv', state.csv, 'text/csv');
        setWarmupNote('Exported warm-up CSV for @' + profile.handle + '.');
      });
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

    var warmupSave = document.querySelector('[data-warmup-save]');
    if (warmupSave) warmupSave.addEventListener('click', onWarmupSave);

    var warmupCsv = document.querySelector('[data-warmup-csv]');
    if (warmupCsv) warmupCsv.addEventListener('click', onWarmupCsv);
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
    bindPublish();
    bindCleanup();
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
