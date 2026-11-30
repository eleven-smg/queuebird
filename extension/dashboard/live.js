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
  var planModel = globalThis.QueuebirdPlanModel;
  var settingsModel = globalThis.QueuebirdSettingsModel;
  var guardrails = globalThis.QueuebirdGuardrailsModel;
  var audit = globalThis.QueuebirdAuditModel;
  if (!messages || !model) return;

  var HYDRATION_RETRY_MS = 250;
  var MAX_HYDRATION_RETRIES = 20;
  var hydrationRetries = 0;
  var retryTimer = null;
  var selectSignature = null;
  var warmupNoteUntil = 0;
  var publishProfile = null;
  var planProfile = null;
  var profileEditHandle = null;
  var lastAccountsState = null;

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

  function setProfileEditNote(text) {
    var node = document.getElementById('profile-edit-note');
    if (node) node.textContent = text;
  }

  function renderProfileEdit(accountsState) {
    var form = document.querySelector('[data-profile-edit-form]');
    if (!form) return;

    var active = accountsState && accountsState.active;
    var blocked = !accountsState || accountsState.state === accounts.CORRUPT;
    var fields = form.querySelectorAll('input');
    Array.prototype.forEach.call(fields, function (field) {
      field.disabled = blocked || !active;
    });

    if (!active) {
      profileEditHandle = null;
      setProfileEditNote(
        blocked ? 'Stored profiles could not be read.' : 'Choose a profile to edit.'
      );
      return;
    }

    if (profileEditHandle === active.handle) return;
    profileEditHandle = active.handle;

    var timezone = document.querySelector('[data-profile-edit-timezone]');
    var posts = document.querySelector('[data-profile-edit-posts]');
    var replies = document.querySelector('[data-profile-edit-replies]');
    var follows = document.querySelector('[data-profile-edit-follows]');
    if (timezone) timezone.value = active.timezone;
    if (posts) posts.value = String(active.limits.posts);
    if (replies) replies.value = String(active.limits.replies);
    if (follows) follows.value = String(active.limits.follows);
    setProfileEditNote('Editing @' + active.handle + '.');
  }

  function onProfileSave(event) {
    event.preventDefault();
    activeProfile().then(function (profile) {
      if (!profile) {
        setProfileEditNote('Choose a profile first.');
        return;
      }

      readProfiles().then(function (record) {
        if (!record.ok || record.missing) {
          setProfileEditNote('Cannot save: stored profiles are unreadable.');
          return;
        }

        var timezone = document.querySelector('[data-profile-edit-timezone]');
        var posts = document.querySelector('[data-profile-edit-posts]');
        var replies = document.querySelector('[data-profile-edit-replies]');
        var follows = document.querySelector('[data-profile-edit-follows]');

        var result = accounts.updateProfile(record.value, profile.handle, {
          timezone: timezone ? timezone.value : '',
          limits: {
            posts: posts ? Number(posts.value) : NaN,
            replies: replies ? Number(replies.value) : NaN,
            follows: follows ? Number(follows.value) : NaN,
          },
        });

        if (!result.ok) {
          setProfileEditNote('Not saved: ' + result.reason + '.');
          return;
        }

        writeProfiles(result.book, record.revision).then(function (saved) {
          if (saved) {
            setProfileEditNote('Saved @' + profile.handle + '.');
            recordAudit('profile-edited', 'info', 'Edited @' + profile.handle, {
              handle: profile.handle,
            });
          }
        });
      });
    });
  }

  function setProfileImportNote(text) {
    var node = document.getElementById('profile-import-note');
    if (node) node.textContent = text;
  }

  function onProfileImport(event) {
    event.preventDefault();
    var textarea = document.querySelector('[data-profile-import-text]');
    var text = textarea ? textarea.value : '';

    readProfiles().then(function (record) {
      if (!record.ok) {
        setProfileImportNote('Cannot import: stored profiles are unreadable.');
        return;
      }

      var book = record.missing ? accounts.emptyBook() : record.value;
      var result = accounts.importProfileData(book, text);
      if (!result.ok) {
        var where =
          typeof result.index === 'number' ? ' at entry ' + (result.index + 1) : '';
        setProfileImportNote('Not imported' + where + ': ' + result.reason + '.');
        return;
      }

      writeProfiles(result.book, record.revision).then(function (saved) {
        if (saved) {
          if (textarea) textarea.value = '';
          setProfileImportNote('Imported ' + result.added + ' profile(s).');
          recordAudit(
            'profile-imported',
            'info',
            'Imported ' + result.added + ' profile(s)',
            { added: result.added }
          );
        }
      });
    });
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
      setWarmupText('[data-warmup="follows"]', '-');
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
      setWarmupText('[data-warmup="follows"]', '-');
      showWarmupNote('Stored plan could not be read. It was left untouched.');
      return;
    }

    if (state.state === warmupModel.EMPTY) {
      setWarmupText('[data-warmup="day"]', '-');
      setWarmupText('[data-warmup="level"]', '-');
      setWarmupText('[data-warmup="posts"]', '-');
      setWarmupText('[data-warmup="replies"]', '-');
      setWarmupText('[data-warmup="follows"]', '-');
      showWarmupNote('No plan yet. Add one line per day and save.');
      return;
    }

    if (state.day === null) {
      setWarmupText('[data-warmup="day"]', 'outside plan');
      setWarmupText('[data-warmup="level"]', '-');
      setWarmupText('[data-warmup="posts"]', '-');
      setWarmupText('[data-warmup="replies"]', '-');
      setWarmupText('[data-warmup="follows"]', '-');
      showWarmupNote('Today is outside the plan window.');
      return;
    }

    var actions = state.status ? state.status.actions : null;
    setWarmupText('[data-warmup="day"]', 'Day ' + state.day + ' of ' + state.plan.days.length);
    setWarmupText('[data-warmup="level"]', state.status ? state.status.level : '-');
    setWarmupText('[data-warmup="posts"]', actions ? String(actions.posts.remaining) : '-');
    setWarmupText('[data-warmup="replies"]', actions ? String(actions.replies.remaining) : '-');
    setWarmupText('[data-warmup="follows"]', actions ? String(actions.follows.remaining) : '-');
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

  function renderPublishIdentity(accountsState) {
    var node = document.getElementById('publish-identity');
    if (!node) return;

    var input = document.querySelector('[data-publish-identity]');
    var detected = input ? input.value.trim() : '';
    var active = accountsState && accountsState.active;

    if (!active) {
      node.textContent = 'Identity: no active profile.';
      return;
    }
    if (detected.length === 0) {
      node.textContent =
        'Identity: enter the handle shown on the X tab to check it.';
      return;
    }

    var guard = accounts.checkIdentity(active, detected);
    if (guard.ok) {
      node.textContent = 'Identity: confirmed @' + active.handle + '.';
      return;
    }
    node.textContent =
      'Identity: blocked (' + guard.reason + '). Publishing would be refused.';
  }

  function renderPublish(accountsState) {
    lastAccountsState = accountsState || null;
    renderPublishIdentity(accountsState);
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

  function setPlanNote(text) {
    var node = document.getElementById('plan-note');
    if (node) node.textContent = text;
  }

  function planBadge(text, className) {
    var node = document.querySelector('[data-plan-badge]');
    if (!node) return;
    node.textContent = text;
    node.className = 'badge ' + className;
  }

  function setPlanStat(name, value) {
    publishText('[data-plan="' + name + '"]', value);
  }

  function clearPlanRows(message) {
    var body = document.querySelector('[data-plan-rows]');
    if (!body) return;
    while (body.firstChild) body.removeChild(body.firstChild);
    var row = document.createElement('tr');
    var cell = document.createElement('td');
    cell.colSpan = 3;
    cell.textContent = message;
    row.appendChild(cell);
    body.appendChild(row);
  }

  function clearPlanPreview(message) {
    planBadge('not built', 'badge-preview');
    setPlanStat('slots', '-');
    setPlanStat('days', '-');
    setPlanStat('skipped', '-');
    setPlanStat('conflicts', '-');
    clearPlanRows('Build a preview to see the slots.');
    publishText('[data-plan-detail]', 'Paste status ids to preview the schedule.');
    if (message) setPlanNote(message);
  }

  function planReason(state) {
    var line = state.line === null ? '' : 'Line ' + state.line + ': ';
    var known = {
      empty: 'Paste at least one status id.',
      'invalid-line': 'use one status id per line, with an optional availability.',
      'invalid-id': 'the status id must be digits only.',
      'invalid-availability': 'the second value must be available or unavailable.',
      'invalid-settings': 'check the timing fields.',
      'invalid-now': 'the clock could not be read.',
      'invalid-input': 'the items could not be read.',
    };
    var field = {
      timezone: 'The timezone is not a valid IANA zone.',
      dailyCap: 'The daily cap must be a whole number of at least 1.',
      spacingMinutes: 'The gap must be a whole number of at least 1.',
      windowStart: 'The window needs a start and an end, with the start before the end.',
      windowEnd: 'The window needs a start and an end, with the start before the end.',
      now: 'The clock could not be read.',
    };
    if (state.reason === 'invalid-settings' && field[state.field]) return field[state.field];
    return line + (known[state.reason] || 'refused: ' + state.reason + '.');
  }

  function onPlanBuild() {
    if (!planModel) return;
    var items = document.querySelector('[data-plan-items]');
    var start = document.querySelector('[data-plan-start]');
    var end = document.querySelector('[data-plan-end]');
    var gap = document.querySelector('[data-plan-gap]');
    var cap = document.querySelector('[data-plan-cap]');
    var timezone = document.querySelector('[data-plan-timezone]');

    var state = planModel.buildPlanState({
      text: items ? items.value : '',
      now: Date.now(),
      settings: {
        timezone: timezone ? timezone.value : '',
        dailyCap: cap ? Number(cap.value) : NaN,
        spacingMinutes: gap ? Number(gap.value) : NaN,
        windowStart: start ? start.value : '',
        windowEnd: end ? end.value : '',
      },
      reservations: [],
    });

    if (!state.ok) {
      planBadge('invalid', 'badge-unavailable');
      setPlanStat('slots', '-');
      setPlanStat('days', '-');
      setPlanStat('skipped', '-');
      setPlanStat('conflicts', '-');
      clearPlanRows('No preview was built.');
      publishText('[data-plan-detail]', 'The plan was refused.');
      setPlanNote(planReason(state));
      return;
    }

    var slots = state.slots;
    var shown = slots.slice(0, 20);
    var body = document.querySelector('[data-plan-rows]');
    if (body) {
      while (body.firstChild) body.removeChild(body.firstChild);
      shown.forEach(function (slot) {
        var row = document.createElement('tr');
        [slot.day, slot.time, slot.statusId].forEach(function (value) {
          var cell = document.createElement('td');
          cell.textContent = value;
          row.appendChild(cell);
        });
        body.appendChild(row);
      });
    }

    var detail = [];
    if (slots.length === 0) {
      detail.push('No slot was available. Nothing was scheduled.');
    } else {
      detail.push(
        'First slot ' + slots[0].day + ' at ' + slots[0].time + ' in ' + state.timezone + '.'
      );
      if (slots.length > shown.length) {
        detail.push('Showing the first ' + shown.length + ' of ' + slots.length + '.');
      }
    }
    if (state.skipped.length > 0) {
      detail.push(state.skipped.length + ' skipped as unavailable.');
    }
    if (state.conflicts.length > 0) {
      detail.push(
        state.conflicts.length +
          ' refused: ' +
          state.conflicts
            .slice(0, 5)
            .map(function (entry) {
              return (entry.statusId || 'unknown') + ' (' + entry.reason + ')';
            })
            .join(', ') +
          (state.conflicts.length > 5 ? ' and more' : '') +
          '.'
      );
    }

    planBadge(slots.length > 0 ? 'preview' : 'empty', slots.length > 0 ? 'badge-preview' : 'badge-unknown');
    setPlanStat('slots', String(state.summary.slots));
    setPlanStat('days', String(state.summary.days));
    setPlanStat('skipped', String(state.summary.skipped));
    setPlanStat('conflicts', String(state.summary.conflicts));
    publishText('[data-plan-detail]', detail.join(' '));
    setPlanNote(
      'Preview built: ' +
        state.summary.slots +
        ' slots across ' +
        state.summary.days +
        ' days. Nothing was scheduled.'
    );
  }

  function onPlanClear() {
    clearPlanPreview('Preview cleared.');
  }

  function renderPlan(accountsState) {
    if (!planModel) return;

    var active = accountsState && accountsState.active;
    var handle = active ? active.handle : null;
    var button = document.querySelector('[data-plan-build]');

    if (button) button.disabled = !active;

    if (handle !== planProfile) {
      planProfile = handle;
      var timezone = document.querySelector('[data-plan-timezone]');
      if (timezone) timezone.value = active ? active.timezone : 'UTC';
      clearPlanPreview(
        active ? 'Ready to preview for @' + active.handle + '.' : 'Choose a profile first.'
      );
    }
  }

  function bindPlan() {
    var form = document.querySelector('[data-plan-form]');
    if (form) {
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        onPlanBuild();
      });
    }

    var buildButton = document.querySelector('[data-plan-build]');
    if (buildButton) buildButton.addEventListener('click', onPlanBuild);

    var clearButton = document.querySelector('[data-plan-clear]');
    if (clearButton) clearButton.addEventListener('click', onPlanClear);

    var preset = document.querySelector('[data-plan-preset]');
    if (preset) {
      preset.addEventListener('change', function () {
        var start = document.querySelector('[data-plan-start]');
        var end = document.querySelector('[data-plan-end]');
        if (preset.value === 'evening') {
          if (start) start.value = '18:30';
          if (end) end.value = '23:00';
        } else if (preset.value === 'morning') {
          if (start) start.value = '08:00';
          if (end) end.value = '12:00';
        }
      });
    }

    function markStale() {
      var badge = document.querySelector('[data-plan-badge]');
      if (badge && badge.textContent === 'preview') {
        badge.textContent = 'stale';
        badge.className = 'badge badge-unknown';
        setPlanNote('The settings changed. Rebuild the preview.');
      }
    }

    ['[data-plan-items]', '[data-plan-start]', '[data-plan-end]', '[data-plan-gap]', '[data-plan-cap]', '[data-plan-timezone]', '[data-plan-preset]'].forEach(
      function (selector) {
        var node = document.querySelector(selector);
        if (node) {
          node.addEventListener('input', markStale);
          node.addEventListener('change', markStale);
        }
      }
    );
  }

  function setSettingsNote(text) {
    var node = document.getElementById('settings-note');
    if (node) node.textContent = text;
  }

  function renderSettings(snapshot, accountsState) {
    if (!settingsModel) return;

    var state = settingsModel.buildSettingsState({
      ping: snapshot.ping,
      entries: snapshot.entries,
      accounts: accountsState,
    });

    setText('[data-settings="version"]', state.version);
    setText('[data-settings="channel"]', state.channel);
    setText('[data-settings="keys"]', String(state.keys));
    setText('[data-settings="dry-run"]', state.dryRun);
    setText('[data-settings="profile"]', state.profile);
    setText('[data-settings="timezone"]', state.timezone);
  }

  function onSettingsDiagnostics() {
    if (!settingsModel) return;

    collect().then(function (snapshot) {
      var accountsState = accounts ? accounts.buildAccountsState(snapshot) : null;
      var active = accountsState && accountsState.active ? accountsState.active : null;
      var state = settingsModel.buildSettingsState({
        ping: snapshot.ping,
        entries: snapshot.entries,
        accounts: accountsState,
      });

      var logEntry = snapshot.entries ? snapshot.entries.log : null;
      var result = settingsModel.buildDiagnostics({
        now: Date.now(),
        version: state.version,
        connected: state.connected,
        hydrated: state.hydrated,
        keys: Object.keys(snapshot.entries),
        profileCount: state.profileCount,
        activeHandle: active ? active.handle : null,
        log: logEntry && logEntry.value ? logEntry.value : null,
      });

      if (!result.ok) {
        setSettingsNote('Diagnostics could not be built.');
        return;
      }

      download(
        'queuebird-diagnostics.json',
        JSON.stringify(result.bundle, null, 2),
        'application/json'
      );
      setSettingsNote(
        'Diagnostics downloaded for version ' +
          state.version +
          '. Stored values were not included.'
      );
    });
  }

  function setBackupNote(text) {
    var node = document.querySelector('[data-backup-note]');
    if (node) node.textContent = text;
  }

  function onSettingsBackup() {
    if (!settingsModel) return;

    collect().then(function (snapshot) {
      var result = settingsModel.buildBackup({
        now: Date.now(),
        entries: snapshot.entries,
      });
      if (!result.ok) {
        setBackupNote('Backup could not be built.');
        return;
      }

      download(
        'queuebird-backup.json',
        JSON.stringify(result.bundle, null, 2),
        'application/json'
      );
      setBackupNote(
        'Backup downloaded with ' +
          result.bundle.entries.length +
          ' record(s). Keep it private; it contains stored values.'
      );
    });
  }

  function onSettingsRestore() {
    if (!settingsModel) return;

    var textarea = document.querySelector('[data-backup-text]');
    var parsed = settingsModel.parseBackup(textarea ? textarea.value : '');
    if (!parsed.ok) {
      setBackupNote(
        'Not restored: ' +
          parsed.reason +
          (parsed.index === null || parsed.index === undefined
            ? ''
            : ' at entry ' + parsed.index) +
          '.'
      );
      return;
    }

    collect().then(function (snapshot) {
      var plan = settingsModel.planRestore(snapshot.entries, parsed.entries);
      if (!plan.ok) {
        setBackupNote('Not restored: ' + plan.reason + '.');
        return;
      }

      var writes = plan.additions.concat(plan.overwrites);
      var done = 0;
      var failed = null;
      var chain = Promise.resolve();

      writes.forEach(function (entry) {
        chain = chain.then(function () {
          if (failed) return;
          return send({
            type: messages.TYPES.WRITE,
            key: entry.key,
            value: entry.value,
            expectedRevision: entry.expectedRevision,
          }).then(function (written) {
            if (written && written.ok === true) {
              done += 1;
            } else {
              failed =
                entry.key + ' (' + ((written && written.reason) || 'unknown error') + ')';
            }
          });
        });
      });

      return chain.then(function () {
        if (failed) {
          setBackupNote(
            'Restored ' +
              done +
              ' of ' +
              writes.length +
              ' record(s); stopped at ' +
              failed +
              '.'
          );
          refresh();
          return;
        }
        if (textarea) textarea.value = '';
        setBackupNote('Restored ' + done + ' record(s).');
        recordAudit('backup-restored', 'info', 'Restored ' + done + ' record(s)', {
          count: done,
        });
        refresh();
      });
    });
  }

  function renderAudit(snapshot) {
    if (!audit) return;
    var list = document.querySelector('[data-audit-list]');
    var note = document.querySelector('[data-audit-note]');
    if (!list) return;

    var state = audit.buildAuditState(
      snapshot && snapshot.entries ? snapshot.entries.log : null
    );

    while (list.firstChild) list.removeChild(list.firstChild);

    if (!state.ok) {
      var bad = document.createElement('li');
      bad.textContent = 'Stored activity could not be read.';
      list.appendChild(bad);
      if (note) note.textContent = 'Stored activity could not be read; it was left untouched.';
      return;
    }

    if (state.entries.length === 0) {
      var empty = document.createElement('li');
      empty.textContent = 'No activity yet.';
      list.appendChild(empty);
      if (note) note.textContent = '';
      return;
    }

    state.entries.forEach(function (entry) {
      var item = document.createElement('li');
      var time = audit.formatAt(entry);
      item.textContent = (time ? time + ' · ' : '') + entry.message;
      list.appendChild(item);
    });

    if (note) {
      note.textContent =
        state.total +
        (state.total === 1 ? ' entry' : ' entries') +
        (state.dropped ? ', ' + state.dropped + ' dropped' : '') +
        '.';
    }
  }

  function onAuditClear() {
    if (!audit) return;
    send({ type: messages.TYPES.READ, key: 'log' }).then(function (record) {
      var current = record && record.ok === true ? record.value : null;
      var revision = record && record.ok === true ? record.revision : 0;
      if (record && record.ok !== true && record.reason !== 'missing') {
        var note = document.querySelector('[data-audit-note]');
        if (note) note.textContent = 'Cannot clear: stored activity is unreadable.';
        return;
      }
      var result = audit.clearAudit(current);
      if (!result.ok) return;
      send({
        type: messages.TYPES.WRITE,
        key: 'log',
        value: result.log,
        expectedRevision: revision,
      }).then(function (written) {
        var node = document.querySelector('[data-audit-note]');
        if (node) {
          node.textContent =
            written && written.ok === true ? 'Activity cleared.' : 'Cannot clear right now.';
        }
        refresh();
      });
    });
  }

  function bindSettings() {
    var button = document.querySelector('[data-settings-diagnostics]');
    if (button) button.addEventListener('click', onSettingsDiagnostics);

    var clear = document.querySelector('[data-audit-clear]');
    if (clear) clear.addEventListener('click', onAuditClear);

    var backup = document.querySelector('[data-backup-download]');
    if (backup) backup.addEventListener('click', onSettingsBackup);

    var restore = document.querySelector('[data-backup-restore]');
    if (restore) restore.addEventListener('click', onSettingsRestore);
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
        renderProfileEdit(accountsState);
        renderWarmup(snapshot, accountsState);
        renderPublish(accountsState);
        renderPlan(accountsState);
        renderSettings(snapshot, accountsState);
        renderGuardrails();
        renderAudit(snapshot);
      })
      .catch(function () {
        render(model.buildDashboardState({ ping: null, entries: {} }));
      });
  }

  /**
   * Best-effort local audit append. A failure is ignored so logging can never
   * break the action the user asked for.
   */
  function recordAudit(type, level, message, data) {
    if (!audit) return Promise.resolve();
    return send({ type: messages.TYPES.READ, key: 'log' })
      .then(function (record) {
        var current = record && record.ok === true ? record.value : null;
        var revision = record && record.ok === true ? record.revision : 0;
        var result = audit.appendAudit(current, {
          at: Date.now(),
          type: type,
          level: level,
          message: message,
          data: data,
        });
        if (!result.ok) return null;
        return send({
          type: messages.TYPES.WRITE,
          key: 'log',
          value: result.log,
          expectedRevision: revision,
        });
      })
      .catch(function () {
        return null;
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
        if (saved) {
          recordAudit('profile-added', 'info', 'Added @' + handle, { handle: handle });
        }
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
      writeProfiles(result.book, record.revision).then(function (saved) {
        if (saved) {
          recordAudit('profile-selected', 'info', 'Selected @' + handle, {
            handle: handle,
          });
        }
      });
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
            recordAudit(
              'warmup-saved',
              'info',
              'Saved warm-up plan for @' + profile.handle,
              { days: parsed.plan.days.length }
            );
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

  function onWarmupRecord(action) {
    if (!warmupModel) return;
    activeProfile().then(function (profile) {
      if (!profile) {
        setWarmupNote('Choose a profile first.');
        return;
      }
      var key = 'warmup:' + profile.handle;
      send({ type: messages.TYPES.READ, key: key }).then(function (record) {
        if (!record || record.reason === 'missing') {
          setWarmupNote('Save a plan before recording activity.');
          return;
        }
        if (record.ok !== true) {
          setWarmupNote('Cannot record: stored plan is unreadable.');
          return;
        }
        var result = warmupModel.recordPerformed(record.value, action, 1, profile.limits);
        if (!result.ok) {
          setWarmupNote(
            result.reason === 'no-plan'
              ? 'Save a plan before recording activity.'
              : 'Not recorded: ' + result.reason
          );
          return;
        }
        send({
          type: messages.TYPES.WRITE,
          key: key,
          value: result.value,
          expectedRevision: record.revision,
        }).then(function (written) {
          if (written && written.ok === true) {
            var noun = action === 'replies' ? 'reply' : action === 'follows' ? 'follow' : 'post';
            setWarmupNote(
              'Recorded 1 ' +
                noun +
                ' for @' +
                profile.handle +
                (result.overCap
                  ? '. This is over the configured cap; nothing was blocked.'
                  : '.') +
                ' Stored locally.'
            );
            recordAudit(
              'activity-recorded',
              result.overCap ? 'warn' : 'info',
              'Recorded 1 ' + noun + ' for @' + profile.handle,
              { action: action, overCap: result.overCap }
            );
            refresh();
          } else {
            setWarmupNote('Not recorded: ' + ((written && written.reason) || 'unknown error'));
          }
        });
      });
    });
  }

  function setGuardrailsNote(text) {
    var node = document.getElementById('guardrails-note');
    if (node) node.textContent = text;
  }

  function setGuardrailsBreaker(breaker) {
    var node = document.querySelector('[data-guardrails="breaker"]');
    if (!node) return;
    var text = breaker.state;
    if (breaker.state === 'open' && breaker.retryAt) {
      text += ' until ' + new Date(breaker.retryAt).toLocaleTimeString();
    }
    node.textContent = text;
  }

  function renderGuardrailRows(policy) {
    var body = document.querySelector('[data-guardrails-rows]');
    if (!body) return;
    while (body.firstChild) body.removeChild(body.firstChild);

    policy.forEach(function (row) {
      var tr = document.createElement('tr');
      var values = [
        row.action,
        guardrails.formatLimit(row.perDay),
        guardrails.formatLimit(row.perRun),
        guardrails.formatLimit(row.hardCeiling),
        guardrails.formatSpacing(row.minSpacingMs),
      ];
      values.forEach(function (value, index) {
        var cell = document.createElement(index === 0 ? 'th' : 'td');
        if (index === 0) cell.setAttribute('scope', 'row');
        cell.textContent = value;
        tr.appendChild(cell);
      });
      body.appendChild(tr);
    });
  }

  function renderGuardrails() {
    if (!guardrails) return;
    var state = guardrails.buildGuardrailsState({});
    if (!state.ok) {
      setGuardrailsNote('Cannot read guardrails: ' + state.reason + '.');
      return;
    }
    renderGuardrailRows(state.policy);
    setGuardrailsBreaker(state.breaker);
  }

  function onGuardrailsCheck(event) {
    event.preventDefault();
    if (!guardrails) return;

    var actionNode = document.querySelector('[data-guardrails-action]');
    var dayNode = document.querySelector('[data-guardrails-day]');
    var runNode = document.querySelector('[data-guardrails-run]');
    var lastNode = document.querySelector('[data-guardrails-last]');
    var failuresNode = document.querySelector('[data-guardrails-failures]');

    var now = Date.now();
    var lastText = lastNode ? lastNode.value.trim() : '';
    var lastAt =
      lastText === '' ? undefined : now - Number(lastText) * 60 * 1000;

    var state = guardrails.buildGuardrailsState({
      action: actionNode ? actionNode.value : 'posts',
      usage: {
        day: dayNode ? Number(dayNode.value) : 0,
        run: runNode ? Number(runNode.value) : 0,
      },
      lastAt: lastAt,
      failures: failuresNode ? Number(failuresNode.value) : 0,
      now: now,
    });

    if (!state.ok) {
      setGuardrailsNote('Cannot check: ' + state.reason + '.');
      return;
    }

    renderGuardrailRows(state.policy);
    setGuardrailsBreaker(state.breaker);

    var check = state.check;
    if (!check) {
      setGuardrailsNote('Choose an action to check.');
      return;
    }
    if (check.decision === 'allow') {
      setGuardrailsNote(
        'Allowed. Remaining today: ' +
          guardrails.formatLimit(check.remaining.day) +
          ', this run: ' +
          guardrails.formatLimit(check.remaining.run) +
          '.'
      );
      return;
    }

    var retry =
      typeof check.retryAt === 'number'
        ? ' Retry after ' + new Date(check.retryAt).toLocaleTimeString() + '.'
        : '';
    setGuardrailsNote('Denied: ' + check.reason + '.' + retry);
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

    var recordButtons = document.querySelectorAll('[data-warmup-record]');
    Array.prototype.forEach.call(recordButtons, function (button) {
      button.addEventListener('click', function () {
        onWarmupRecord(button.getAttribute('data-warmup-record'));
      });
    });

    var editForm = document.querySelector('[data-profile-edit-form]');
    if (editForm) editForm.addEventListener('submit', onProfileSave);

    var importForm = document.querySelector('[data-profile-import-form]');
    if (importForm) importForm.addEventListener('submit', onProfileImport);

    var guardrailsForm = document.querySelector('[data-guardrails-check]');
    if (guardrailsForm) guardrailsForm.addEventListener('submit', onGuardrailsCheck);

    var identityInput = document.querySelector('[data-publish-identity]');
    if (identityInput) {
      identityInput.addEventListener('input', function () {
        renderPublishIdentity(lastAccountsState);
      });
    }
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
    bindPlan();
    bindSettings();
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
