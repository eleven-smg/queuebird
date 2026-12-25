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
  var libraryModel = globalThis.QueuebirdLibraryModel;
  var photoPoolModel = globalThis.QueuebirdPhotoPoolModel;
  var photoPool = globalThis.QueuebirdCore && globalThis.QueuebirdCore['photo-pool'];
  var captionModel = globalThis.QueuebirdCaptionModel;
  var captionCore = globalThis.QueuebirdCore && globalThis.QueuebirdCore['caption-pool'];
  var likeModel = globalThis.QueuebirdLikeModel;
  var communitiesModel = globalThis.QueuebirdCommunitiesModel;
  var communityCore = globalThis.QueuebirdCore && globalThis.QueuebirdCore['communities'];
  var dmModel = globalThis.QueuebirdDMBotModel;
  var dmRulesCore = globalThis.QueuebirdCore && globalThis.QueuebirdCore['dm-rules'];
  var dmReplyCore = globalThis.QueuebirdCore && globalThis.QueuebirdCore['dm-reply'];
  var analyticsModel = globalThis.QueuebirdAnalyticsModel;
  var analyticsCore = globalThis.QueuebirdCore && globalThis.QueuebirdCore['analytics'];
  var proxyCore = globalThis.QueuebirdCore && globalThis.QueuebirdCore['proxy'];
  var sourceList = globalThis.QueuebirdCore && globalThis.QueuebirdCore['source-list'];
  var generalQueueModel = globalThis.QueuebirdGeneralQueueModel;
  var generalQueueCore = globalThis.QueuebirdCore && globalThis.QueuebirdCore['general-queue'];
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
  var dmEditingId = null;
  var dmLimitsHandle = null;
  var lastDMPlan = null;
  var analyticsThresholdHandle = null;
  var analyticsNoteHandle = null;
  var lastAccountsState = null;
  var lastLibraryState = null;
  var captionsLoadedHandle = null;
  var libraryFilter = { availability: 'all', media: 'all', used: 'all', query: '' };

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

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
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

  // The extension manifest version, readable in the dashboard page itself so
  // the Settings workspace can always show the true build version even before
  // the worker answers a ping. Falls back to '-' when chrome is unavailable
  // (non-extension contexts such as unit tests).
  function manifestVersion() {
    try {
      if (
        typeof chrome !== 'undefined' &&
        chrome.runtime &&
        typeof chrome.runtime.getManifest === 'function'
      ) {
        var version = chrome.runtime.getManifest().version;
        return typeof version === 'string' && version ? version : '-';
      }
    } catch (error) {
      void error;
    }
    return '-';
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
    // manual reload. On a cold start the first ping can also arrive before the
    // worker is listening; retry connection and hydration briefly, then stop
    // so a stuck worker cannot spin.
    if (state.connected && state.hydrated) {
      hydrationRetries = 0;
    } else if (hydrationRetries < MAX_HYDRATION_RETRIES) {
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
    var fields = form.querySelectorAll('input, select');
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
    var proxyType = document.querySelector('[data-profile-edit-proxy-type]');
    var proxyHost = document.querySelector('[data-profile-edit-proxy-host]');
    var proxyPort = document.querySelector('[data-profile-edit-proxy-port]');
    if (timezone) timezone.value = active.timezone;
    if (posts) posts.value = String(active.limits.posts);
    if (replies) replies.value = String(active.limits.replies);
    if (follows) follows.value = String(active.limits.follows);
    if (proxyType) proxyType.value = active.proxy ? active.proxy.type : '';
    if (proxyHost) proxyHost.value = active.proxy ? active.proxy.host : '';
    if (proxyPort) proxyPort.value = active.proxy ? String(active.proxy.port) : '';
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
        var proxyType = document.querySelector('[data-profile-edit-proxy-type]');
        var proxyHost = document.querySelector('[data-profile-edit-proxy-host]');
        var proxyPort = document.querySelector('[data-profile-edit-proxy-port]');

        var proxyTypeValue = proxyType ? proxyType.value : '';
        var proxy;
        if (proxyTypeValue === '') {
          proxy = null;
        } else {
          proxy = {
            type: proxyTypeValue,
            host: proxyHost ? proxyHost.value.trim() : '',
            port: Number(proxyPort ? proxyPort.value : NaN),
          };
        }

        var result = accounts.updateProfile(record.value, profile.handle, {
          timezone: timezone ? timezone.value : '',
          limits: {
            posts: posts ? Number(posts.value) : NaN,
            replies: replies ? Number(replies.value) : NaN,
            follows: follows ? Number(follows.value) : NaN,
          },
          proxy: proxy,
        });

        if (!result.ok) {
          setProfileEditNote(
            result.reason === 'invalid-proxy'
              ? 'Not saved: the proxy needs a host (hostname or IP, no scheme, no credentials) and a port from 1 to 65535.'
              : 'Not saved: ' + result.reason + '.'
          );
          return;
        }

        writeProfiles(result.book, record.revision).then(function (saved) {
          if (saved) {
            setProfileEditNote(
              'Saved @' + profile.handle + '. ' +
                (proxyTypeValue === ''
                  ? 'Proxy: direct.'
                  : 'Proxy: ' + proxyTypeValue + ' ' + (proxyHost ? proxyHost.value.trim() : '') + ':' + (proxyPort ? proxyPort.value : '') + '.')
            );
            recordAudit('profile-edited', 'info', 'Edited @' + profile.handle, {
              handle: profile.handle,
              proxy: proxyTypeValue === '' ? 'direct' : proxyTypeValue + ':' + (proxyPort ? proxyPort.value : ''),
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

  function detectedIdentity() {
    var input = document.querySelector('[data-publish-identity]');
    return input ? input.value.trim() : '';
  }

  function identityBlockText(reason) {
    var known = {
      'no-profile': 'Choose a profile first.',
      'identity-unconfirmed': 'Enter the handle shown on the X tab before acting.',
      'identity-mismatch': 'The X tab shows a different account. Confirm it before acting.',
      'profile-unknown': 'The active profile status is unknown. Confirm it first.',
      'invalid-input': 'The profile could not be read.',
    };
    return known[reason] || 'Identity is not confirmed (' + reason + ').';
  }

  /*
   * Brand proxy guard.
   *
   * A profile may carry an optional proxy ({type, host, port}); the model is
   * one Chrome instance per brand, each launched with its own
   * `--user-data-dir` and `--proxy-server`. The extension cannot change the
   * browser proxy per account, so before every live action the browser's
   * effective proxy (read with the `proxy` permission) is compared with the
   * profile's record and a mismatch or an unprovable state blocks the action.
   * The parsed browser state is cached between actions and re-read on every
   * dashboard refresh and whenever Chrome reports a settings change; the gate
   * itself stays synchronous like the identity gate.
   */

  var browserProxyState = null;

  function refreshBrowserProxy() {
    if (!proxyCore) return;
    try {
      if (
        typeof chrome === 'undefined' ||
        !chrome.proxy ||
        !chrome.proxy.settings ||
        typeof chrome.proxy.settings.get !== 'function'
      ) {
        browserProxyState = { ok: false, mode: 'unknown', proxy: null, reason: 'proxy-unsupported' };
        return;
      }
      chrome.proxy.settings.get({}, function (details) {
        void chrome.runtime.lastError;
        browserProxyState = proxyCore.browserProxy(details || null);
        renderProxyLine();
      });
    } catch (_) {
      browserProxyState = { ok: false, mode: 'unknown', proxy: null, reason: 'proxy-unsupported' };
    }
  }

  function bindProxyWatcher() {
    try {
      if (
        typeof chrome !== 'undefined' &&
        chrome.proxy &&
        chrome.proxy.settings &&
        chrome.proxy.settings.onChange &&
        typeof chrome.proxy.settings.onChange.addListener === 'function'
      ) {
        chrome.proxy.settings.onChange.addListener(function () {
          refreshBrowserProxy();
        });
      }
    } catch (_) {
      // refresh() re-reads the proxy on every pass, so a missing event is fine.
    }
  }

  function proxyGate(profile) {
    if (!proxyCore) {
      return profile && profile.proxy
        ? { ok: false, decision: 'block', reason: 'proxy-unknown' }
        : { ok: true, decision: 'allow', reason: 'no-proxy-required' };
    }
    return proxyCore.proxyGate({
      profileProxy: profile ? profile.proxy || null : null,
      browser: browserProxyState,
    });
  }

  function proxyBlockText(reason) {
    var known = {
      'proxy-mismatch':
        "The browser is not on this profile's proxy. Launch this brand's Chrome with its own --proxy-server (see Accounts → Brand proxy), then reload this dashboard.",
      'proxy-unverified':
        "The browser's proxy could not be proven for this profile. Set the brand's Chrome proxy with --proxy-server and reload the dashboard.",
      'proxy-unknown':
        'The browser proxy could not be read. Reload the dashboard so the proxy check can run.',
      'proxy-unsupported':
        'This browser does not expose proxy settings to Queuebird. Live actions stay blocked while this profile has a proxy configured.',
    };
    return known[reason] || 'The proxy check blocked this action (' + reason + ').';
  }

  function renderProxyLine() {
    var active = lastAccountsState && lastAccountsState.active ? lastAccountsState.active : null;
    var configured = active ? active.proxy || null : null;
    var label;
    if (!active) {
      label = '-';
    } else if (proxyCore) {
      label = proxyCore.formatProxy(configured);
    } else {
      label = configured ? 'configured' : 'direct';
    }
    setText('[data-profile="proxy"]', label);
    setText(
      '[data-profile="browser-proxy"]',
      proxyCore && browserProxyState ? proxyCore.formatBrowser(browserProxyState) : 'unreadable'
    );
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
    refreshLiveButton();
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

      var guard = accounts.identityGate({ active: profile }, detectedIdentity());
      if (!guard.ok) {
        publishBadge('blocked', 'badge-unavailable');
        publishText('[data-publish-when]', 'no time');
        publishText(
          '[data-publish-body]',
          'Publishing is blocked until the account is confirmed.'
        );
        publishText('[data-publish-linkout]', 'no link');
        setPublishNote(identityBlockText(guard.reason));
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
    }).then(function () {
      refreshLiveButton();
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
    refreshLiveButton();
  }

  function setPublishLiveNote(text) {
    var node = document.getElementById('publish-live-note');
    if (node) node.textContent = text;
  }

  function liveReason(reason) {
    var known = {
      'no-x-tab': 'No X tab is open. Open x.com in a tab and try again.',
      'x-tab-unreachable': 'The X tab did not answer. Reload it and try again.',
      'identity-unconfirmed': 'The X tab does not show a signed-in handle.',
      'identity-mismatch': 'The X tab shows a different account.',
      'confirmation-required': 'Tick the live confirmation first.',
      'composer-not-found': 'No composer was found on the X tab. Open the post composer.',
      'draft-present': 'The composer already holds a different draft. Nothing was changed.',
      'insert-failed': 'The text could not be inserted. Nothing was submitted.',
      mismatch: 'The composer did not hold the expected text. Nothing was submitted.',
      duplicated: 'The composer held the text more than once. Nothing was submitted.',
      'schedule-button-not-found': 'The native schedule button was not found.',
      'picker-not-found': 'The schedule picker did not open.',
      'day-not-found': 'The requested day was not in the picker.',
      'time-not-set': 'The requested time could not be set.',
      'picker-confirm-not-found': 'The picker confirm button was not found.',
      'chip-not-found': 'The scheduled-time chip did not appear.',
      'chip-unreadable': 'The scheduled-time chip could not be read.',
      'instant-mismatch': 'The picker selected a different time. Nothing was submitted.',
      'submit-not-found': 'The schedule button was not found.',
      'submit-disabled': 'The schedule button is disabled.',
      locked:
        'An earlier live attempt may have submitted. Reload the X tab before another attempt.',
      'in-flight': 'Another live attempt is already running.',
      'core-unavailable': 'The page adapter is not loaded. Reload the X tab.',
      'no-response': 'The worker did not answer.',
    };
    return known[reason] || 'Live attempt refused (' + reason + ').';
  }

  function refreshLiveButton() {
    var button = document.querySelector('[data-publish-live]');
    var confirm = document.querySelector('[data-publish-live-confirm]');
    if (!button || !confirm) return;

    var badge = document.querySelector('[data-publish-badge]');
    var active = lastAccountsState && lastAccountsState.active;
    var gate = active
      ? accounts.identityGate({ active: active }, detectedIdentity())
      : { ok: false, reason: 'no-profile' };
    var pGate = active ? proxyGate(active) : { ok: true, reason: 'no-profile' };
    var built = badge && badge.textContent === 'preview';

    button.disabled = !(built && confirm.checked && gate.ok && pGate.ok);
    if (!built) {
      setPublishLiveNote('Build a preview first.');
    } else if (!gate.ok) {
      setPublishLiveNote(identityBlockText(gate.reason));
    } else if (!pGate.ok) {
      setPublishLiveNote(proxyBlockText(pGate.reason));
    } else if (!confirm.checked) {
      setPublishLiveNote('Tick the live confirmation to enable the live button.');
    } else {
      setPublishLiveNote('Ready: one live attempt for @' + active.handle + '.');
    }
  }

  function onPublishLive() {
    if (!publishModel || !messages) return;

    var button = document.querySelector('[data-publish-live]');
    var confirm = document.querySelector('[data-publish-live-confirm]');
    var text = document.querySelector('[data-publish-text]');
    var link = document.querySelector('[data-publish-link]');
    var at = document.querySelector('[data-publish-at]');
    if (button) button.disabled = true;

    activeProfile().then(function (profile) {
      if (!profile) {
        setPublishNote('Choose a profile first.');
        refreshLiveButton();
        return;
      }
      var gate = accounts.identityGate({ active: profile }, detectedIdentity());
      if (!gate.ok) {
        setPublishNote(identityBlockText(gate.reason));
        refreshLiveButton();
        return;
      }
      var pGate = proxyGate(profile);
      if (!pGate.ok) {
        setPublishNote(proxyBlockText(pGate.reason));
        refreshLiveButton();
        return;
      }
      if (!confirm || !confirm.checked) {
        setPublishNote('Tick the live confirmation first.');
        refreshLiveButton();
        return;
      }

      var state = publishModel.buildPublishState({
        text: text ? text.value : '',
        link: link ? link.value : '',
        at: at ? at.value : '',
        handle: profile.handle,
        timezone: profile.timezone,
      });
      if (!state.ok) {
        setPublishNote(publishReason(state.reason));
        refreshLiveButton();
        return;
      }

      var preview = state.preview;
      publishBadge('live', 'badge-unknown');
      setPublishNote('Live attempt: contacting the X tab for @' + preview.handle + '...');

      send({
        type: messages.TYPES.PUBLISH,
        text: preview.text,
        link: preview.link,
        at: preview.at,
        handle: preview.handle,
        timezone: preview.timezone,
        dryRun: false,
        confirm: 'publish @' + preview.handle,
      }).then(function (result) {
        if (confirm) confirm.checked = false;

        if (result && result.ok === true && result.mode === 'live') {
          publishBadge('live sent', 'badge-scheduled');
          var note = 'Live attempt submitted once for @' + preview.handle;
          if (typeof result.chip === 'string' && result.chip.length > 0) {
            note += '. ' + result.chip;
            if (typeof result.roundedByMs === 'number' && result.roundedByMs !== 0) {
              note +=
                ' (X\'s picker uses 15-minute steps; nearest slot to ' +
                (publishModel.formatWhen(preview) || 'the requested time') +
                ')';
            }
          }
          setPublishNote(note + '. Reload the X tab before another attempt.');
        } else if (result && result.ok === true) {
          publishBadge('preview', 'badge-preview');
          setPublishNote('The X tab only previewed; nothing was submitted.');
        } else {
          publishBadge('blocked', 'badge-unavailable');
          setPublishNote(
            liveReason(result ? result.reason : 'no-response') +
              ' Rebuild the preview before retrying.'
          );
        }
        refreshLiveButton();
      });
    });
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

  function blockCleanupPreview(reason) {
    cleanupBadge('blocked', 'badge-unavailable');
    setCleanupStat('mode', '-');
    setCleanupStat('actions', '-');
    setCleanupStat('blocked', '-');
    setCleanupStat('next', '-');
    publishText(
      '[data-cleanup-detail]',
      'Cleanup is blocked until the account is confirmed.'
    );
    setCleanupNote(identityBlockText(reason));
  }

  function onCleanupPreview() {
    if (!cleanupModel) return;
    activeProfile().then(function (profile) {
      if (!profile) {
        blockCleanupPreview('no-profile');
        return;
      }

      var guard = accounts.identityGate({ active: profile }, detectedIdentity());
      if (!guard.ok) {
        blockCleanupPreview(guard.reason);
        return;
      }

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
    });
  }

  function onCleanupClear() {
    clearCleanupPreview('Preview cleared.');
  }

  // -------------------------------------------------------------------------
  // Cleanup tab scan, save-proof table, live batch execution and resume
  // (rebuild Stage B). The paste preview above stays untouched.
  // -------------------------------------------------------------------------

  var cleanupScan = null; // { handle, state } from the last tab scan (unsaved preview)
  var cleanupRun = null; // { handle, surface, kind, items, ledger, savedAt } active saved run
  var cleanupRunLoaded = false; // true once storage was checked for this page
  var cleanupExecuting = false;

  function cleanupGuard() {
    return activeProfile().then(function (profile) {
      if (!profile) return { ok: false, reason: 'no-profile', profile: null };
      var guard = accounts.identityGate({ active: profile }, detectedIdentity());
      if (!guard.ok) return { ok: false, reason: guard.reason, profile: profile };
      return { ok: true, reason: 'ok', profile: profile };
    });
  }

  function cleanupRuleValue() {
    var checked = document.querySelector('input[name="cleanup-rule"]:checked');
    var value = checked ? checked.value : 'all';
    var allowed = ['all', 'firstN', 'pastWeek', 'linkDeadEmbed', 'liveMedia'];
    return allowed.indexOf(value) >= 0 ? value : 'all';
  }

  function cleanupInt(selector, fallback, min, max) {
    var node = document.querySelector(selector);
    var value = node ? Number(node.value) : fallback;
    if (!Number.isSafeInteger(value) || value < min || value > max) return fallback;
    return value;
  }

  function cleanupLedgerCounts(ledger) {
    var counts = { pending: 0, done: 0, failed: 0, skipped: 0 };
    if (!ledger || !Array.isArray(ledger.order) || !ledger.entries) return counts;
    ledger.order.forEach(function (id) {
      var entry = ledger.entries[id];
      if (entry && Object.prototype.hasOwnProperty.call(counts, entry.status)) {
        counts[entry.status] += 1;
      }
    });
    return counts;
  }

  /**
   * Save-proof pools for the active profile: Library ids with availability,
   * the parked photo pool ids, and the shared General Queue ids (Stage C).
   */
  function readCleanupPools(profile) {
    var libraryPromise = readLibrary(profile).then(
      function (lib) {
        var parsed =
          lib && lib.record && lib.record.ok === true && libraryModel
            ? libraryModel.parseLibrary(lib.record.value)
            : null;
        return parsed && Array.isArray(parsed.items) ? parsed.items : [];
      },
      function () {
        return [];
      }
    );
    var poolPromise = readPoolState(profile).then(
      function (pool) {
        if (!pool || !pool.ok || !pool.state || !Array.isArray(pool.state.photos)) return [];
        return pool.state.photos
          .map(function (photo) {
            return photo.statusId;
          })
          .filter(function (id) {
            return typeof id === 'string';
          });
      },
      function () {
        return [];
      }
    );
    // The General Queue is browser-wide (Stage 5). An unreadable queue proves
    // nothing, which is the safe direction for save-proof.
    var generalPromise = readGeneralQueue().then(
      function (queue) {
        if (!queue.ok || !queue.state || !Array.isArray(queue.state.items)) return [];
        return queue.state.items
          .map(function (item) {
            return item.statusId;
          })
          .filter(function (id) {
            return typeof id === 'string';
          });
      },
      function () {
        return [];
      }
    );
    return Promise.all([libraryPromise, poolPromise, generalPromise]).then(function (values) {
      return { library: values[0], generalQueue: values[2], harvested: values[1] };
    });
  }

  /** Read-only scan of the open Likes / Bookmarks tab. */
  function askCleanupScan(tab, options) {
    return new Promise(function (resolve) {
      try {
        chrome.tabs.sendMessage(
          tab.id,
          {
            type: messages.TYPES.CLEANUP_SCAN,
            limit: options.limit,
            scroll: options.scroll,
          },
          function (response) {
            void chrome.runtime.lastError;
            resolve(response && typeof response === 'object' ? response : null);
          }
        );
      } catch (_) {
        resolve(null);
      }
    });
  }

  function renderCleanupRows(state) {
    var body = document.querySelector('[data-cleanup-rows]');
    if (!body) return;
    while (body.firstChild) body.removeChild(body.firstChild);

    function placeholder(text) {
      var row = document.createElement('tr');
      var cell = document.createElement('td');
      cell.colSpan = 5;
      cell.textContent = text;
      row.appendChild(cell);
      body.appendChild(row);
    }

    if (!state || !Array.isArray(state.candidates) || state.candidates.length === 0) {
      placeholder(
        state
          ? 'No post passed the selected rule.'
          : 'Scan the open Likes or Bookmarks tab to build the candidate list.'
      );
      return;
    }

    var shown = state.candidates.slice(0, 100);
    shown.forEach(function (candidate) {
      var row = document.createElement('tr');

      var post = document.createElement('td');
      var text = candidate.text && candidate.text.length > 0 ? candidate.text : '';
      post.textContent =
        candidate.id + (text.length > 0 ? ' — ' + text.slice(0, 80) : '');
      row.appendChild(post);

      var action = document.createElement('td');
      action.textContent = candidate.kind;
      row.appendChild(action);

      var proof = document.createElement('td');
      proof.textContent = candidate.verified
        ? 'verified (' + candidate.method + ')'
        : 'unverified (blocked)';
      row.appendChild(proof);

      var availability = document.createElement('td');
      availability.textContent =
        typeof candidate.availability === 'string' ? candidate.availability : 'unknown';
      row.appendChild(availability);

      var rule = document.createElement('td');
      rule.textContent = candidate.rule;
      row.appendChild(rule);

      body.appendChild(row);
    });
    if (state.candidates.length > shown.length) {
      placeholder(
        'Showing the first ' + shown.length + ' of ' + state.candidates.length + ' candidates.'
      );
    }
  }

  function cleanupPendingBatch() {
    if (!cleanupModel) return 0;
    var ledger = cleanupRun
      ? cleanupRun.ledger
      : cleanupScan
        ? cleanupScan.state.ledger
        : null;
    if (!ledger) return 0;
    var batch = cleanupModel.nextBatch(ledger);
    return batch.ok ? batch.ids.length : 0;
  }

  function refreshCleanupControls() {
    var execute = document.querySelector('[data-cleanup-execute]');
    var stop = document.querySelector('[data-cleanup-stop]');
    var clear = document.querySelector('[data-cleanup-run-clear]');
    var resume = document.querySelector('[data-cleanup-resume]');
    var liveInput = document.querySelector('[data-cleanup-live]');
    var confirmInput = document.querySelector('[data-cleanup-confirm]');
    var handle = cleanupRun ? cleanupRun.handle : cleanupScan ? cleanupScan.handle : null;
    var live = liveInput ? liveInput.checked === true : false;
    var confirmed = false;
    if (handle && confirmInput) {
      confirmed =
        confirmInput.value.trim() === 'cleanup @' + String(handle).toLowerCase();
    }
    if (execute) {
      execute.disabled =
        cleanupExecuting || !live || !confirmed || cleanupPendingBatch() === 0;
    }
    if (stop) stop.disabled = !cleanupExecuting;
    if (clear) clear.disabled = cleanupExecuting || !cleanupRun;
    if (resume) resume.disabled = cleanupExecuting;
  }

  function setCleanupRunCard() {
    var badge = document.querySelector('[data-cleanup-run-badge]');
    var detail = document.querySelector('[data-cleanup-run-detail]');
    if (!badge || !detail) return;
    if (!cleanupRun) {
      if (!cleanupRunLoaded) {
        badge.textContent = 'not loaded';
        badge.className = 'badge badge-preview';
        detail.textContent =
          'Click Resume next batch to load the saved run for the active profile.';
      } else {
        badge.textContent = 'none';
        badge.className = 'badge badge-preview';
        detail.textContent = 'No saved cleanup run for this profile.';
      }
      refreshCleanupControls();
      return;
    }
    var counts = cleanupLedgerCounts(cleanupRun.ledger);
    var batch = cleanupModel ? cleanupModel.nextBatch(cleanupRun.ledger) : { ok: false, ids: [] };
    var left = batch.ok ? batch.ids.length : 0;
    badge.textContent = left > 0 ? 'saved' : 'complete';
    badge.className = 'badge ' + (left > 0 ? 'badge-preview' : 'badge-available');
    var when = 'unknown';
    if (typeof cleanupRun.savedAt === 'number' && cleanupRun.savedAt >= 0) {
      when = new Date(cleanupRun.savedAt).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
    }
    detail.textContent =
      'Surface ' +
      cleanupRun.surface +
      ' (' +
      (cleanupRun.kind || '') +
      '): ' +
      left +
      ' in the next batch, ' +
      counts.pending +
      ' pending, ' +
      counts.failed +
      ' failed, ' +
      counts.done +
      ' done, ' +
      counts.skipped +
      ' skipped. Saved ' +
      when +
      '.';
    refreshCleanupControls();
  }

  function persistCleanupRun(profile, value) {
    var key = cleanupModel.runKey(profile.handle);
    if (!key) return Promise.resolve(false);
    return send({ type: messages.TYPES.READ, key: key }).then(function (record) {
      var missing = !record || record.reason === 'missing';
      if (!record || (record.ok !== true && !missing)) return false;
      return send({
        type: messages.TYPES.WRITE,
        key: key,
        value: value,
        expectedRevision: record.ok === true ? record.revision : 0,
      }).then(function (written) {
        return !!(written && written.ok === true);
      });
    });
  }

  function onCleanupScan() {
    if (!cleanupModel || cleanupExecuting) return;
    cleanupGuard().then(function (guard) {
      if (!guard.ok) {
        blockCleanupPreview(guard.reason);
        return;
      }
      var profile = guard.profile;
      var rule = cleanupRuleValue();
      var count = cleanupInt('[data-cleanup-count]', 25, 1, 200);
      var windowDays = cleanupInt('[data-cleanup-window]', 7, 1, 365);
      var limit = cleanupInt('[data-cleanup-scan-limit]', 50, 1, 200);
      var scrollInput = document.querySelector('[data-cleanup-scan-scroll]');
      var scroll = scrollInput ? scrollInput.checked !== false : true;
      setCleanupNote('Reading the open Likes or Bookmarks tab...');

      findXTab().then(function (tab) {
        if (!tab) {
          cleanupBadge('blocked', 'badge-unavailable');
          setCleanupNote('Open an X Likes or Bookmarks tab first, then scan again.');
          return;
        }
        return askCleanupScan(tab, { limit: limit, scroll: scroll }).then(function (response) {
          if (!response) {
            cleanupBadge('blocked', 'badge-unavailable');
            setCleanupNote('The X tab did not answer the scan. Reload it and try again.');
            return;
          }
          if (response.ok !== true) {
            cleanupBadge('blocked', 'badge-unavailable');
            var reasons = {
              'surface-unsupported':
                'Open your Likes or Bookmarks tab in X first; the scan only reads those two pages.',
              'selectors-unavailable': 'The page selectors could not be loaded.',
              'core-unavailable': 'The scan core is unavailable in the open tab. Reload the extension.',
              'harvest-failed': 'The page could not be read.',
              'cleanup-scan-failed': 'The scan failed.',
            };
            var base = reasons[response.reason] || 'Scan refused: ' + response.reason + '.';
            if (reasons[response.reason] && typeof response.detail === 'string') {
              base += ' (' + response.detail + ')';
            }
            setCleanupNote(base);
            return;
          }

          return readCleanupPools(profile).then(function (pools) {
            var now = Date.now();
            var state = cleanupModel.buildScanState({
              rows: response.items,
              surface: response.surface,
              rule: rule,
              count: count,
              windowDays: windowDays,
              now: now,
              library: pools.library,
              generalQueue: pools.generalQueue,
              harvested: pools.harvested,
            });
            if (!state.ok) {
              cleanupBadge('invalid', 'badge-unavailable');
              setCleanupStat('mode', '-');
              setCleanupStat('actions', '-');
              setCleanupStat('blocked', '-');
              setCleanupStat('next', '-');
              publishText('[data-cleanup-detail]', 'No preview was built.');
              setCleanupNote('Scan refused: ' + state.reason + '.');
              return;
            }

            cleanupScan = { handle: profile.handle, state: state, scannedAt: now };
            cleanupRun = null;
            cleanupRunLoaded = false;
            renderCleanupRows(state);
            cleanupBadge('dry run', 'badge-preview');
            setCleanupStat('mode', 'dry-run');
            setCleanupStat('actions', String(state.counts.actionable));
            setCleanupStat('blocked', String(state.counts.blocked));
            setCleanupStat(
              'next',
              state.next ? state.next.id + ' (' + state.next.kind + ')' : 'none'
            );
            publishText(
              '[data-cleanup-detail]',
              'Scanned ' +
                state.counts.scanned +
                ' post(s) on ' +
                state.surface +
                ': ' +
                state.counts.candidates +
                ' candidate(s), ' +
                state.counts.actionable +
                ' actionable, ' +
                state.counts.blocked +
                ' blocked (unverified save), ' +
                state.counts.skipped +
                ' skipped by the rule.'
            );
            setCleanupNote(
              'Scan complete: ' +
                state.counts.actionable +
                ' actionable, ' +
                state.counts.blocked +
                ' blocked. Nothing was removed.'
            );
            setCleanupRunCard();
            refreshCleanupControls();
          });
        });
      });
    });
  }

  function cleanupExecuteReason(reason) {
    var known = {
      'already-running': 'A cleanup is already running in the X tab. Wait for it to finish.',
      'core-unavailable': 'The cleanup core is unavailable in the open tab. Reload the extension.',
      'unsupported-surface': 'Open the matching Likes or Bookmarks tab first.',
      'no-request': 'Nothing to run.',
      'cleanup-failed': 'The cleanup run failed in the X tab.',
    };
    return known[reason] || 'The cleanup run was refused (' + reason + ').';
  }

  function onCleanupExecute() {
    if (!cleanupModel || cleanupExecuting) return;
    if (!cleanupRun && !cleanupScan) {
      setCleanupNote('Scan the open tab or load a saved run first.');
      return;
    }
    var liveInput = document.querySelector('[data-cleanup-live]');
    var confirmInput = document.querySelector('[data-cleanup-confirm]');
    if (!liveInput || liveInput.checked !== true) {
      setCleanupNote('Tick "Live: remove verified posts" first. Nothing was removed.');
      return;
    }

    cleanupGuard().then(function (guard) {
      if (!guard.ok) {
        blockCleanupPreview(guard.reason);
        return;
      }
      var profile = guard.profile;
      var handle = cleanupRun ? cleanupRun.handle : cleanupScan.handle;
      if (String(profile.handle).toLowerCase() !== String(handle).toLowerCase()) {
        setCleanupNote(
          'The scanned run belongs to another profile. Scan again for @' + profile.handle + '.'
        );
        return;
      }
      var typed = confirmInput ? confirmInput.value.trim() : '';
      if (typed !== 'cleanup @' + String(handle).toLowerCase()) {
        setCleanupNote(
          'Type exactly cleanup @' + String(handle).toLowerCase() + ' to confirm. Nothing was removed.'
        );
        return;
      }

      var run = cleanupRun;
      if (!run) {
        var state = cleanupScan.state;
        var record = cleanupModel.runRecordValue({
          handle: handle,
          surface: state.surface,
          items: state.candidates.map(function (candidate) {
            return { id: candidate.id, kind: candidate.kind, proof: candidate.proof };
          }),
          ledger: state.ledger,
          savedAt: Date.now(),
        });
        if (!record.ok) {
          setCleanupNote('The run could not be prepared: ' + record.reason + '.');
          return;
        }
        run = {
          handle: handle,
          surface: state.surface,
          kind: state.kind,
          items: record.value.items,
          ledger: record.value.ledger,
          savedAt: record.value.savedAt,
        };
      }

      var batch = cleanupModel.nextBatch(run.ledger);
      if (!batch.ok) {
        setCleanupNote('The saved run is not valid: ' + batch.reason + '.');
        return;
      }
      if (batch.ids.length === 0) {
        setCleanupNote('Nothing is left in this cleanup run.');
        refreshCleanupControls();
        return;
      }

      var kind = run.kind || (run.surface === 'bookmarks' ? 'unbookmark' : 'unlike');
      findXTab().then(function (tab) {
        if (!tab) {
          setCleanupNote('Open an X Likes or Bookmarks tab first.');
          return;
        }
        cleanupExecuting = true;
        refreshCleanupControls();
        setCleanupNote(
          'Running ' +
            batch.ids.length +
            ' post(s) on the X tab; about 1.8 s between posts. Stop halts after the current post.'
        );
        return new Promise(function (resolve) {
          try {
            chrome.tabs.sendMessage(
              tab.id,
              {
                type: messages.TYPES.HARVEST_CLEANUP,
                statusIds: batch.ids,
                unlike: kind === 'unlike',
                unbookmark: kind === 'unbookmark',
                dryRun: false,
                paceMs: cleanupModel.PACE_MS,
              },
              function (response) {
                void chrome.runtime.lastError;
                resolve(response && typeof response === 'object' ? response : null);
              }
            );
          } catch (_) {
            resolve(null);
          }
        }).then(function (response) {
          cleanupExecuting = false;
          if (!response) {
            setCleanupNote(
              'The X tab did not answer. The saved run was left unchanged; reload the tab and resume.'
            );
            refreshCleanupControls();
            return;
          }
          if (response.ok !== true) {
            setCleanupNote(cleanupExecuteReason(response.reason));
            refreshCleanupControls();
            return;
          }
          var results = Array.isArray(response.results) ? response.results : [];
          if (results.length === 0) {
            // The rail planned nothing: usually the open tab is the other
            // surface (Likes vs Bookmarks). Nothing changed, so keep the run.
            setCleanupNote(
              cleanupExecuteReason(response.reason || 'unsupported-surface') +
                ' Nothing was removed.'
            );
            refreshCleanupControls();
            return;
          }

          var recorded = cleanupModel.recordRunResults(run.ledger, results, Date.now());
          if (!recorded.ok) {
            setCleanupNote(
              'The result could not be saved to the run ledger (' +
                recorded.reason +
                '). The stored run was left unchanged.'
            );
            refreshCleanupControls();
            return;
          }
          var nextRun = {
            handle: run.handle,
            surface: run.surface,
            kind: kind,
            items: run.items,
            ledger: recorded.ledger,
            savedAt: Date.now(),
          };
          var recordValue = cleanupModel.runRecordValue({
            handle: nextRun.handle,
            surface: nextRun.surface,
            items: nextRun.items,
            ledger: nextRun.ledger,
            savedAt: nextRun.savedAt,
          });
          if (!recordValue.ok) {
            setCleanupNote('The updated run could not be built (' + recordValue.reason + ').');
            refreshCleanupControls();
            return;
          }
          return persistCleanupRun(profile, recordValue.value).then(function (saved) {
            cleanupRun = nextRun;
            cleanupScan = null;
            cleanupRunLoaded = true;
            setCleanupRunCard();
            var sentence = cleanupNote(response);
            if (sentence.length === 0) sentence = 'Cleanup finished.';
            var left = cleanupModel.nextBatch(nextRun.ledger);
            var leftCount = left.ok ? left.ids.length : 0;
            if (!saved) {
              sentence += ' The saved run could not be written; progress is kept on this page only.';
            }
            sentence +=
              leftCount > 0
                ? ' ' + leftCount + ' post(s) left in the saved run.'
                : ' The run has no posts left.';
            setCleanupNote(sentence);
            refreshCleanupControls();
          });
        });
      });
    });
  }

  function onCleanupStop() {
    findXTab().then(function (tab) {
      if (!tab) {
        setCleanupNote('No X tab to stop.');
        return;
      }
      try {
        chrome.tabs.sendMessage(tab.id, { type: messages.TYPES.LIKE_STOP }, function () {
          void chrome.runtime.lastError;
          setCleanupNote(
            'Stop requested; the run halts after the current post and saves what was done.'
          );
        });
      } catch (_) {
        setCleanupNote('Stop could not be sent.');
      }
    });
  }

  function onCleanupResume() {
    if (!cleanupModel || cleanupExecuting) return;
    activeProfile().then(function (profile) {
      if (!profile) {
        setCleanupNote('Choose a profile first.');
        return;
      }
      var key = cleanupModel.runKey(profile.handle);
      if (!key) {
        setCleanupNote('The profile handle is not valid.');
        return;
      }
      return send({ type: messages.TYPES.READ, key: key }).then(function (record) {
        var missing = !record || record.reason === 'missing';
        var value = record && record.ok === true ? record.value : null;
        var read = cleanupModel.readRunRecord(missing ? null : value, profile.handle);
        cleanupRunLoaded = true;
        if (!read.ok) {
          cleanupRun = null;
          setCleanupRunCard();
          refreshCleanupControls();
          if (read.reason === 'missing') {
            setCleanupNote('No saved cleanup run for @' + profile.handle + '.');
          } else {
            setCleanupNote(
              'The saved cleanup run could not be read (' + read.reason + '); it was left untouched.'
            );
          }
          return;
        }
        if (read.ledger.order.length === 0) {
          cleanupRun = null;
          setCleanupRunCard();
          refreshCleanupControls();
          setCleanupNote('No saved cleanup run for @' + profile.handle + '.');
          return;
        }
        cleanupScan = null;
        cleanupRun = {
          handle: profile.handle,
          surface: read.record.surface,
          kind: read.record.surface === 'bookmarks' ? 'unbookmark' : 'unlike',
          items: read.record.items,
          ledger: read.ledger,
          savedAt: read.record.savedAt,
        };
        setCleanupRunCard();
        refreshCleanupControls();
        var batch = cleanupModel.nextBatch(read.ledger);
        var left = batch.ok ? batch.ids.length : 0;
        if (left === 0) {
          setCleanupNote('The saved cleanup run has no posts left.');
        } else {
          setCleanupNote(
            'Saved cleanup run loaded: ' +
              left +
              ' post(s) in the next batch. Tick the live box, type cleanup @' +
              String(profile.handle).toLowerCase() +
              ', then Execute next batch.'
          );
        }
      });
    });
  }

  function onCleanupRunClear() {
    if (!cleanupModel || cleanupExecuting) return;
    activeProfile().then(function (profile) {
      if (!profile) {
        setCleanupNote('Choose a profile first.');
        return;
      }
      var empty = cleanupModel.runRecordValue({
        handle: profile.handle,
        surface: cleanupRun ? cleanupRun.surface : 'likes',
        items: [],
        ledger: { order: [], entries: {} },
        savedAt: Date.now(),
      });
      if (!empty.ok) {
        setCleanupNote('The saved run could not be cleared (' + empty.reason + ').');
        return;
      }
      return persistCleanupRun(profile, empty.value).then(function (saved) {
        if (!saved) {
          setCleanupNote('The saved run could not be cleared; it was left untouched.');
          return;
        }
        cleanupRun = null;
        cleanupRunLoaded = true;
        setCleanupRunCard();
        refreshCleanupControls();
        setCleanupNote('Saved cleanup run cleared.');
      });
    });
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

    var scanButton = document.querySelector('[data-cleanup-scan]');
    if (scanButton) scanButton.addEventListener('click', onCleanupScan);

    var stopButton = document.querySelector('[data-cleanup-stop]');
    if (stopButton) stopButton.addEventListener('click', onCleanupStop);

    var executeButton = document.querySelector('[data-cleanup-execute]');
    if (executeButton) executeButton.addEventListener('click', onCleanupExecute);

    var resumeButton = document.querySelector('[data-cleanup-resume]');
    if (resumeButton) resumeButton.addEventListener('click', onCleanupResume);

    var runClearButton = document.querySelector('[data-cleanup-run-clear]');
    if (runClearButton) runClearButton.addEventListener('click', onCleanupRunClear);

    var liveInput = document.querySelector('[data-cleanup-live]');
    if (liveInput) liveInput.addEventListener('change', refreshCleanupControls);

    var confirmInput = document.querySelector('[data-cleanup-confirm]');
    if (confirmInput) confirmInput.addEventListener('input', refreshCleanupControls);

    refreshCleanupControls();
  }

  function setHarvestNote(text) {
    var node = document.getElementById('harvest-note');
    if (node) node.textContent = text;
  }

  var libraryNoteHoldUntil = 0;

  function writeLibraryNote(text) {
    var node = document.getElementById('library-note');
    if (node) node.textContent = text;
  }

  /** Handler feedback stays visible across the refresh it triggers. */
  function setLibraryNote(text) {
    libraryNoteHoldUntil = Date.now() + 4000;
    writeLibraryNote(text);
  }

  /** Render-time status line: never overwrites fresh handler feedback. */
  function renderLibraryNote(text) {
    if (Date.now() >= libraryNoteHoldUntil) writeLibraryNote(text);
  }

  var photoNoteHoldUntil = 0;

  function writePhotosNote(text) {
    var node = document.getElementById('photos-note');
    if (node) node.textContent = text;
  }

  /** A handler note stays visible across the refresh it triggers. */
  function setPhotosNote(text) {
    photoNoteHoldUntil = Date.now() + 4000;
    writePhotosNote(text);
  }

  /*
   * Parked photo pool glue.
   *
   * The stored pool lives under `photos:<handle>`; the Library holds every
   * collected post (photo rows included) and the pool mirrors its photo rows.
   * Marking a photo used (or removing it) here also marks it used in the
   * Library, so the next harvest merge cannot bring it back. Mix Pics only
   * changes what Plan and Post Now receive; it never touches Plan math.
   */
  function readPoolState(profile) {
    if (!photoPoolModel || !profile) {
      return Promise.resolve({ ok: false, state: null, reason: 'no-profile', revision: 0, missing: true });
    }
    var key = photoPoolModel.storeKey(profile.handle);
    if (!key) {
      return Promise.resolve({ ok: false, state: null, reason: 'invalid-handle', revision: 0, missing: true });
    }
    return send({ type: messages.TYPES.READ, key: key }).then(function (record) {
      var missing = !record || record.reason === 'missing';
      if (!record || (record.ok !== true && !missing)) {
        return { ok: false, state: null, reason: photoPoolModel.CORRUPT, revision: 0, missing: false };
      }
      if (missing) {
        return {
          ok: true,
          state: photoPoolModel.emptyState(profile.handle),
          reason: 'empty',
          revision: 0,
          missing: true,
        };
      }
      var read = photoPoolModel.readState(record.value, profile.handle);
      if (!read.ok) {
        return { ok: false, state: null, reason: read.reason, revision: 0, missing: false };
      }
      return { ok: true, state: read.state, reason: 'ok', revision: record.revision, missing: false };
    });
  }

  /**
   * mutatePool(profile, mutate) -> Promise<boolean>
   *
   * Reads the stored pool, applies `mutate(parsedPool)` (a core/photo-pool.js
   * function), and writes the result back with the revision it read. A missing
   * pool starts from an empty one; a corrupt pool is never overwritten.
   */
  function mutatePool(profile, mutate) {
    if (!photoPoolModel || !photoPool || !profile) return Promise.resolve(false);
    var key = photoPoolModel.storeKey(profile.handle);
    if (!key) return Promise.resolve(false);
    return send({ type: messages.TYPES.READ, key: key }).then(function (record) {
      var missing = !record || record.reason === 'missing';
      if (!record || (record.ok !== true && !missing)) return false;
      var current = record.ok === true ? record.value : photoPool.emptyPool(profile.handle);
      var next = mutate(current);
      if (!next || next.ok !== true) return false;
      return send({
        type: messages.TYPES.WRITE,
        key: key,
        value: next.value,
        expectedRevision: record.ok === true ? record.revision : 0,
      }).then(function (written) {
        return !!(written && written.ok === true);
      });
    });
  }

  function poolItemUsed(profile, statusId, used) {
    return mutatePool(profile, function (record) {
      return photoPool.setUsed(record, statusId, used);
    });
  }

  function poolItemRemove(profile, statusId) {
    return mutatePool(profile, function (record) {
      return photoPool.removePhoto(record, statusId);
    });
  }

  function isPhotoItem(item) {
    return !!item && item.media === 'photo';
  }

  /** Library item lookup in the last rendered state, for handlers. */
  function findLibraryItem(statusId) {
    var state = lastLibraryState;
    if (!state || !Array.isArray(state.items)) return null;
    for (var i = 0; i < state.items.length; i += 1) {
      if (state.items[i] && state.items[i].statusId === statusId) return state.items[i];
    }
    return null;
  }

  /**
   * Photo post URL. Photos carry the /photo/1 suffix so X renders the photo
   * itself; links keep the plain status URL the batch always used.
   */
  function photoPostUrl(item) {
    var author = item && typeof item.author === 'string' && item.author.length > 0 ? item.author : 'i';
    return 'https://x.com/' + author + '/status/' + item.statusId + '/photo/1';
  }

  function postLinkFor(item) {
    return isPhotoItem(item)
      ? photoPostUrl(item)
      : 'https://x.com/i/status/' + item.statusId;
  }

  function planPhotoIds() {
    var set = new Set();
    var state = lastLibraryState;
    if (state && Array.isArray(state.items)) {
      state.items.forEach(function (item) {
        if (isPhotoItem(item)) set.add(item.statusId);
      });
    }
    return set;
  }

  function formatCaptured(at) {
    if (typeof at !== 'number' || !Number.isFinite(at)) return '-';
    try {
      return new Intl.DateTimeFormat('en-GB', {
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(new Date(at));
    } catch (_) {
      return '-';
    }
  }

  function renderSources(state) {
    if (!libraryModel) return;
    var corrupt = !state || state.state === libraryModel.CORRUPT;
    setText('[data-harvest="collected"]', corrupt ? 'unreadable' : String(state.stats.collected));
    setText(
      '[data-harvest="duplicates"]',
      corrupt ? '-' : String(state.harvest.duplicates)
    );
    setText(
      '[data-harvest="unresolved"]',
      corrupt ? '-' : String(state.harvest.unresolved)
    );
    setText('[data-harvest="captured"]', corrupt ? '-' : formatCaptured(state.capturedAt));
  }

  function availabilityBadge(value) {
    var span = document.createElement('span');
    if (value === 'available') {
      span.className = 'badge badge-available';
      span.textContent = 'available';
    } else if (value === 'unavailable') {
      span.className = 'badge badge-unavailable';
      span.textContent = 'unavailable';
    } else {
      span.className = 'badge badge-unknown';
      span.textContent = 'unknown';
    }
    return span;
  }

  function libraryPlaceholder(text) {
    var row = document.createElement('tr');
    var cell = document.createElement('td');
    cell.colSpan = 5;
    cell.textContent = text;
    row.appendChild(cell);
    return row;
  }

  function renderLibrary(state, active) {
    lastLibraryState = state;
    var body = document.querySelector('[data-library-rows]');
    var toPlan = document.querySelector('[data-library-to-plan]');
    var clear = document.querySelector('[data-library-clear]');

    var usable = !!active && state && state.state === libraryModel.OK;
    if (toPlan) toPlan.disabled = !usable || state.stats.unused === 0;
    if (clear) {
      clear.disabled = !active;
      clear.removeAttribute('data-confirm');
      clear.textContent = 'Clear library';
    }

    setText('[data-library="collected"]', state ? String(state.stats.collected) : '-');
    setText('[data-library="available"]', state ? String(state.stats.available) : '-');
    setText('[data-library="unknown"]', state ? String(state.stats.unknown) : '-');
    setText('[data-library="used"]', state ? String(state.stats.used) : '-');

    if (!body) return;
    while (body.firstChild) body.removeChild(body.firstChild);

    if (!active) {
      body.appendChild(libraryPlaceholder('Choose a profile to see its library.'));
      renderLibraryNote('Choose a profile first.');
      return;
    }
    if (!state || state.state === libraryModel.CORRUPT) {
      body.appendChild(
        libraryPlaceholder('Stored library could not be read. It was left untouched.')
      );
      renderLibraryNote('Stored library could not be read; it was left untouched.');
      return;
    }
    if (state.state === libraryModel.EMPTY || state.items.length === 0) {
      body.appendChild(libraryPlaceholder('Harvest the open X tab to collect posts.'));
      renderLibraryNote('No posts yet for @' + active.handle + '.');
      return;
    }

    var filtered = libraryModel.filterItems(state.items, libraryFilter);
    if (!filtered.ok) {
      body.appendChild(libraryPlaceholder('The filter is not valid.'));
      renderLibraryNote('Filter refused: ' + filtered.reason + '.');
      return;
    }
    if (filtered.items.length === 0) {
      body.appendChild(libraryPlaceholder('No posts match the current filter.'));
      renderLibraryNote(
        'No matches in ' + state.items.length + ' post(s). Change or clear the filter.'
      );
      return;
    }

    filtered.items.slice(0, 100).forEach(function (item) {
      var row = document.createElement('tr');
      var author = document.createElement('td');
      author.textContent = item.author ? '@' + item.author : 'unknown';
      if (item.wrapperOf) {
        // Display-only provenance: the stored item is the original post; this
        // says which quote/repost wrapper it was saved through.
        var via = document.createElement('span');
        via.className = 'note';
        via.setAttribute('data-library-wrapper-of', item.wrapperOf.id);
        via.textContent =
          ' · via wrapper ' +
          (item.wrapperOf.author ? '@' + item.wrapperOf.author : '#' + item.wrapperOf.id);
        author.appendChild(via);
      }
      row.appendChild(author);

      var post = document.createElement('td');
      post.textContent = item.text.length > 0 ? item.text.slice(0, 80) : 'status ' + item.statusId;
      row.appendChild(post);

      var media = document.createElement('td');
      media.textContent = item.media === null ? 'none' : item.media;
      row.appendChild(media);

      var availabilityCell = document.createElement('td');
      availabilityCell.appendChild(availabilityBadge(item.availability));
      row.appendChild(availabilityCell);

      var used = document.createElement('td');
      var stateLabel = document.createElement('span');
      stateLabel.textContent = item.used ? 'used' : 'unused';
      used.appendChild(stateLabel);

      var toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'button button-secondary';
      toggle.setAttribute('data-library-toggle-used', item.statusId);
      toggle.textContent = item.used ? 'Mark unused' : 'Mark used';
      used.appendChild(toggle);

      var remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'button button-secondary';
      remove.setAttribute('data-library-remove', item.statusId);
      remove.textContent = 'Remove';
      used.appendChild(remove);

      row.appendChild(used);
      body.appendChild(row);
    });

    var shown = Math.min(filtered.items.length, 100);
    renderLibraryNote(
      'Showing ' +
        shown +
        ' of ' +
        filtered.items.length +
        ' matching post(s), ' +
        state.items.length +
        ' stored for @' +
        active.handle +
        (filtered.items.length > 100 ? '; only the first 100 are rendered' : '') +
        '.'
    );
  }

  /* ------------------------------------------------------------------ */
  /* General Queue (shared, browser-wide) — rebuild Stage 5              */
  /* ------------------------------------------------------------------ */

  var generalQueueNoteHoldUntil = 0;

  function writeGeneralQueueNote(text) {
    var node = document.getElementById('general-queue-note');
    if (node) node.textContent = text;
  }

  /** A handler note stays visible across the refresh it triggers. */
  function setGeneralQueueNote(text) {
    generalQueueNoteHoldUntil = Date.now() + 4000;
    writeGeneralQueueNote(text);
  }

  /** Render-time status line: never overwrites fresh handler feedback. */
  function renderGeneralQueueNote(text) {
    if (Date.now() >= generalQueueNoteHoldUntil) writeGeneralQueueNote(text);
  }

  /** Read the shared queue record with its revision (for compare-and-swap). */
  function readGeneralQueue() {
    if (!generalQueueModel) {
      return Promise.resolve({ ok: false, state: null, reason: 'no-model', revision: 0, missing: true });
    }
    var key = generalQueueModel.storeKey();
    return send({ type: messages.TYPES.READ, key: key }).then(function (record) {
      var missing = !record || record.reason === 'missing';
      if (!record || (record.ok !== true && !missing)) {
        return { ok: false, state: null, reason: generalQueueModel.CORRUPT, revision: 0, missing: false };
      }
      if (missing) {
        var empty = generalQueueModel.readState(null);
        return { ok: true, state: empty.state, reason: 'empty', revision: 0, missing: true };
      }
      var read = generalQueueModel.readState(record.value);
      if (!read.ok) {
        // Keep the real revision so a corrupt record can still be cleared or
        // overwritten with a compare-and-swap instead of failing the write.
        return { ok: false, state: null, reason: read.reason, revision: record.revision, missing: false };
      }
      return { ok: true, state: read.state, reason: 'ok', revision: record.revision, missing: false };
    });
  }

  /** Write the shared queue at the revision just read; false on a race. */
  function persistGeneralQueue(value, revision) {
    var key = generalQueueModel.storeKey();
    return send({
      type: messages.TYPES.WRITE,
      key: key,
      value: value,
      expectedRevision: revision || 0,
    }).then(function (written) {
      return !!(written && written.ok === true);
    });
  }

  function generalQueueTag(selector, fallback) {
    var node = document.querySelector(selector);
    var value = node ? node.value : fallback;
    return value;
  }

  function renderGeneralQueueRows(view, active) {
    var body = document.querySelector('[data-gq-rows]');
    if (!body) return;
    while (body.firstChild) body.removeChild(body.firstChild);

    function placeholder(text) {
      var row = document.createElement('tr');
      var cell = document.createElement('td');
      cell.colSpan = 4;
      cell.textContent = text;
      row.appendChild(cell);
      body.appendChild(row);
    }

    if (!view.ok) {
      placeholder('The General queue could not be read; it was left untouched.');
      return;
    }
    if (view.stats.total === 0) {
      placeholder('The General queue is empty. Add posts from the Library above.');
      return;
    }

    var shown = view.items.slice(0, 100);
    shown.forEach(function (item) {
      var row = document.createElement('tr');

      var post = document.createElement('td');
      post.textContent = item.statusId;
      row.appendChild(post);

      var tag = document.createElement('td');
      tag.textContent = item.tag;
      row.appendChild(tag);

      var by = document.createElement('td');
      by.textContent = item.source ? '@' + item.source : '-';
      row.appendChild(by);

      var added = document.createElement('td');
      added.textContent = formatCaptured(item.addedAt);
      row.appendChild(added);

      body.appendChild(row);
    });
    if (view.items.length > shown.length) {
      placeholder('Showing the first ' + shown.length + ' of ' + view.items.length + ' entries.');
    }
  }

  function renderGeneralQueueStagger(accountsState) {
    var node = document.querySelector('[data-gq-stagger]');
    if (!node) return;
    if (!generalQueueModel || !accountsState || !Array.isArray(accountsState.profiles)) {
      node.textContent = '';
      return;
    }
    var handles = accountsState.profiles.map(function (profile) {
      return profile.handle;
    });
    if (handles.length < 2) {
      node.textContent =
        'Cross-account stagger: add a second profile to space schedules (account 2 from +7 days, and so on).';
      return;
    }
    var result = generalQueueModel.stagger(handles);
    if (!result.ok) {
      node.textContent = '';
      return;
    }
    node.textContent =
      'Scheduling order: ' +
      result.offsets
        .map(function (offset) {
          return '@' + offset.handle + ' from +' + offset.offsetDays + 'd';
        })
        .join(', ') +
      '. Guidance only; Plan each account in its own window.';
  }

  function renderGeneralQueue(snapshot, active, accountsState) {
    if (!generalQueueModel) return;
    var key = generalQueueModel.storeKey();
    var entry = snapshot && snapshot.entries ? snapshot.entries[key] : null;
    var view = generalQueueModel.buildQueueState({ record: entry ? entry.value : null });

    var limit = generalQueueCore && generalQueueCore.MAX_ITEMS ? generalQueueCore.MAX_ITEMS : 2000;
    setText('[data-gq="total"]', view.ok ? String(view.stats.total) : 'unreadable');
    setText('[data-gq="all"]', view.ok ? String(view.stats.byTag.all) : '-');
    setText('[data-gq="niche"]', view.ok ? String(view.stats.byTag.niche) : '-');
    setText('[data-gq="longform"]', view.ok ? String(view.stats.byTag.longform) : '-');
    setText('[data-gq="limit"]', String(limit));

    var badge = document.querySelector('[data-gq-badge]');
    if (badge) {
      if (!view.ok) {
        badge.textContent = 'unreadable';
        badge.className = 'badge badge-unavailable';
      } else if (view.stats.total === 0) {
        badge.textContent = 'empty';
        badge.className = 'badge badge-unknown';
      } else {
        badge.textContent = 'shared';
        badge.className = 'badge badge-available';
      }
    }

    var libraryUsable = !!(
      active &&
      lastLibraryState &&
      libraryModel &&
      lastLibraryState.state === libraryModel.OK
    );
    var addBtn = document.querySelector('[data-gq-add]');
    if (addBtn) {
      addBtn.disabled = !libraryUsable || lastLibraryState.stats.unused === 0;
      addBtn.removeAttribute('data-confirm');
    }
    var pullBtn = document.querySelector('[data-gq-pull]');
    if (pullBtn) pullBtn.disabled = !active || !view.ok || view.stats.total === 0;
    var exportBtn = document.querySelector('[data-gq-export]');
    if (exportBtn) exportBtn.disabled = !view.ok || view.stats.total === 0;
    var clearBtn = document.querySelector('[data-gq-clear]');
    if (clearBtn) {
      clearBtn.disabled = !active || !entry;
      clearBtn.removeAttribute('data-confirm');
      clearBtn.textContent = 'Clear queue';
    }

    renderGeneralQueueStagger(accountsState);
    renderGeneralQueueRows(view, active);
    if (!view.ok) {
      renderGeneralQueueNote(
        'The General queue could not be read (' + view.reason + '); it was left untouched.'
      );
    }
  }

  function onGeneralAdd() {
    if (!generalQueueModel || !libraryModel) return;
    activeProfile().then(function (profile) {
      if (!profile) {
        setGeneralQueueNote('Choose a profile first.');
        return;
      }
      var state = lastLibraryState;
      if (!state || state.state !== libraryModel.OK) {
        setGeneralQueueNote('Harvest the open X tab first.');
        return;
      }
      var ids = libraryModel.availableIds(state);
      if (ids.length === 0) {
        setGeneralQueueNote('No unused, non-dead Library posts to add.');
        return;
      }
      var tag = generalQueueTag('[data-gq-tag]', 'all');
      readGeneralQueue().then(function (current) {
        if (!current.ok) {
          setGeneralQueueNote(
            'The General queue is unreadable (' + current.reason + '); it was left untouched.'
          );
          return;
        }
        var result = generalQueueModel.addToQueue({
          state: current.state,
          ids: ids,
          tag: tag,
          source: profile.handle,
          at: Date.now(),
        });
        if (!result.ok) {
          setGeneralQueueNote('Could not add: ' + result.reason + '.');
          return;
        }
        persistGeneralQueue(result.queue, current.revision).then(function (saved) {
          if (!saved) {
            setGeneralQueueNote('The queue changed elsewhere; nothing was saved. Try again.');
            return;
          }
          var note = 'Added ' + result.added + ' post(s) to the General queue under "' + tag + '".';
          if (result.duplicates > 0) note += ' ' + result.duplicates + ' already queued.';
          if (result.overflow > 0) note += ' ' + result.overflow + ' skipped (limit reached).';
          setGeneralQueueNote(note);
        });
      });
    });
  }

  function onGeneralPull() {
    if (!generalQueueModel || !libraryModel) return;
    activeProfile().then(function (profile) {
      if (!profile) {
        setGeneralQueueNote('Choose a profile first.');
        return;
      }
      var tag = generalQueueTag('[data-gq-filter]', 'any');
      Promise.all([readGeneralQueue(), readLibrary(profile)]).then(function (results) {
        var current = results[0];
        var library = results[1];
        if (!current.ok) {
          setGeneralQueueNote(
            'The General queue is unreadable (' + current.reason + '); nothing was pulled.'
          );
          return;
        }
        var pull = generalQueueModel.pullForPlan({
          state: current.state,
          tag: tag,
          excludeIds: library.ids,
        });
        if (!pull.ok) {
          setGeneralQueueNote('Could not pull: ' + pull.reason + '.');
          return;
        }
        if (pull.ids.length === 0) {
          setGeneralQueueNote(
            'Nothing to pull: every matching post is already in @' +
              profile.handle +
              "'s Library, or the queue is empty."
          );
          return;
        }
        var textarea = document.querySelector('[data-plan-items]');
        if (textarea) textarea.value = pull.ids.join('\n');
        setGeneralQueueNote(
          'Pulled ' +
            pull.ids.length +
            ' id(s) into Plan for @' +
            profile.handle +
            ' (' +
            pull.excluded +
            ' already held, ' +
            pull.filtered +
            ' other tag(s) skipped). Nothing was scheduled.'
        );
        var link = document.querySelector('[data-workspace-link][href="#plan"]');
        if (link) link.click();
      });
    });
  }

  function onGeneralExport() {
    if (!generalQueueModel) return;
    readGeneralQueue().then(function (current) {
      if (!current.ok) {
        setGeneralQueueNote(
          'The General queue is unreadable (' + current.reason + '); nothing was exported.'
        );
        return;
      }
      if (current.state.items.length === 0) {
        setGeneralQueueNote('The General queue is empty; nothing was exported.');
        return;
      }
      var exported = generalQueueModel.exportText(current.state);
      if (!exported.ok) {
        setGeneralQueueNote('Could not export: ' + exported.reason + '.');
        return;
      }
      download('queuebird-general-queue.json', exported.text, 'application/json');
      setGeneralQueueNote(
        'Exported ' + current.state.items.length + ' queue entry(ies) to queuebird-general-queue.json.'
      );
    });
  }

  function onGeneralImport(event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (!generalQueueModel) return;
    var input = document.querySelector('[data-gq-import]');
    var text = input ? input.value : '';
    var parsed = generalQueueModel.parseImport(text);
    if (!parsed.ok) {
      setGeneralQueueNote('Could not import: ' + parsed.reason + '.');
      return;
    }
    readGeneralQueue().then(function (current) {
      if (!current.ok) {
        setGeneralQueueNote(
          'The General queue is unreadable (' +
            current.reason +
            '); clear it before importing.'
        );
        return;
      }
      var merged = generalQueueModel.mergeImport({
        state: current.state,
        imported: parsed.queue,
        at: Date.now(),
      });
      if (!merged.ok) {
        setGeneralQueueNote('Could not merge: ' + merged.reason + '.');
        return;
      }
      persistGeneralQueue(merged.queue, current.revision).then(function (saved) {
        if (!saved) {
          setGeneralQueueNote('The queue changed elsewhere; nothing was saved. Try again.');
          return;
        }
        if (input) input.value = '';
        var note =
          'Imported ' +
          merged.merged +
          ' new entry(ies); ' +
          merged.duplicates +
          ' already present';
        if (merged.overflow > 0) note += '; ' + merged.overflow + ' skipped (limit reached)';
        setGeneralQueueNote(note + '.');
      });
    });
  }

  function onGeneralClear() {
    if (!generalQueueModel) return;
    var button = document.querySelector('[data-gq-clear]');
    if (!button) return;
    if (button.getAttribute('data-confirm') !== 'yes') {
      button.setAttribute('data-confirm', 'yes');
      button.textContent = 'Confirm clear';
      setGeneralQueueNote('Click again to clear the shared General queue for every profile.');
      return;
    }
    activeProfile().then(function (profile) {
      if (!profile) {
        setGeneralQueueNote('Choose a profile first.');
        return;
      }
      readGeneralQueue().then(function (current) {
        // A corrupt record can still be cleared: write a fresh empty queue over
        // it at the revision just read, so the compare-and-swap still applies.
        var revision = current.revision || 0;
        var value = { version: 1, items: [], savedAt: Date.now() };
        persistGeneralQueue(value, revision).then(function (saved) {
          if (!saved) {
            setGeneralQueueNote('The queue changed elsewhere; nothing was cleared. Try again.');
            return;
          }
          setGeneralQueueNote('The shared General queue was cleared for every profile.');
        });
      });
    });
  }

  function bindGeneralQueue() {
    var add = document.querySelector('[data-gq-add]');
    if (add) add.addEventListener('click', onGeneralAdd);
    var pull = document.querySelector('[data-gq-pull]');
    if (pull) pull.addEventListener('click', onGeneralPull);
    var exportBtn = document.querySelector('[data-gq-export]');
    if (exportBtn) exportBtn.addEventListener('click', onGeneralExport);
    var clear = document.querySelector('[data-gq-clear]');
    if (clear) clear.addEventListener('click', onGeneralClear);
    var importForm = document.querySelector('[data-gq-import-form]');
    if (importForm) importForm.addEventListener('submit', onGeneralImport);
  }

  function renderLibraryWorkspace(snapshot, accountsState) {
    if (!libraryModel) return;
    var active = accountsState && accountsState.active;
    if (!active) {
      renderLibrary(libraryModel.buildLibraryState({ record: null, handle: null }), null);
      renderSources(libraryModel.buildLibraryState({ record: null, handle: null }));
      renderSourceRows(null);
      renderPhotoPool(snapshot, accountsState);
      renderGeneralQueue(snapshot, null, accountsState);
      return;
    }
    var key = libraryModel.libraryKey(active.handle);
    var record = snapshot.entries ? snapshot.entries[key] : null;
    var state = libraryModel.buildLibraryState({
      record: record ? record.value : null,
      handle: active.handle,
    });
    renderLibrary(state, active);
    renderSources(state);
    renderSourceRows(active);
    renderPhotoPool(snapshot, accountsState);
    renderGeneralQueue(snapshot, active, accountsState);
  }

  /* ------------------------------------------------------------------ */
  /* Parked photos panel                                                 */
  /* ------------------------------------------------------------------ */

  function photoPlaceholderCell(text) {
    var row = document.createElement('tr');
    var cell = document.createElement('td');
    cell.colSpan = 6;
    cell.textContent = text;
    row.appendChild(cell);
    return row;
  }

  function photoPanelControls(pool, active) {
    var mixInput = document.querySelector('[data-photos-mix]');
    var ratioInput = document.querySelector('[data-photos-ratio]');
    var clear = document.querySelector('[data-photos-clear]');
    var badge = document.querySelector('[data-photos-badge]');
    if (mixInput) {
      mixInput.checked = !!(pool && pool.mixPics === true);
      mixInput.disabled = !active || !pool;
    }
    if (ratioInput) {
      ratioInput.value = pool ? String(pool.mixRatio) : '1';
      ratioInput.disabled = !active || !pool;
    }
    if (clear) {
      clear.disabled = !active || !pool || pool.photos.length === 0;
      clear.removeAttribute('data-confirm');
      clear.textContent = 'Clear parked photos';
    }
    if (badge) {
      if (!active) {
        badge.textContent = 'no profile';
        badge.className = 'badge badge-unknown';
      } else if (!pool) {
        badge.textContent = 'unreadable';
        badge.className = 'badge badge-unavailable';
      } else {
        badge.textContent = pool.mixPics ? 'Mix Pics on' : 'Mix Pics off';
        badge.className = pool.mixPics ? 'badge badge-available' : 'badge badge-unknown';
      }
    }
  }

  function renderPhotoPanel(pool, active, failed) {
    if (!photoPoolModel) return;
    var body = document.querySelector('[data-photos-rows]');
    setText('[data-photos="limit"]', String(photoPool ? photoPool.MAX_PHOTOS : 500));
    photoPanelControls(pool, active);
    if (!body) return;
    while (body.firstChild) body.removeChild(body.firstChild);

    if (!active) {
      setText('[data-library="photos"]', '-');
      setText('[data-photos="count"]', '-');
      setText('[data-photos="captured"]', '-');
      setText('[data-photos="mix"]', '-');
      body.appendChild(photoPlaceholderCell('Choose a profile to see its parked photos.'));
      if (Date.now() >= photoNoteHoldUntil) writePhotosNote('Choose a profile first.');
      return;
    }
    if (!pool) {
      setText('[data-library="photos"]', '?');
      setText('[data-photos="count"]', '?');
      setText('[data-photos="captured"]', '-');
      setText('[data-photos="mix"]', '-');
      body.appendChild(
        photoPlaceholderCell(
          failed === 'corrupt'
            ? 'The parked photo pool could not be read. It was left untouched.'
            : 'The parked photo pool could not be read.'
        )
      );
      if (Date.now() >= photoNoteHoldUntil) {
        writePhotosNote('The parked photo pool is unreadable; it was left untouched.');
      }
      return;
    }

    setText('[data-library="photos"]', String(pool.photos.length));
    setText('[data-photos="count"]', String(pool.photos.length));
    setText('[data-photos="captured"]', formatCaptured(pool.capturedAt));
    setText('[data-photos="mix"]', pool.mixPics ? 'on' : 'off');

    if (pool.photos.length === 0) {
      body.appendChild(
        photoPlaceholderCell('No parked photos yet. Tick Collect photos in Sources and harvest.')
      );
      if (Date.now() >= photoNoteHoldUntil) {
        writePhotosNote('No parked photos for @' + active.handle + '.');
      }
      return;
    }

    var shown = Math.min(pool.photos.length, 100);
    pool.photos.slice(0, shown).forEach(function (photo) {
      var row = document.createElement('tr');

      var thumbCell = document.createElement('td');
      if (photo.thumb) {
        var img = document.createElement('img');
        img.src = photo.thumb;
        img.alt = '';
        img.width = 44;
        img.height = 44;
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        img.style.objectFit = 'cover';
        img.style.borderRadius = '6px';
        thumbCell.appendChild(img);
      } else {
        thumbCell.textContent = 'no image';
      }
      row.appendChild(thumbCell);

      var author = document.createElement('td');
      author.textContent = photo.author ? '@' + photo.author : 'unknown';
      row.appendChild(author);

      var post = document.createElement('td');
      post.textContent = photo.text.length > 0 ? photo.text.slice(0, 80) : 'status ' + photo.statusId;
      row.appendChild(post);

      var availabilityCell = document.createElement('td');
      availabilityCell.appendChild(availabilityBadge(photo.availability));
      row.appendChild(availabilityCell);

      var used = document.createElement('td');
      var usedLabel = document.createElement('span');
      usedLabel.textContent = photo.used ? 'used' : 'unused';
      used.appendChild(usedLabel);

      var toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'button button-secondary';
      toggle.setAttribute('data-photos-toggle-used', photo.statusId);
      toggle.textContent = photo.used ? 'Mark unused' : 'Mark used';
      used.appendChild(toggle);
      row.appendChild(used);

      var actions = document.createElement('td');
      var remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'button button-secondary';
      remove.setAttribute('data-photos-remove', photo.statusId);
      remove.textContent = 'Remove';
      actions.appendChild(remove);
      row.appendChild(actions);

      body.appendChild(row);
    });

    if (Date.now() >= photoNoteHoldUntil) {
      writePhotosNote(
        'Showing ' +
          shown +
          ' of ' +
          pool.photos.length +
          ' parked photo(s) for @' +
          active.handle +
          '; Mix Pics is ' +
          (pool.mixPics ? 'on' : 'off') +
          '.' +
          (pool.photos.length > 100 ? ' Only the first 100 are rendered.' : '')
      );
    }
  }

  function renderPhotoPool(snapshot, accountsState) {
    if (!photoPoolModel) return;
    var active = accountsState && accountsState.active ? accountsState.active : null;
    if (!active) {
      renderPhotoPanel(null, null, null);
      return;
    }
    var key = photoPoolModel.storeKey(active.handle);
    var entry = key && snapshot && snapshot.entries ? snapshot.entries[key] : null;
    var read = photoPoolModel.readState(entry ? entry.value : null, active.handle);
    if (!read.ok) {
      renderPhotoPanel(null, active, 'corrupt');
      return;
    }
    renderPhotoPanel(read.state, active, null);
  }

  function composeForProfile(profile, libraryState) {
    return readPoolState(profile).then(function (poolRead) {
      var composed = photoPoolModel.composePlan({
        library: libraryState,
        pool: poolRead.ok ? poolRead.state : null,
      });
      // A mix that used photos advances the rotation cursor so the next send
      // leads with a different photo. A failed write never blocks the send;
      // the plan that was just composed still stands.
      if (
        !poolRead.ok ||
        !composed.ok ||
        composed.mixed === 0 ||
        !photoPool ||
        composed.cursor === poolRead.state.cursor
      ) {
        return { composed: composed, poolRead: poolRead };
      }
      var advanced = photoPool.setCursor(poolRead.state, composed.cursor);
      if (!advanced.ok) return { composed: composed, poolRead: poolRead };
      return send({
        type: messages.TYPES.WRITE,
        key: photoPoolModel.storeKey(profile.handle),
        value: advanced.value,
        expectedRevision: poolRead.revision,
      }).then(
        function () {
          return { composed: composed, poolRead: poolRead };
        },
        function () {
          return { composed: composed, poolRead: poolRead };
        }
      );
    });
  }

  function onPhotosToggleUsed(event) {
    if (!photoPoolModel || !photoPool) return;
    var button = event.target.closest('[data-photos-toggle-used]');
    if (!button) return;
    var statusId = button.getAttribute('data-photos-toggle-used');
    activeProfile().then(function (profile) {
      if (!profile) {
        setPhotosNote('Choose a profile first.');
        return;
      }
      readPoolState(profile).then(function (current) {
        if (!current.ok) {
          setPhotosNote('The parked photo pool is unreadable; it was left untouched.');
          return;
        }
        var photo = current.state.photos.filter(function (item) {
          return item.statusId === statusId;
        })[0];
        if (!photo) {
          setPhotosNote('That photo is no longer parked.');
          return;
        }
        var nextUsed = !photo.used;
        poolItemUsed(profile, statusId, nextUsed).then(function (saved) {
          if (!saved) {
            setPhotosNote('Not saved: the parked photo pool could not be updated.');
            return;
          }
          writeLibrary(
            profile,
            function (record) {
              return libraryModel.setUsed(record, statusId, nextUsed);
            },
            'Marked photo ' + statusId + ' as ' + (nextUsed ? 'used' : 'unused') + ' in the pool and Library.'
          );
          setPhotosNote(
            'Marked photo ' +
              statusId +
              (nextUsed ? ' as used: kept out of every mix.' : ' as unused: it can mix again.')
          );
          refresh();
        });
      });
    });
  }

  function onPhotosRemove(event) {
    if (!photoPoolModel || !photoPool) return;
    var button = event.target.closest('[data-photos-remove]');
    if (!button) return;
    var statusId = button.getAttribute('data-photos-remove');
    activeProfile().then(function (profile) {
      if (!profile) {
        setPhotosNote('Choose a profile first.');
        return;
      }
      poolItemRemove(profile, statusId).then(function (saved) {
        if (!saved) {
          setPhotosNote('Not removed: the parked photo pool could not be updated.');
          return;
        }
        writeLibrary(
          profile,
          function (record) {
            return libraryModel.setUsed(record, statusId, true);
          },
          'Removed photo ' + statusId + ' from the parked pool and marked it used in the Library.'
        );
        setPhotosNote(
          'Removed photo ' + statusId + ' from the parked pool and marked it used so the next harvest does not park it again.'
        );
        refresh();
      });
    });
  }

  function onPhotosClear() {
    if (!photoPoolModel || !photoPool) return;
    var button = document.querySelector('[data-photos-clear]');
    if (!button) return;
    if (button.getAttribute('data-confirm') !== 'yes') {
      button.setAttribute('data-confirm', 'yes');
      button.textContent = 'Confirm clear parked photos';
      setPhotosNote(
        'Click again to empty the parked photo pool for this profile. Its photos are marked used in the Library so they never mix.'
      );
      return;
    }
    activeProfile().then(function (profile) {
      if (!profile) {
        setPhotosNote('Choose a profile first.');
        return;
      }
      var state = lastLibraryState;
      var ids =
        state && Array.isArray(state.items)
          ? state.items
              .filter(function (item) {
                return isPhotoItem(item) && item.used !== true;
              })
              .map(function (item) {
                return item.statusId;
              })
          : [];
      mutatePool(profile, function (record) {
        return photoPool.clearPhotos(record);
      }).then(function (saved) {
        if (!saved) {
          setPhotosNote('Not cleared: the parked photo pool could not be updated.');
          return;
        }
        writeLibrary(
          profile,
          function (record) {
            var next = record;
            for (var i = 0; i < ids.length; i += 1) {
              var step = libraryModel.setUsed(next, ids[i], true);
              if (!step.ok) return { ok: false, reason: step.reason };
              next = step.value;
            }
            return { ok: true, value: next };
          },
          'Parked photos cleared; ' + ids.length + ' photo(s) marked used in the Library.'
        );
        setPhotosNote(
          'Parked photo pool cleared for @' +
            profile.handle +
            '; ' +
            ids.length +
            ' photo(s) marked used in the Library so they never mix.'
        );
        refresh();
      });
    });
  }

  function onPhotosMixChange() {
    if (!photoPoolModel || !photoPool) return;
    var input = document.querySelector('[data-photos-mix]');
    if (!input) return;
    var enabled = input.checked === true;
    activeProfile().then(function (profile) {
      if (!profile) {
        input.checked = !enabled;
        return;
      }
      mutatePool(profile, function (record) {
        return photoPool.setMix(record, enabled);
      }).then(function (saved) {
        if (!saved) {
          input.checked = !enabled;
          setPhotosNote('Mix Pics was not saved: the parked photo pool could not be updated.');
          return;
        }
        setPhotosNote(
          enabled
            ? 'Mix Pics on: parked photos fold into Plan and Post Now between links.'
            : 'Mix Pics off: parked photos stay out of Plan and Post Now.'
        );
        refresh();
      });
    });
  }

  function onPhotosRatioChange() {
    if (!photoPoolModel || !photoPool) return;
    var input = document.querySelector('[data-photos-ratio]');
    if (!input) return;
    var read = photoPoolModel.readRatio(input.value);
    if (!read.ok) {
      setPhotosNote('The ratio must be a whole number from 1 to 10.');
      return;
    }
    activeProfile().then(function (profile) {
      if (!profile) return;
      mutatePool(profile, function (record) {
        return photoPool.setRatio(record, read.value);
      }).then(function (saved) {
        if (!saved) {
          setPhotosNote('The ratio was not saved: the parked photo pool could not be updated.');
          return;
        }
        setPhotosNote(
          'One photo after every ' +
            read.value +
            ' link(s); the next send starts again from the first parked photo.'
        );
        refresh();
      });
    });
  }

  function findXTab() {
    return new Promise(function (resolve) {
      try {
        if (typeof chrome === 'undefined' || !chrome.tabs || !chrome.tabs.query) {
          resolve(null);
          return;
        }
        chrome.tabs.query(
          { url: ['https://x.com/*', 'https://twitter.com/*'] },
          function (tabs) {
            void chrome.runtime.lastError;
            resolve(Array.isArray(tabs) && tabs.length > 0 ? tabs[0] : null);
          }
        );
      } catch (_) {
        resolve(null);
      }
    });
  }

  function askHarvest(tab, options, knownIds) {
    return new Promise(function (resolve) {
      try {
        chrome.tabs.sendMessage(
          tab.id,
          {
            type: messages.TYPES.HARVEST,
            limit: options.limit,
            scroll: options.scroll,
            anyPage: options.anyPage,
            unlike: options.unlike === true,
            unbookmark: options.unbookmark === true,
            dryRun: options.dryRun === true,
            photos: options.photos === true,
            knownIds: knownIds,
          },
          function (response) {
            void chrome.runtime.lastError;
            resolve(response && typeof response === 'object' ? response : null);
          }
        );
      } catch (_) {
        resolve(null);
      }
    });
  }

  /** Read-only DM inbox scan of the open conversation tab. No payload. */
  function askDmScan(tab) {
    return new Promise(function (resolve) {
      try {
        chrome.tabs.sendMessage(
          tab.id,
          { type: messages.TYPES.DM_SCAN },
          function (response) {
            void chrome.runtime.lastError;
            resolve(response && typeof response === 'object' ? response : null);
          }
        );
      } catch (_) {
        resolve(null);
      }
    });
  }

  function harvestOptions() {
    var limitInput = document.querySelector('[data-harvest-limit]');
    var scrollInput = document.querySelector('[data-harvest-scroll]');
    var resumeInput = document.querySelector('[data-harvest-resume]');
    var anyPageInput = document.querySelector('[data-harvest-any-page]');
    var unlikeInput = document.querySelector('[data-harvest-unlike]');
    var unbookmarkInput = document.querySelector('[data-harvest-unbookmark]');
    var photosInput = document.querySelector('[data-harvest-photos]');
    var dryRunInput = document.querySelector('[data-harvest-dry-run]');
    var limit = limitInput ? Number(limitInput.value) : 50;
    if (!Number.isSafeInteger(limit) || limit < 1) limit = 50;
    if (limit > 200) limit = 200;
    return {
      limit: limit,
      scroll: scrollInput ? scrollInput.checked !== false : true,
      resume: resumeInput ? resumeInput.checked !== false : true,
      anyPage: anyPageInput ? anyPageInput.checked === true : false,
      unlike: unlikeInput ? unlikeInput.checked === true : false,
      unbookmark: unbookmarkInput ? unbookmarkInput.checked === true : false,
      photos: photosInput ? photosInput.checked === true : false,
      dryRun: dryRunInput ? dryRunInput.checked === true : false,
    };
  }

  function readLibrary(profile) {
    var key = libraryModel.libraryKey(profile.handle);
    return send({ type: messages.TYPES.READ, key: key }).then(function (record) {
      var missing = !record || record.reason === 'missing';
      return {
        record: record,
        key: key,
        ids: record && record.ok === true ? libraryModel.itemIds(record.value) : [],
        missing: missing,
      };
    });
  }

  /**
   * Ask the X tab to unlike / unbookmark the posts this harvest just stored.
   *
   * Runs only after the Library write succeeded, only when the owner ticked
   * the matching box, and only on the surface where the action makes sense
   * (the content script re-checks the page). Returns '' when nothing applies,
   * otherwise a short user-facing sentence appended to the harvest note.
   */
  function cleanupAfterHarvest(profile, options, tab, result, known) {
    var unlike = options.unlike === true;
    var unbookmark = options.unbookmark === true;
    if ((!unlike && !unbookmark) || !tab || !result || !Array.isArray(result.observations)) {
      return Promise.resolve('');
    }
    var core = globalThis.QueuebirdCore;
    if (!core || !core.url || typeof core.url.parseStatusUrl !== 'function') {
      return Promise.resolve('');
    }
    var stored = new Set(known && Array.isArray(known.ids) ? known.ids : []);
    var ids = [];
    var seen = new Set();
    for (var i = 0; i < result.observations.length; i += 1) {
      var href = result.observations[i] && result.observations[i].href;
      if (typeof href !== 'string') continue;
      var parsed = core.url.parseStatusUrl(href);
      if (!parsed || parsed.ok !== true) continue;
      // Only posts that were NOT already in the Library: the owner asked to
      // clean up what a harvest collects, not to touch older entries.
      if (stored.has(parsed.id) || seen.has(parsed.id)) continue;
      seen.add(parsed.id);
      ids.push(parsed.id);
      if (ids.length >= 200) break;
    }
    if (ids.length === 0) return Promise.resolve('');

    return new Promise(function (resolve) {
      try {
        chrome.tabs.sendMessage(
          tab.id,
          {
            type: messages.TYPES.HARVEST_CLEANUP,
            statusIds: ids,
            unlike: unlike,
            unbookmark: unbookmark,
            dryRun: options.dryRun === true,
          },
          function (response) {
            void chrome.runtime.lastError;
            resolve(cleanupNote(response));
          }
        );
      } catch (_) {
        resolve('');
      }
    });
  }

  function cleanupNote(response) {
    if (!response || response.ok !== true) return '';
    if (response.reason === 'dry-run') {
      return 'Dry run: would touch ' + response.planned + ' post(s), nothing was clicked.';
    }
    if (response.reason === 'no-request' || response.planned === 0) return '';
    var parts = [];
    if (response.done) parts.push(response.done + ' changed');
    if (response.already) parts.push(response.already + ' already done');
    if (response.missing) parts.push(response.missing + ' not on screen');
    if (response.failed) parts.push(response.failed + ' failed');
    if (parts.length === 0) return '';
    var sentence = 'Cleanup: ' + parts.join(', ') + '.';
    if (response.stopped) sentence += ' Stopped early (' + response.reason + ').';
    return sentence;
  }

  /**
   * Merge the photo rows of a freshly saved Library into the parked photo
   * pool (`photos:<handle>`). Deduped by status id; a corrupt pool is refused
   * rather than overwritten. Resolves with a short fragment for the harvest
   * note, or '' when nothing changed.
   */
  function storePhotoPoolFromLibrary(profile, libraryValue) {
    if (!photoPoolModel) return Promise.resolve('');
    var key = photoPoolModel.storeKey(profile.handle);
    if (!key) return Promise.resolve('');
    return send({ type: messages.TYPES.READ, key: key }).then(function (record) {
      var missing = !record || record.reason === 'missing';
      if (!record || (record.ok !== true && !missing)) {
        return 'the parked photo pool is unreadable, so no photos were parked';
      }
      var merged = photoPoolModel.mergeFromLibrary({
        record: record.ok === true ? record.value : null,
        library: libraryValue,
        handle: profile.handle,
        now: Date.now(),
      });
      if (!merged.ok) {
        return 'no photos were parked (' + merged.reason + ')';
      }
      if (missing && merged.value.photos.length === 0) {
        // Nothing to park and no pool to create: leave storage untouched.
        return '';
      }
      var unchanged =
        record.ok === true &&
        merged.added === 0 &&
        merged.value.photos.length === record.value.photos.length;
      if (unchanged) {
        return merged.truncated ? 'the parked photo pool is full (500)' : '';
      }
      return send({
        type: messages.TYPES.WRITE,
        key: key,
        value: merged.value,
        expectedRevision: record.ok === true ? record.revision : 0,
      }).then(function (written) {
        if (!written || written.ok !== true) {
          return 'no photos were parked (' + ((written && written.reason) || 'unknown error') + ')';
        }
        if (merged.added > 0) return 'parked ' + merged.added + ' photo(s)';
        if (merged.truncated) return 'the parked photo pool is full (500)';
        return '';
      });
    });
  }

  /**
   * One harvest round against the specified X tab (or the first X tab if
   * not provided), merged into the profile's Library. Resolves with
   * `{ ok, note, added }` either way; the note is user-facing.
   */
  function harvestIntoLibrary(profile, options, tab) {
    return new Promise(function (resolve) {
      if (!tab) {
        findXTab().then(function (foundTab) {
          if (!foundTab) {
            resolve({ ok: false, note: 'Open x.com in a tab first, then harvest. Nothing was read.', added: 0 });
            return;
          }
          harvestOnTab(foundTab);
        });
        return;
      }
      harvestOnTab(tab);

      function harvestOnTab(tab) {
        readLibrary(profile).then(function (known) {
          var knownIds = options.resume ? known.ids.slice(0, 500) : [];
          askHarvest(tab, options, knownIds).then(function (result) {
            if (!result || result.ok !== true) {
              if (result && result.reason === 'surface-unsupported') {
                resolve({
                  ok: false,
                  note: 'This page is not a harvest surface (Home, Bookmarks, Likes, a profile, Search, a List or a Community). Tick "Allow any page" to collect here anyway. Nothing was read.',
                  added: 0,
                });
                return;
              }
              resolve({
                ok: false,
                note: 'Harvest failed: ' + ((result && result.reason) || 'no response from the X tab') + '. Nothing was saved.',
                added: 0,
              });
              return;
            }

            var key = libraryModel.libraryKey(profile.handle);
            send({ type: messages.TYPES.READ, key: key }).then(function (record) {
              var missing = !record || record.reason === 'missing';
              if (!record || (record.ok !== true && !missing)) {
                resolve({ ok: false, note: 'Cannot save: the stored library is unreadable.', added: 0 });
                return;
              }

              var merged = libraryModel.mergeHarvest({
                record: record.ok === true ? record.value : null,
                observations: result.observations,
                handle: profile.handle,
                now: Date.now(),
              });
              if (!merged.ok) {
                resolve({ ok: false, note: 'Not saved: ' + merged.reason + '.', added: 0 });
                return;
              }

              send({
                type: messages.TYPES.WRITE,
                key: key,
                value: merged.value,
                expectedRevision: record.ok === true ? record.revision : 0,
              }).then(function (written) {
                if (!written || written.ok !== true) {
                  resolve({ ok: false, note: 'Not saved: ' + ((written && written.reason) || 'unknown error') + '.', added: 0 });
                  return;
                }
                var scrollNote = result.stats && result.stats.scrolls
                  ? ' after ' + result.stats.scrolls + ' scroll(s)'
                  : '';
                var reached = result.stats && result.stats.truncated
                  ? ' Stopped at the run limit.'
                  : '';
                var note = 'Collected ' + merged.added + ', skipped ' + merged.duplicates + ' duplicate(s), ' + merged.unresolved + ' unresolved' + scrollNote + '.' + reached;
                var skippedPhotos = result.stats && result.stats.photosSkipped > 0
                  ? ' Skipped ' + result.stats.photosSkipped + ' photo post(s) (Collect photos is off).'
                  : '';
                var outcome = {
                  ok: true,
                  note: note,
                  added: merged.added,
                  duplicates: merged.duplicates,
                  unresolved: merged.unresolved,
                };
                // Park the photo rows of what was just stored before cleanup
                // runs. A pool failure never loses the Library save; it is
                // reported in the note instead.
                storePhotoPoolFromLibrary(profile, merged.value).then(function (photoNote) {
                  if (skippedPhotos) outcome.note += skippedPhotos;
                  if (photoNote) outcome.note += ' Photos: ' + photoNote + '.';
                  // Cleanup only runs once the posts are safely stored: a failed
                  // save must never cost the owner a like or a bookmark.
                  cleanupAfterHarvest(profile, options, tab, result, known).then(function (cleanupNote) {
                    if (cleanupNote) outcome.note += ' ' + cleanupNote;
                    resolve(outcome);
                  });
                });
              });
            });
          });
        });
      }
    });
  }

  function onHarvestRun() {
    if (!libraryModel) return;
    var options = harvestOptions();
    activeProfile().then(function (profile) {
      if (!profile) {
        setHarvestNote('Choose a profile first.');
        return;
      }
      var pGate = proxyGate(profile);
      if (!pGate.ok) {
        setHarvestNote(proxyBlockText(pGate.reason));
        return;
      }

      setHarvestNote('Reading the open X tab...');
      harvestIntoLibrary(profile, options).then(function (outcome) {
        setHarvestNote(outcome.note);
        if (outcome.ok) {
          recordAudit('harvest-completed', 'info', 'Harvested ' + outcome.added + ' post(s)', {
            added: outcome.added,
            duplicates: outcome.duplicates,
            unresolved: outcome.unresolved,
          });
          refresh();
        }
      });
    });
  }

  /*
   * Like / save run controls (Sources workspace).
   *
   * A real write tool, gated like publish: an active profile, the confirmed
   * identity, an explicit tick-box, and a run summary when it finishes. The
   * stop button works while the run is in flight through a separate message.
   */

  function setLikeNote(text) {
    var node = document.getElementById('like-note');
    if (node) node.textContent = text;
  }

  function likeButtons() {
    return {
      start: document.querySelector('[data-like-start]'),
      stop: document.querySelector('[data-like-stop]'),
      confirm: document.querySelector('[data-like-confirm]'),
    };
  }

  var likeInFlightState = false;

  function setLikeRunning(running) {
    likeInFlightState = running;
    var buttons = likeButtons();
    if (buttons.start) buttons.start.disabled = running;
    if (buttons.stop) buttons.stop.disabled = !running;
  }

  function likeReason(reason) {
    var known = {
      'no-x-tab': 'No X tab is open. Open x.com in a tab and try again.',
      'already-running': 'A like/save run is already in progress.',
      'identity-unconfirmed': 'The X tab does not show a signed-in handle.',
      'identity-mismatch': 'The X tab shows a different account than the confirmed one.',
      'invalid-confirm': 'Tick the confirmation first.',
      'selectors-unavailable': 'The page adapter is not loaded. Reload the X tab.',
      'core-unavailable': 'The page adapter is not loaded. Reload the X tab.',
      'verification-failed': 'Three actions in a row did not register; X may have changed its buttons. The run stopped to avoid noise.',
    };
    return known[reason] || 'The run ended (' + reason + ').';
  }

  function readLikeUsage() {
    return send({ type: messages.TYPES.READ, key: 'likes-usage' }).then(function (record) {
      var missing = !record || record.reason === 'missing';
      return {
        record: record && record.ok === true ? record.value : null,
        revision: record && record.ok === true ? record.revision : 0,
        missing: missing,
      };
    });
  }

  function writeLikeUsage(usage, revision) {
    return send({
      type: messages.TYPES.WRITE,
      key: 'likes-usage',
      value: usage,
      expectedRevision: revision,
    });
  }

  function onLikeStart() {
    var options = {
      count: Number((document.querySelector('[data-like-count]') || {}).value),
      like: (document.querySelector('[data-like-like]') || {}).checked === true,
      bookmark: (document.querySelector('[data-like-bookmark]') || {}).checked === true,
      rails: (document.querySelector('[data-like-rails]') || {}).checked !== false,
      confirmed: (document.querySelector('[data-like-confirm]') || {}).checked === true,
    };

    if (!options.like && !options.bookmark) {
      setLikeNote('Tick Like or Save (or both) — nothing to do otherwise.');
      return;
    }
    if (!Number.isSafeInteger(options.count) || options.count < 1) {
      setLikeNote('Set how many posts to act on (a whole number, at least 1).');
      return;
    }
    if (!options.confirmed) {
      setLikeNote('Tick the confirmation first: these are real actions on X.');
      return;
    }

    activeProfile().then(function (profile) {
      if (!profile) {
        setLikeNote('Choose a profile first.');
        return;
      }
      var gate = accounts.identityGate({ active: profile }, detectedIdentity());
      if (!gate.ok) {
        setLikeNote(identityBlockText(gate.reason));
        return;
      }
      var pGate = proxyGate(profile);
      if (!pGate.ok) {
        setLikeNote(proxyBlockText(pGate.reason));
        return;
      }

      readLikeUsage().then(function (usage) {
        var ceiling = likeModel ? likeModel.DEFAULT_CEILING : null;
        var remaining = likeModel
          ? likeModel.remainingDay(usage.record, options.rails ? ceiling : null, Date.now())
          : Infinity;
        if (options.rails && remaining <= 0) {
          setLikeNote(
            'The day ceiling (' + ceiling + ' like/save actions today) is used up. The counter resets tomorrow, or untick the safety rails to run anyway.'
          );
          return;
        }

        var allowed = options.count;
        if (options.rails) {
          allowed = Math.min(allowed, remaining);
          if (allowed < options.count) {
            setLikeNote(
              'The safety rails trim this run to ' + allowed + ' (day ceiling ' + ceiling + ', ' + remaining + ' left today).'
            );
          }
        }

        setLikeNote('Starting: like/save from the current position for @' + profile.handle + '...');
        findXTab().then(function (tab) {
          if (!tab) {
            setLikeNote('Open x.com in a tab first, then start the run.');
            return;
          }

          setLikeRunning(true);
          var startedAt = Date.now();
          try {
            chrome.tabs.sendMessage(
              tab.id,
              {
                type: messages.TYPES.LIKE,
                count: allowed,
                like: options.like,
                bookmark: options.bookmark,
                handle: profile.handle,
                confirm: true,
                rails: options.rails,
              },
              function (result) {
                void chrome.runtime.lastError;
                setLikeRunning(false);
                var confirmBox = document.querySelector('[data-like-confirm]');
                if (confirmBox) confirmBox.checked = false;

                if (!result || result.ok !== true) {
                  setLikeNote(
                    likeReason(result ? result.reason : 'no-response') +
                      ' Nothing further was done.'
                  );
                  recordAudit('like-run-refused', 'warn', 'Like/save run refused', {
                    reason: result ? result.reason : 'no-response',
                  });
                  return;
                }

                if (likeModel && result.handled > 0) {
                  var next = likeModel.nextUsage({
                    record: usage.record,
                    handled: result.handled,
                    now: Date.now(),
                  });
                  if (next.ok) writeLikeUsage(next.value, usage.revision);
                }

                var parts = [];
                if (result.stopped) {
                  parts.push(
                    result.stopReason === 'user-stop'
                      ? 'Stopped by you'
                      : 'Stopped: ' + result.stopReason
                  );
                }
                parts.push(
                  'acted on ' + result.handled + ' post(s)'
                );
                if (result.liked > 0) parts.push(result.liked + ' liked');
                if (result.bookmarked > 0) parts.push(result.bookmarked + ' saved');
                if (result.skippedAlready > 0) {
                  parts.push(result.skippedAlready + ' already done (skipped)');
                }
                if (result.noId > 0) parts.push(result.noId + ' without an id');
                if (result.cappedByRails) {
                  parts.push('run capped at 50 by the safety rails');
                }
                if (likeModel && options.rails) {
                  var after = likeModel.remainingDay(
                    likeModel.nextUsage({ record: usage.record, handled: result.handled, now: Date.now() }).value,
                    ceiling,
                    Date.now()
                  );
                  parts.push(after + ' left today');
                }
                parts.push(
                  Math.round((Date.now() - startedAt) / 1000) + 's'
                );
                setLikeNote(parts.join(', ') + '.');
                recordAudit('like-run-completed', 'info', 'Like/save run finished', {
                  handled: result.handled,
                  liked: result.liked,
                  bookmarked: result.bookmarked,
                  skippedAlready: result.skippedAlready,
                  stopped: result.stopped === true,
                });
              }
            );
          } catch (_) {
            setLikeRunning(false);
            setLikeNote('The X tab did not answer. Reload it and try again.');
          }
        });
      });
    });
  }

  function onLikeStop() {
    findXTab().then(function (tab) {
      if (!tab) {
        setLikeNote('No X tab is open; nothing to stop.');
        return;
      }
      try {
        chrome.tabs.sendMessage(tab.id, { type: messages.TYPES.LIKE_STOP }, function () {
          void chrome.runtime.lastError;
        });
      } catch (_) {
        // The run summary will report what happened.
      }
      setLikeNote('Stopping after the current post...');
    });
  }

  function bindLike() {
    var start = document.querySelector('[data-like-start]');
    if (start) {
      start.addEventListener('click', onLikeStart);
      start.disabled = true;
    }
    var stop = document.querySelector('[data-like-stop]');
    if (stop) {
      stop.addEventListener('click', onLikeStop);
      stop.disabled = true;
    }
    var confirm = document.querySelector('[data-like-confirm]');
    if (confirm) {
      confirm.addEventListener('change', function () {
        if (likeInFlightState) return;
        var buttons = likeButtons();
        if (buttons.start) buttons.start.disabled = !confirm.checked;
      });
    }
  }

  /*
   * Saved harvest accounts: a rights holder and their employees, walked one
   * by one. Read-only: the walk only navigates and harvests.
   */

  var sourceWalkStop = false;
  var sourceWalkInterval = null;
  var sourceWalkDeadline = 0;
  var sourceWalkDeadlineIndex = -1;
  var sourceWalkStalled = false;

  function armWalkWatchdog(queue, index, walkButton, stopButton) {
    sourceWalkDeadlineIndex = index;
    sourceWalkDeadline = Date.now() + 120000;
    sourceWalkStalled = false;
    if (sourceWalkInterval) clearInterval(sourceWalkInterval);
    sourceWalkInterval = setInterval(function () {
      // A broken promise chain (a dead message channel after a tab reload)
      // can freeze the walk; this interval is the independent recovery.
      if (Date.now() < sourceWalkDeadline) return;
      if (index !== sourceWalkDeadlineIndex || sourceWalkStalled) return;
      sourceWalkStalled = true;
      if (sourceWalkInterval) {
        clearInterval(sourceWalkInterval);
        sourceWalkInterval = null;
      }
      setSourceNote(
        'The walk stalled on @' + (queue[index] || '?') + ' (the X tab may have reloaded). Reload the dashboard tab and start again — everything already collected is kept.'
      );
      if (walkButton) walkButton.disabled = false;
      if (stopButton) stopButton.disabled = true;
    }, 15000);
  }

  function disarmWalkWatchdog() {
    if (sourceWalkInterval) {
      clearInterval(sourceWalkInterval);
      sourceWalkInterval = null;
    }
    sourceWalkStalled = false;
  }

  function setSourceNote(text) {
    var node = document.getElementById('source-list-note');
    if (node) node.textContent = text;
  }

  function sourceListKey(profile) {
    return 'source-list::' + profile.handle;
  }

  function readSourceList(profile) {
    return send({ type: messages.TYPES.READ, key: sourceListKey(profile) }).then(function (record) {
      var missing = !record || record.reason === 'missing';
      var value = record && record.ok === true ? record.value : null;
      var parsed = sourceList.parseList(value);
      return {
        ok: parsed.ok,
        list: parsed.list,
        reason: parsed.reason,
        revision: record && record.ok === true ? record.revision : 0,
        missing: missing,
      };
    });
  }

  function writeSourceList(profile, list, revision) {
    return send({
      type: messages.TYPES.WRITE,
      key: sourceListKey(profile),
      value: list,
      expectedRevision: revision,
    });
  }

  function renderSourceRows(profile) {
    var body = document.querySelector('[data-source-rows]');
    if (!body) return;
    while (body.firstChild) body.removeChild(body.firstChild);
    if (!profile) {
      var none = document.createElement('tr');
      var noneCell = document.createElement('td');
      noneCell.colSpan = 2;
      noneCell.textContent = 'No saved accounts yet.';
      none.appendChild(noneCell);
      body.appendChild(none);
      return;
    }
    readSourceList(profile).then(function (state) {
      if (!state.ok) {
        var bad = document.createElement('tr');
        var badCell = document.createElement('td');
        badCell.colSpan = 2;
        badCell.textContent = 'The saved list could not be read (' + state.reason + ').';
        bad.appendChild(badCell);
        body.appendChild(bad);
        return;
      }
      var handles = sourceList.handles(state.list);
      if (handles.length === 0) {
        var row = document.createElement('tr');
        var cell = document.createElement('td');
        cell.colSpan = 2;
        cell.textContent = 'No saved accounts yet.';
        row.appendChild(cell);
        body.appendChild(row);
        return;
      }
      handles.forEach(function (handle) {
        var row = document.createElement('tr');
        var name = document.createElement('td');
        name.textContent = '@' + handle;
        row.appendChild(name);
        var actions = document.createElement('td');
        var remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'button button-secondary';
        remove.setAttribute('data-source-remove', handle);
        remove.textContent = 'Remove';
        actions.appendChild(remove);
        row.appendChild(actions);
        body.appendChild(row);
      });
    });
  }

  function onSourceAdd() {
    var input = document.querySelector('[data-source-add]');
    if (!input) return;
    activeProfile().then(function (profile) {
      if (!profile) {
        setSourceNote('Choose a profile first.');
        return;
      }
      readSourceList(profile).then(function (state) {
        if (!state.ok) {
          setSourceNote('The saved list is unreadable (' + state.reason + '); it was left untouched.');
          return;
        }
        var result = sourceList.addHandle(state.list, input.value);
        if (!result.ok) {
          var known = {
            'invalid-handle': 'That is not an X handle. Use the name after @, or paste the profile URL.',
            duplicate: 'That account is already on the list.',
            'list-full': 'The list is full (100 accounts).',
          };
          setSourceNote(known[result.reason] || 'Not added: ' + result.reason + '.');
          return;
        }
        writeSourceList(profile, result.list, state.revision).then(function (written) {
          if (written && written.ok === true) {
            setSourceNote('Added @' + sourceList.normalizeHandle(input.value) + '.');
            input.value = '';
            renderSourceRows(profile);
          } else {
            setSourceNote('Not saved: ' + ((written && written.reason) || 'unknown error') + '.');
          }
        });
      });
    });
  }

  function onSourceRemove(event) {
    var button = event.target.closest('[data-source-remove]');
    if (!button) return;
    var handle = button.getAttribute('data-source-remove');
    activeProfile().then(function (profile) {
      if (!profile) {
        setSourceNote('Choose a profile first.');
        return;
      }
      readSourceList(profile).then(function (state) {
        if (!state.ok) {
          setSourceNote('The saved list is unreadable; it was left untouched.');
          return;
        }
        var result = sourceList.removeHandle(state.list, handle);
        if (!result.ok || !result.removed) {
          setSourceNote('That account is not on the list.');
          return;
        }
        writeSourceList(profile, result.list, state.revision).then(function (written) {
          if (written && written.ok === true) {
            setSourceNote('Removed @' + handle + '.');
            renderSourceRows(profile);
          } else {
            setSourceNote('Not saved: ' + ((written && written.reason) || 'unknown error') + '.');
          }
        });
      });
    });
  }

  function onSourceHarvestAll() {
    if (!libraryModel || typeof sourceList.handles !== 'function') return;
    var walkOptions = {
      limit: 25,
      scroll: true,
      resume: true,
      anyPage: false,
    };
    activeProfile().then(function (profile) {
      if (!profile) {
        setSourceNote('Choose a profile first.');
        return;
      }
      var pGate = proxyGate(profile);
      if (!pGate.ok) {
        setSourceNote(proxyBlockText(pGate.reason));
        return;
      }
      readSourceList(profile).then(function (state) {
        if (!state.ok) {
          setSourceNote('The saved list is unreadable; nothing was walked.');
          return;
        }
        var queue = sourceList.handles(state.list);
        if (queue.length === 0) {
          setSourceNote('No saved accounts to walk. Add the rights holder and their employees first.');
          return;
        }

        sourceWalkStop = false;
        var stopButton = document.querySelector('[data-source-walk-stop]');
        var walkButton = document.querySelector('[data-source-harvest-all]');
        if (walkButton) walkButton.disabled = true;
        if (stopButton) stopButton.disabled = false;
        disarmWalkWatchdog();

        var index = 0;
        var total = 0;

        function step() {
          if (sourceWalkStop || index >= queue.length || sourceWalkStalled) {
            disarmWalkWatchdog();
            if (walkButton) walkButton.disabled = false;
            if (stopButton) stopButton.disabled = true;
            setSourceNote(
              (sourceWalkStop ? 'Walk stopped. ' : 'Walk finished. ') +
                index +
                ' of ' +
                queue.length +
                ' account(s), ' +
                total +
                ' post(s) collected in total.'
            );
            recordAudit('source-walk', 'info', 'Harvest walk finished', {
              accounts: index,
              collected: total,
              stopped: sourceWalkStop,
            });
            refresh();
            return;
          }
          var handle = queue[index];
          setSourceNote(
            'Walking ' + (index + 1) + ' of ' + queue.length + ': @' + handle + '...'
          );
          armWalkWatchdog(queue, index, walkButton, stopButton);
          findXTab().then(function (tab) {
            if (!tab) {
              setSourceNote('No X tab is open. Open x.com and start the walk again.');
              if (walkButton) walkButton.disabled = false;
              if (stopButton) stopButton.disabled = true;
              return;
            }
            try {
              chrome.tabs.update(tab.id, { url: 'https://x.com/' + handle });
            } catch (_) {
              setSourceNote('The X tab could not be navigated. The walk stopped.');
              if (walkButton) walkButton.disabled = false;
              if (stopButton) stopButton.disabled = true;
              return;
            }
            sleep(6000).then(function () {
              // A page reload during a long harvest silently kills the message
              // channel, so the walk races a timeout instead of hanging.
              var harvest = harvestIntoLibrary(profile, walkOptions).then(function (outcome) {
                return { outcome: outcome, timedOut: false };
              });
              var timer = sleep(90000).then(function () {
                return {
                  outcome: {
                    ok: false,
                    note: 'no answer in 90s (the tab may have reloaded); the walk moved on',
                    added: 0,
                  },
                  timedOut: true,
                };
              });
              Promise.race([harvest, timer]).then(
                function (settled) {
                  var outcome = settled.outcome;
                  index += 1;
                  total += outcome.ok ? outcome.added : 0;
                  setSourceNote(
                    '@' + handle + ': ' + outcome.note + ' (' + index + '/' + queue.length + ')'
                  );
                  recordAudit('source-walk-account', 'info', 'Walked @' + handle, {
                    handle: handle,
                    added: outcome.ok ? outcome.added : 0,
                    timedOut: settled.timedOut === true,
                  });
                  sleep(3000).then(step);
                },
                function (error) {
                  // One bad account must never freeze the whole walk: report it,
                  // count it, and move on to the next handle.
                  var reason = (error && (error.message || error.reason)) || 'unexpected error';
                  index += 1;
                  setSourceNote(
                    '@' + handle + ' failed (' + reason + '); the walk moved on. (' +
                      index + '/' + queue.length + ')'
                  );
                  recordAudit('source-walk-account', 'warn', 'Walk failed on @' + handle, {
                    handle: handle,
                    reason: reason,
                  });
                  sleep(3000).then(step);
                }
              );
            }, function (error) {
              var reason = (error && error.message) || 'unexpected error';
              setSourceNote(
                'The walk could not open @' + handle + ' (' + reason + '). The walk stopped.'
              );
              if (walkButton) walkButton.disabled = false;
              if (stopButton) stopButton.disabled = true;
              disarmWalkWatchdog();
            });
          });
        }

        step();
      }, function (error) {
        var reason = (error && error.message) || 'unexpected error';
        setSourceNote('The walk could not start (' + reason + '). Nothing was changed.');
      });
    }, function (error) {
      var reason = (error && error.message) || 'unexpected error';
      setSourceNote('The walk could not start (' + reason + '). Nothing was changed.');
    });
  }

  function onSourceWalkStop() {
    sourceWalkStop = true;
    setSourceNote('Stopping after the current account...');
  }

  function bindSourceList() {
    var add = document.querySelector('[data-source-add-button]');
    if (add) add.addEventListener('click', onSourceAdd);
    var rows = document.querySelector('[data-source-rows]');
    if (rows) rows.addEventListener('click', onSourceRemove);
    var walk = document.querySelector('[data-source-harvest-all]');
    if (walk) walk.addEventListener('click', onSourceHarvestAll);
    var stop = document.querySelector('[data-source-walk-stop]');
    if (stop) {
      stop.addEventListener('click', onSourceWalkStop);
      stop.disabled = true;
    }
  }

  /*
   * Post Now — immediate posting from the queue with a weighted caption pool.
   *
   * One click posts N posts, one after another, each verified before the next
   * starts. The queue is the Library's unused, non-dead ids; when it runs dry
   * the run harvests Bookmarks to refill and continues. Captions come from
   * the weighted pool saved per profile.
   */

  var postNowRunning = false;
  var postNowStopRequested = false;

  function setPostNowNote(text) {
    var node = document.getElementById('postnow-note');
    if (node) node.textContent = text;
  }

  function setPostNowCaptionsNote(text) {
    var node = document.getElementById('postnow-captions-note');
    if (node) node.textContent = text;
  }

  function captionsKey(profile) {
    return 'captions::' + profile.handle;
  }

  function readCaptions(profile) {
    return send({ type: messages.TYPES.READ, key: captionsKey(profile) }).then(function (record) {
      var missing = !record || record.reason === 'missing';
      var value = record && record.ok === true ? record.value : null;
      var read = captionModel ? captionModel.readRecord(value) : { ok: true, record: { pool: [], ownMedia: [] }, reason: 'ok' };
      if (!read.ok) {
        return {
          pool: [],
          ownMedia: [],
          revision: record && record.ok === true ? record.revision : 0,
          missing: missing,
          corrupt: true,
          reason: read.reason,
        };
      }
      return {
        pool: read.record.pool,
        ownMedia: read.record.ownMedia,
        revision: record && record.ok === true ? record.revision : 0,
        missing: missing,
        corrupt: false,
        reason: read.reason,
      };
    });
  }

  function writeCaptions(profile, pool, ownMedia, revision) {
    var value = captionModel
      ? captionModel.writeRecord(pool, ownMedia)
      : { version: 1, pool: pool, ownMedia: ownMedia || [] };
    if (value === null) {
      return Promise.resolve({ ok: false, reason: 'invalid-record' });
    }
    return send({
      type: messages.TYPES.WRITE,
      key: captionsKey(profile),
      value: value,
      expectedRevision: revision,
    });
  }

  var CAPTION_LINE_REASONS = {};
  CAPTION_LINE_REASONS[captionModel ? captionModel.BAD_WEIGHT : 'bad-weight'] =
    'the weight after the pipe must be a whole number, and the last field must be photo, video, text or a clip name.';
  CAPTION_LINE_REASONS[captionModel ? captionModel.DUPLICATE_TEXT : 'duplicate-text'] =
    'that caption is already in the pool (same text, same media). Remove one.';
  CAPTION_LINE_REASONS[captionModel ? captionModel.INVALID_INPUT : 'invalid-input'] =
    'the caption text before the pipe cannot be empty.';
  CAPTION_LINE_REASONS[captionModel ? captionModel.LINE_TOO_LONG : 'line-too-long'] =
    'that line is too long.';
  CAPTION_LINE_REASONS[captionModel ? captionModel.BAD_MEDIA : 'bad-media'] =
    'that caption could not be read.';

  function onSaveCaptions() {
    var textarea = document.querySelector('[data-postnow-captions]');
    if (!textarea) return;
    activeProfile().then(function (profile) {
      if (!profile) {
        setPostNowCaptionsNote('Choose a profile first.');
        return;
      }
      var parsed = captionModel ? captionModel.parsePoolText(textarea.value) : { ok: true, pool: [] };
      if (!parsed.ok) {
        setPostNowCaptionsNote(
          'Line ' + parsed.line + ': ' +
            (CAPTION_LINE_REASONS[parsed.reason] || 'that line could not be read.')
        );
        return;
      }
      if (parsed.pool.length === 0) {
        setPostNowCaptionsNote('The pool is empty — add at least one caption.');
        return;
      }
      readCaptions(profile).then(function (current) {
        if (current.corrupt) {
          setPostNowCaptionsNote('The stored pool could not be read; it was left untouched.');
          return;
        }
        writeCaptions(profile, parsed.pool, current.ownMedia, current.revision).then(function (written) {
          if (written && written.ok === true) {
            captionsLoadedHandle = profile.handle;
            setPostNowCaptionsNote('Saved ' + parsed.pool.length + ' caption(s) for @' + profile.handle + '.');
          } else {
            setPostNowCaptionsNote('Not saved: ' + ((written && written.reason) || 'unknown error') + '.');
          }
        });
      });
    });
  }

  function setPostNowOwnMediaNote(text) {
    var node = document.getElementById('postnow-own-media-note');
    if (node) node.textContent = text;
  }

  function renderRotationLine(saved) {
    var node = document.querySelector('[data-postnow-rotation]');
    if (!node) return;
    var entries = saved && Array.isArray(saved.ownMedia) ? saved.ownMedia : [];
    if (entries.length === 0) {
      node.textContent = 'no clips saved';
      return;
    }
    var used = entries.filter(function (entry) {
      return entry.used === true;
    }).length;
    node.textContent = used + ' of ' + entries.length + ' used' +
      (used === entries.length ? ' — the next run reshuffles' : '');
  }

  function onSaveOwnMedia() {
    var textarea = document.querySelector('[data-postnow-own-media]');
    if (!textarea) return;
    activeProfile().then(function (profile) {
      if (!profile) {
        setPostNowOwnMediaNote('Choose a profile first.');
        return;
      }
      var parsed = captionModel ? captionModel.parseOwnMediaText(textarea.value) : { ok: true, entries: [] };
      if (!parsed.ok) {
        setPostNowOwnMediaNote(
          'Line ' + parsed.line + ': ' +
            (parsed.reason === (captionModel ? captionModel.DUPLICATE_KEY : 'duplicate-key')
              ? 'that clip name is already in the list. Remove one.'
              : 'the link after the pipe must start with https:// or /.')
        );
        return;
      }
      readCaptions(profile).then(function (current) {
        if (current.corrupt) {
          setPostNowOwnMediaNote('The stored pool could not be read; it was left untouched.');
          return;
        }
        // Saving the list starts the rotation over: every clip is unused again.
        var fresh = parsed.entries.map(function (entry) {
          return { key: entry.key, url: entry.url, used: false };
        });
        writeCaptions(profile, current.pool, fresh, current.revision).then(function (written) {
          if (written && written.ok === true) {
            captionsLoadedHandle = profile.handle;
            renderRotationLine({ ownMedia: fresh });
            setPostNowOwnMediaNote(
              'Saved ' + fresh.length + ' clip(s) for @' + profile.handle + '; the rotation starts over.'
            );
          } else {
            setPostNowOwnMediaNote('Not saved: ' + ((written && written.reason) || 'unknown error') + '.');
          }
        });
      });
    });
  }

  function onResetRotation() {
    activeProfile().then(function (profile) {
      if (!profile) {
        setPostNowOwnMediaNote('Choose a profile first.');
        return;
      }
      readCaptions(profile).then(function (current) {
        if (current.corrupt) {
          setPostNowOwnMediaNote('The stored pool could not be read; it was left untouched.');
          return;
        }
        if (current.ownMedia.length === 0) {
          setPostNowOwnMediaNote('No clips are saved yet.');
          return;
        }
        var fresh = current.ownMedia.map(function (entry) {
          return { key: entry.key, url: entry.url, used: false };
        });
        writeCaptions(profile, current.pool, fresh, current.revision).then(function (written) {
          if (written && written.ok === true) {
            renderRotationLine({ ownMedia: fresh });
            setPostNowOwnMediaNote('Rotation reset: all ' + fresh.length + ' clip(s) are unused again.');
          } else {
            setPostNowOwnMediaNote('Not reset: ' + ((written && written.reason) || 'unknown error') + '.');
          }
        });
      });
    });
  }

  /**
   * Fill the two textareas and the rotation line from storage. Only runs when
   * the active profile changes, so typing is never wiped by a refresh.
   */
  function renderCaptions(accountsState) {
    var active = accountsState && accountsState.active ? accountsState.active : null;
    var poolBox = document.querySelector('[data-postnow-captions]');
    var ownBox = document.querySelector('[data-postnow-own-media]');
    if (!active || !poolBox || !ownBox) return;
    if (captionsLoadedHandle === active.handle) return;
    captionsLoadedHandle = active.handle;
    readCaptions(active).then(function (saved) {
      if (captionsLoadedHandle !== active.handle) return;
      if (saved.corrupt) {
        setPostNowCaptionsNote('The stored pool could not be read; it was left untouched.');
        setPostNowOwnMediaNote('The stored pool could not be read; it was left untouched.');
        return;
      }
      poolBox.value = captionModel ? captionModel.formatPool(saved.pool) : '';
      ownBox.value = captionModel ? captionModel.formatOwnMedia(saved.ownMedia) : '';
      renderRotationLine(saved);
      if (saved.pool.length > 0) {
        setPostNowCaptionsNote('');
      }
    });
  }

  function onPostNow() {
    var countInput = document.querySelector('[data-postnow-count]');
    var confirm = document.querySelector('[data-postnow-confirm]');
    var start = document.querySelector('[data-postnow-start]');
    var stop = document.querySelector('[data-postnow-stop]');

    var count = Number(countInput ? countInput.value : 0);
    if (!Number.isSafeInteger(count) || count < 1) {
      setPostNowNote('Set how many posts to publish (a whole number, at least 1).');
      return;
    }
    if (!confirm || !confirm.checked) {
      setPostNowNote('Tick the confirmation first: these are real posts on X.');
      return;
    }

    activeProfile().then(function (profile) {
      if (!profile) {
        setPostNowNote('Choose a profile first.');
        return;
      }
      var gate = accounts.identityGate({ active: profile }, detectedIdentity());
      if (!gate.ok) {
        setPostNowNote(identityBlockText(gate.reason));
        return;
      }
      var pGate = proxyGate(profile);
      if (!pGate.ok) {
        setPostNowNote(proxyBlockText(pGate.reason));
        return;
      }

      readCaptions(profile).then(function (saved) {
        if (saved.corrupt) {
          setPostNowNote('The caption pool could not be read; it was left untouched.');
          return;
        }
        var captionOnlyBox = document.querySelector('[data-postnow-caption-only]');
        var ownMediaBox = document.querySelector('[data-postnow-use-own-media]');
        var useOwnMedia = !!ownMediaBox && ownMediaBox.checked;
        var captionOnly = Number(captionOnlyBox ? captionOnlyBox.value : 0);
        if (!Number.isSafeInteger(captionOnly) || captionOnly < 0) {
          setPostNowNote('Caption-only posts must be a whole number, 0 or more.');
          return;
        }
        if (captionOnly > count) {
          setPostNowNote('Caption-only posts cannot be more than Posts to publish.');
          return;
        }
        var linkedTotal = count - captionOnly;

        // Own-media rotation is marked used before the first post: a run that
        // dies halfway must not hand out the same clips again.
        var ownPicks = [];
        var ownSkipped = 0;
        var ownReshuffled = false;
        if (useOwnMedia) {
          if (saved.ownMedia.length === 0) {
            setPostNowNote(
              'Save own media first (open "Own media rotation" above), or untick the box to use the Library.'
            );
            return;
          }
          var rotation = captionCore
            ? captionCore.rotateOwnMedia({
                entries: saved.ownMedia,
                count: linkedTotal,
                seed: Date.now() >>> 0,
              })
            : { ok: false, reason: 'no-core', picks: [], entries: [], reshuffled: false };
          if (!rotation.ok) {
            setPostNowNote('The own-media list could not be read: ' + rotation.reason + '.');
            return;
          }
          ownPicks = rotation.picks.filter(function (pick) {
            return typeof pick.url === 'string' && pick.url.length > 0;
          });
          ownSkipped = rotation.picks.length - ownPicks.length;
          ownReshuffled = rotation.reshuffled === true;
          writeCaptions(profile, saved.pool, rotation.entries, saved.revision).then(function (written) {
            if (written && written.ok === true) renderRotationLine({ ownMedia: rotation.entries });
          });
        }

        var captionOnlyItems = captionModel
          ? captionModel.captionOnlySlots(captionOnly)
          : (function () {
              var slots = [];
              for (var c = 0; c < captionOnly; c += 1) slots.push({ captionOnly: true });
              return slots;
            })();

        findXTab().then(function (tab) {
          if (!tab) {
            setPostNowNote('Open x.com in a tab first, then Post Now.');
            return;
          }

          postNowRunning = true;
          postNowStopRequested = false;
          if (start) start.disabled = true;
          if (stop) stop.disabled = false;
          setPostNowNote('Preparing ' + count + ' post(s) for @' + profile.handle + '...');

          readLibrary(profile).then(function (library) {
            // readLibrary() returns the worker envelope {ok, value, revision};
            // buildLibraryState() wants the library record itself. Passing the
            // envelope made parseLibrary() fail, so the queue was always empty
            // and every run ended with "the Library ran dry" (Run B, 2026-12-18).
            var queue = [];
            function loadQueue(libraryRecord) {
              var state = libraryModel.buildLibraryState({
                record: libraryRecord,
                handle: profile.handle,
              });
              if (!state || state.state !== libraryModel.OK) return Promise.resolve([]);
              return composeForProfile(profile, state).then(function (result) {
                return result.composed.ok ? result.composed.items : [];
              });
            }

            function refillIfNeeded() {
              if (queue.length >= linkedTotal) return Promise.resolve(null);
              setPostNowNote('The Library is short — harvesting Bookmarks to top up...');
              try {
                chrome.tabs.update(tab.id, { url: 'https://x.com/i/history' });
              } catch (_) {
                return Promise.resolve(null);
              }
              return sleep(8000).then(function () {
                return harvestIntoLibrary(profile, {
                  limit: Math.min(100, Math.max(1, linkedTotal) * 3),
                  scroll: true,
                  resume: true,
                  anyPage: false,
                }, tab).then(function () {
                  // Post Now needs the inline composer, which only exists on
                  // the Home timeline. Return the tab there before posting.
                  try {
                    chrome.tabs.update(tab.id, { url: 'https://x.com/home' });
                  } catch (_) {
                    // Keep going; the next step will report the real failure.
                  }
                  return sleep(4000).then(function () {
                    return readLibrary(profile).then(function (refreshed) {
                      if (refreshed.record && refreshed.record.ok === true) {
                        return loadQueue(refreshed.record.value).then(function (items) {
                          queue = items;
                        });
                      }
                      return null;
                    });
                  });
                });
              });
            }

            var initialQueue = library.record && library.record.ok === true
              ? loadQueue(library.record.value)
              : Promise.resolve([]);
            initialQueue.then(function (items) {
              queue = items;
              return refillIfNeeded();
            }).then(function () {
              // The plan is built once the queue is known, so a Library photo
              // or video row asks for its own caption group.
              var queueSlots = [];
              if (!useOwnMedia) {
                for (var q = 0; q < Math.min(queue.length, linkedTotal); q += 1) {
                  queueSlots.push(captionModel ? captionModel.slotForItem(queue[q]) : { media: 'any' });
                }
              }
              var planItems = (useOwnMedia
                ? (captionModel ? captionModel.ownMediaSlots(ownPicks) : [])
                : queueSlots
              ).concat(captionOnlyItems);
              var planResult = globalThis.QueuebirdCore['caption-pool'].buildPlan({
                captions: saved.pool,
                count: count,
                seed: Date.now() >>> 0,
                items: planItems.length > 0 ? planItems : undefined,
              });
              if (!planResult.ok) {
                setPostNowNote(
                  saved.pool.length === 0
                    ? 'Add captions to the pool first (open "Caption pool (weighted, per media)" above).'
                    : 'The caption pool could not be read: ' + planResult.reason + '.'
                );
                postNowRunning = false;
                if (start) start.disabled = false;
                if (stop) stop.disabled = true;
                return;
              }
              var plan = planResult.plan;

              var index = 0;
              var posted = 0;
              var failed = 0;
              var lastError = null;

              function ranDry() {
                if (useOwnMedia) return index >= ownPicks.length;
                return index >= queue.length;
              }

              function step() {
                // Slots at or past linkedTotal are the caption-only tail; every
                // earlier slot needs a link from the queue or the rotation.
                var dry = index < count && index < linkedTotal && ranDry();
                if (postNowStopRequested || index >= count || dry) {
                  postNowRunning = false;
                  if (start) start.disabled = false;
                  if (stop) stop.disabled = true;
                  var parts = [];
                  if (postNowStopRequested) parts.push('Stopped by you');
                  parts.push(posted + ' of ' + count + ' posted');
                  if (failed > 0) parts.push(failed + ' failed');
                  if (dry) {
                    parts.push(useOwnMedia ? 'own media ran out' : 'the Library ran dry');
                  }
                  if (ownSkipped > 0) {
                    parts.push(ownSkipped + ' clip(s) had no link and were skipped');
                  }
                  if (ownReshuffled) parts.push('the own-media list reshuffled');
                  if (lastError) parts.push('last: ' + lastError);
                  setPostNowNote(parts.join(', ') + '.');
                  recordAudit('post-now-finished', posted > 0 ? 'info' : 'warn', 'Post Now finished', {
                    posted: posted,
                    failed: failed,
                    count: count,
                    captionOnly: captionOnly,
                    ownMedia: useOwnMedia,
                  });
                  return;
                }

                var entry = plan[index];
                var isCaptionOnly = entry.captionOnly === true;
                var item = !isCaptionOnly && !useOwnMedia ? queue[index] : null;
                var statusId = item ? item.statusId : null;
                var text = isCaptionOnly
                  ? entry.text
                  : entry.text + '\n' + (useOwnMedia ? ownPicks[index].url : postLinkFor(item));
                setPostNowNote(
                  'Posting ' + (index + 1) + ' of ' + count +
                    (isCaptionOnly ? ' (caption only)' : '') +
                    ': caption "' + entry.text.slice(0, 50) + '"...'
                );

                try {
                  chrome.tabs.sendMessage(
                    tab.id,
                    {
                      type: messages.TYPES.POST_NOW,
                      text: text,
                      handle: profile.handle,
                      confirm: 'post-now @' + profile.handle,
                    },
                    function (result) {
                      void chrome.runtime.lastError;
                      index += 1;
                      if (!result || result.ok !== true) {
                        failed += 1;
                        lastError = result ? result.reason : 'no response';
                        setPostNowNote(
                          'Post ' + index + ' failed (' + lastError + '). Stopping so nothing is silently skipped.'
                        );
                        postNowRunning = false;
                        if (start) start.disabled = false;
                        if (stop) stop.disabled = true;
                        recordAudit('post-now-failed', 'warn', 'Post Now stopped on a failure', {
                          index: index,
                          reason: lastError,
                        });
                        return;
                      }
                      posted += 1;
                      // Only a Library item is marked used; a caption-only post
                      // and an own-media clip have no Library row to mark.
                      if (item) {
                        writeLibrary(
                          profile,
                          function (record) {
                            return libraryModel.setUsed(record, statusId, true);
                          },
                          ''
                        );
                        if (isPhotoItem(item)) poolItemUsed(profile, statusId, true);
                      }
                      setPostNowNote(
                        'Posted ' + posted + ' of ' + count + '. Next in ~3s...'
                      );
                      recordAudit('post-now-item', 'info', 'Posted queue item', {
                        statusId: statusId,
                        index: index,
                        captionOnly: isCaptionOnly,
                        ownMedia: useOwnMedia,
                        statusUrl: typeof result.statusUrl === 'string' ? result.statusUrl : null,
                      });
                      sleep(3000).then(step);
                    }
                  );
                } catch (_) {
                  postNowRunning = false;
                  if (start) start.disabled = false;
                  if (stop) stop.disabled = true;
                  setPostNowNote('The X tab did not answer. Reload it and try again.');
                }
              }

              step();
            }).catch(function (error) {
              // Surface a dead run instead of freezing the UI silently.
              postNowRunning = false;
              if (start) start.disabled = false;
              if (stop) stop.disabled = true;
              var reason = (error && (error.message || error.reason)) || 'unknown error';
              setPostNowNote('Post Now stopped: ' + reason + '.');
              recordAudit('post-now-failed', 'warn', 'Post Now stopped unexpectedly', { reason: reason });
            });
          });
        });
      });
    });
  }

  function onPostNowStop() {
    postNowStopRequested = true;
    findXTab().then(function (tab) {
      if (tab) {
        try {
          chrome.tabs.sendMessage(tab.id, { type: messages.TYPES.POST_NOW_STOP }, function () {
            void chrome.runtime.lastError;
          });
        } catch (_) {
          // The loop checks the flag after the current post anyway.
        }
      }
    });
    setPostNowNote('Stopping after the current post...');
  }

  function bindPostNow() {
    var start = document.querySelector('[data-postnow-start]');
    if (start) {
      start.addEventListener('click', onPostNow);
      start.disabled = true;
    }
    var stop = document.querySelector('[data-postnow-stop]');
    if (stop) {
      stop.addEventListener('click', onPostNowStop);
      stop.disabled = true;
    }
    var save = document.querySelector('[data-postnow-save-captions]');
    if (save) save.addEventListener('click', onSaveCaptions);
    var saveOwn = document.querySelector('[data-postnow-save-own-media]');
    if (saveOwn) saveOwn.addEventListener('click', onSaveOwnMedia);
    var resetRotation = document.querySelector('[data-postnow-reset-rotation]');
    if (resetRotation) resetRotation.addEventListener('click', onResetRotation);
    var confirm = document.querySelector('[data-postnow-confirm]');
    if (confirm) {
      confirm.addEventListener('change', function () {
        if (postNowRunning) return;
        var button = document.querySelector('[data-postnow-start]');
        if (button) button.disabled = !confirm.checked;
      });
    }
  }

  function onLibraryToPlan() {
    if (!libraryModel || !photoPoolModel) return;
    var state = lastLibraryState;
    if (!state || state.state !== libraryModel.OK) {
      setLibraryNote('Harvest the open X tab first.');
      return;
    }
    activeProfile().then(function (profile) {
      if (!profile) {
        setLibraryNote('Choose a profile first.');
        return;
      }
      composeForProfile(profile, state).then(function (result) {
        var composed = result.composed;
        if (!composed.ok) {
          setLibraryNote('Not sent: ' + composed.reason + '.');
          return;
        }
        if (composed.ids.length === 0) {
          setLibraryNote('No unused, non-dead ids to send. Harvest again or clear the library.');
          return;
        }
        var photoNote;
        if (!result.poolRead.ok) {
          photoNote = 'parked photo pool unreadable, so no photos were mixed';
        } else if (composed.mixed > 0) {
          photoNote = composed.mixed + ' parked photo(s) mixed in';
        } else if (composed.parked > 0) {
          photoNote = composed.parked + ' parked photo(s) kept out (Mix Pics is off)';
        } else {
          photoNote = 'no parked photos';
        }
        var textarea = document.querySelector('[data-plan-items]');
        if (textarea) textarea.value = composed.ids.join('\n');
        setLibraryNote(
          'Sent ' + composed.ids.length + ' id(s) to Plan (' + photoNote + '). Nothing was scheduled.'
        );

        var link = document.querySelector('[data-workspace-link][href="#plan"]');
        if (link) link.click();
      });
    });
  }

  function onLibraryClear() {
    if (!libraryModel) return;
    var button = document.querySelector('[data-library-clear]');
    if (!button) return;

    if (button.getAttribute('data-confirm') !== 'yes') {
      button.setAttribute('data-confirm', 'yes');
      button.textContent = 'Confirm clear';
      setLibraryNote('Click again to clear the stored library for this profile.');
      return;
    }

    activeProfile().then(function (profile) {
      if (!profile) {
        setLibraryNote('Choose a profile first.');
        return;
      }
      var key = libraryModel.libraryKey(profile.handle);
      send({ type: messages.TYPES.READ, key: key }).then(function (record) {
        var missing = !record || record.reason === 'missing';
        if (!record || (record.ok !== true && !missing)) {
          setLibraryNote('Cannot clear: the stored library is unreadable.');
          return;
        }
        send({
          type: messages.TYPES.WRITE,
          key: key,
          value: libraryModel.emptyLibrary(profile.handle),
          expectedRevision: record.ok === true ? record.revision : 0,
        }).then(function (written) {
          if (written && written.ok === true) {
            setLibraryNote('Library cleared for @' + profile.handle + '.');
            recordAudit('library-cleared', 'info', 'Cleared library for @' + profile.handle, {
              handle: profile.handle,
            });
            refresh();
          } else {
            setLibraryNote(
              'Not cleared: ' + ((written && written.reason) || 'unknown error') + '.'
            );
          }
        });
      });
    });
  }

  function writeLibrary(profile, mutate, successNote) {
    var key = libraryModel.libraryKey(profile.handle);
    send({ type: messages.TYPES.READ, key: key }).then(function (record) {
      var missing = !record || record.reason === 'missing';
      if (!record || (record.ok !== true && !missing)) {
        setLibraryNote('Cannot update: the stored library is unreadable.');
        return;
      }
      var current = record.ok === true ? record.value : libraryModel.emptyLibrary(profile.handle);
      var next = mutate(current);
      if (!next.ok) {
        setLibraryNote('Not updated: ' + next.reason + '.');
        return;
      }
      send({
        type: messages.TYPES.WRITE,
        key: key,
        value: next.value,
        expectedRevision: record.ok === true ? record.revision : 0,
      }).then(function (written) {
        if (written && written.ok === true) {
          setLibraryNote(successNote);
          refresh();
        } else {
          setLibraryNote('Not saved: ' + ((written && written.reason) || 'unknown error') + '.');
        }
      });
    });
  }

  function onLibraryToggleUsed(event) {
    if (!libraryModel) return;
    var button = event.target.closest('[data-library-toggle-used]');
    if (!button) return;
    var statusId = button.getAttribute('data-library-toggle-used');
    activeProfile().then(function (profile) {
      if (!profile) {
        setLibraryNote('Choose a profile first.');
        return;
      }
      var state = lastLibraryState;
      var item = state && state.items
        ? state.items.filter(function (candidate) {
            return candidate.statusId === statusId;
          })[0]
        : null;
      if (!item) {
        setLibraryNote('That post is no longer in the library.');
        return;
      }
      var nextUsed = !item.used;
      var note = 'Marked ' + statusId + ' as ' + (nextUsed ? 'used' : 'unused') + '.';
      var saveLibrary = function () {
        writeLibrary(
          profile,
          function (record) {
            return libraryModel.setUsed(record, statusId, nextUsed);
          },
          note
        );
      };
      // The parked photo pool mirrors used flags so a photo marked used in
      // the Library can never mix back in. Save the pool first, then the
      // Library; a pool failure still keeps the Library change.
      if (isPhotoItem(item)) poolItemUsed(profile, statusId, nextUsed).then(saveLibrary);
      else saveLibrary();
    });
  }

  function onLibraryRemove(event) {
    if (!libraryModel) return;
    var button = event.target.closest('[data-library-remove]');
    if (!button) return;
    var statusId = button.getAttribute('data-library-remove');
    activeProfile().then(function (profile) {
      if (!profile) {
        setLibraryNote('Choose a profile first.');
        return;
      }
      var item = findLibraryItem(statusId);
      var saveLibrary = function () {
        writeLibrary(
          profile,
          function (record) {
            return libraryModel.removeItem(record, statusId);
          },
          'Removed ' + statusId + ' from the library.'
        );
      };
      // A removed photo leaves the parked pool too, so the next harvest is the
      // only way it could be parked again.
      if (isPhotoItem(item)) poolItemRemove(profile, statusId).then(saveLibrary);
      else saveLibrary();
    });
  }

  function readLibraryFilter() {
    var availability = document.querySelector('[data-library-filter-availability]');
    var media = document.querySelector('[data-library-filter-media]');
    var used = document.querySelector('[data-library-filter-used]');
    var query = document.querySelector('[data-library-filter-query]');
    libraryFilter = {
      availability: availability ? availability.value : 'all',
      media: media ? media.value : 'all',
      used: used ? used.value : 'all',
      query: query ? query.value : '',
    };
    if (lastLibraryState) {
      var active = lastAccountsState && lastAccountsState.active;
      renderLibrary(lastLibraryState, active || null);
    }
  }

  function bindLibrary() {
    var harvest = document.querySelector('[data-harvest-run]');
    if (harvest) harvest.addEventListener('click', onHarvestRun);

    var toPlan = document.querySelector('[data-library-to-plan]');
    if (toPlan) toPlan.addEventListener('click', onLibraryToPlan);

    var clear = document.querySelector('[data-library-clear]');
    if (clear) clear.addEventListener('click', onLibraryClear);

    var rows = document.querySelector('[data-library-rows]');
    if (rows) {
      rows.addEventListener('click', onLibraryToggleUsed);
      rows.addEventListener('click', onLibraryRemove);
    }

    ['[data-library-filter-availability]', '[data-library-filter-media]', '[data-library-filter-used]'].forEach(
      function (selector) {
        var node = document.querySelector(selector);
        if (node) node.addEventListener('change', readLibraryFilter);
      }
    );
    var query = document.querySelector('[data-library-filter-query]');
    if (query) query.addEventListener('input', readLibraryFilter);

    var photosRows = document.querySelector('[data-photos-rows]');
    if (photosRows) {
      photosRows.addEventListener('click', onPhotosToggleUsed);
      photosRows.addEventListener('click', onPhotosRemove);
    }
    var mix = document.querySelector('[data-photos-mix]');
    if (mix) mix.addEventListener('change', onPhotosMixChange);
    var ratio = document.querySelector('[data-photos-ratio]');
    if (ratio) ratio.addEventListener('change', onPhotosRatioChange);
    var photosClear = document.querySelector('[data-photos-clear]');
    if (photosClear) photosClear.addEventListener('click', onPhotosClear);

    bindGeneralQueue();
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

  /*
   * Schedule all: hand every slot of the built preview to X's native
   * scheduler, one scheduled post per page load. The pure bookkeeping lives
   * in core/batch.js (QueuebirdCore['batch']); this is the adapter.
   */
  var lastPlanState = null;
  var planBatch = null;
  var planBatchRunning = false;
  var planBatchStopRequested = false;

  function clearPlanRows(message) {
    var body = document.querySelector('[data-plan-rows]');
    if (!body) return;
    while (body.firstChild) body.removeChild(body.firstChild);
    var row = document.createElement('tr');
    var cell = document.createElement('td');
    cell.colSpan = 4;
    cell.textContent = message;
    row.appendChild(cell);
    body.appendChild(row);
  }

  function clearPlanPreview(message) {
    // A cleared or stale preview must never stay schedulable.
    lastPlanState = null;
    planBatch = null;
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
      'invalid-spread': 'check the spread group size and seed.',
      'invalid-now': 'the clock could not be read.',
      'invalid-input': 'the items could not be read.',
    };
    var field = {
      timezone: 'The timezone is not a valid IANA zone.',
      dailyCap: 'The daily cap must be a whole number of at least 1.',
      spacingMinutes: 'The gap must be a whole number of at least 1.',
      windowStart: 'The window needs a start and an end, with the start before the end.',
      windowEnd: 'The window needs a start and an end, with the start before the end.',
      groupSize: 'The spread group size must be a whole number of at least 2.',
      seed: 'The shuffle seed must be a whole number between 0 and 4294967295.',
      now: 'The clock could not be read.',
    };
    if (
      (state.reason === 'invalid-settings' || state.reason === 'invalid-spread') &&
      field[state.field]
    ) {
      return field[state.field];
    }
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
    var spreadToggle = document.querySelector('[data-plan-spread]');
    var group = document.querySelector('[data-plan-group]');
    var seed = document.querySelector('[data-plan-seed]');
    var sessionPosts = document.querySelector('[data-plan-session-posts]');
    var sessionCount = document.querySelector('[data-plan-session-count]');

    var spread =
      spreadToggle && spreadToggle.checked
        ? {
            groupSize: group ? Number(group.value) : NaN,
            seed: seed ? Number(seed.value) : NaN,
          }
        : undefined;

    // Session mode: posts per session × sessions per day replaces the daily
    // cap. Both numbers must be set together, or neither.
    var postsPerSession = sessionPosts && sessionPosts.value.trim() !== '' ? Number(sessionPosts.value) : null;
    var perDay = sessionCount && sessionCount.value.trim() !== '' ? Number(sessionCount.value) : null;
    var sessionsSet = postsPerSession !== null || perDay !== null;
    var sessions = null;
    if (sessionsSet) {
      if (
        !Number.isSafeInteger(postsPerSession) || postsPerSession < 1 ||
        !Number.isSafeInteger(perDay) || perDay < 1
      ) {
        setPlanStat('slots', '-');
        setPlanStat('days', '-');
        setPlanStat('skipped', '-');
        setPlanStat('conflicts', '-');
        clearPlanRows('No preview was built.');
        publishText('[data-plan-detail]', 'The plan was refused.');
        setPlanNote('Session mode needs a whole number of posts per session and sessions per day, both at least 1. Leave both empty to use the daily cap instead.');
        planBadge('invalid', 'badge-unavailable');
        return;
      }
      sessions = { perDay: perDay, postsPerSession: postsPerSession };
    }

    var settings = {
      timezone: timezone ? timezone.value : '',
      dailyCap: sessions ? null : (cap ? Number(cap.value) : NaN),
      spacingMinutes: gap ? Number(gap.value) : NaN,
      windowStart: start ? start.value : '',
      windowEnd: end ? end.value : '',
    };
    if (sessions) settings.sessions = sessions;

    var state = planModel.buildPlanState({
      text: items ? items.value : '',
      now: Date.now(),
      settings: settings,
      spread: spread,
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
      shown.forEach(function (slot, slotIndex) {
        var row = document.createElement('tr');
        row.setAttribute('data-slot-index', String(slotIndex));
        [slot.day, slot.time, slot.statusId].forEach(function (value) {
          var cell = document.createElement('td');
          cell.textContent = value;
          row.appendChild(cell);
        });
        var statusCell = document.createElement('td');
        statusCell.textContent = 'pending';
        row.appendChild(statusCell);
        body.appendChild(row);
      });
    }

    // This exact preview is what Schedule all hands to X.
    lastPlanState = state;
    planBatch = null;

    var detail = [];
    if (sessions) {
      detail.push(
        'Session mode: up to ' +
          sessions.postsPerSession +
          ' posts × ' +
          sessions.perDay +
          ' sessions = ' +
          sessions.perDay * sessions.postsPerSession +
          ' a day.'
      );
    }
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
    if (state.spread && state.spread.applied) {
      detail.push(
        'Spread applied in groups of ' +
          state.spread.groupSize +
          ' with seed ' +
          state.spread.seed +
          (state.spread.adjacentSameGroup > 0
            ? '; ' + state.spread.adjacentSameGroup + ' group boundary(ies) were unavoidable.'
            : '.')
      );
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

  function planAuthorMap() {
    var map = new Map();
    var items = lastLibraryState && Array.isArray(lastLibraryState.items) ? lastLibraryState.items : [];
    items.forEach(function (item) {
      if (item && typeof item.statusId === 'string' && typeof item.author === 'string' && item.author.length > 0) {
        map.set(item.statusId, item.author);
      }
    });
    return map;
  }

  function onPlanShuffle() {
    var textarea = document.querySelector('[data-plan-items]');
    if (!textarea) return;
    if (!planModel || typeof planModel.shuffleLines !== 'function') {
      setPlanNote('The plan model is missing; nothing was shuffled.');
      return;
    }

    var seedNode = document.querySelector('[data-plan-seed]');
    var seed = seedNode ? Number(seedNode.value) : NaN;
    if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
      seed = Date.now() >>> 0;
    }

    var authors = {};
    var map = planAuthorMap();
    map.forEach(function (author, statusId) {
      authors[statusId] = author;
    });

    var result = planModel.shuffleLines({
      text: textarea.value,
      seed: seed,
      authors: authors,
    });

    if (!result.ok) {
      var known = {
        empty: 'Add at least two status ids before shuffling.',
        'too-few': 'Add at least two status ids before shuffling.',
        'invalid-line': 'Line ' + result.line + ': use one status id per line, with an optional availability.',
        'invalid-id': 'Line ' + result.line + ': the status id must be digits only.',
        'invalid-availability': 'Line ' + result.line + ': the second value must be available or unavailable.',
        'invalid-seed': 'The seed must be a whole number from 0 to 4294967295.',
      };
      setPlanNote(known[result.reason] || 'Shuffle refused: ' + result.reason + '. Nothing changed.');
      return;
    }

    textarea.value = result.text;
    clearPlanPreview(
      'Shuffled ' +
        result.lines.length +
        ' ids with seed ' +
        result.seed +
        (result.adjacentSame > 0
          ? '; ' + result.adjacentSame + ' same-creator neighbour(s) could not be avoided.'
          : '.') +
        ' Rebuild the preview.'
    );
  }

  /*
   * Schedule all — the batch handoff.
   *
   * For every slot of the built preview, in order: reload the X tab (one
   * scheduled post per page load — the content script's one-shot publish guard
   * locks after a submit), then send the guarded PUBLISH message with the
   * slot's instant, a caption from the weighted pool and the post's link.
   * Verified slots flip the preview row to "scheduled", mark the Library id
   * used, and the batch moves on. A refused slot, a lost response or a slot
   * that has drifted too close stops the batch — nothing is silently skipped
   * and a submitted-but-unverified slot is never retried (core/batch.js).
   */
  var PLAN_BATCH_SLOT_GAP_MS = 3000;
  var PLAN_BATCH_RELOAD_WAIT_MS = 6000;
  var PLAN_BATCH_MIN_LEAD_MS = 60 * 1000;

  // X's picker works in 15-minute steps and the content script rounds to the
  // nearest quarter, so a slot is schedulable exactly when its rounded
  // instant is still in the future.
  function planBatchQuarterOf(ms) {
    return Math.round(ms / 900000) * 900000;
  }

  function planBatchSlotTooClose(slot, now) {
    return (
      !slot ||
      typeof slot.at !== 'number' ||
      planBatchQuarterOf(slot.at) < now + PLAN_BATCH_MIN_LEAD_MS
    );
  }

  function planBatchButtons() {
    return {
      start: document.querySelector('[data-plan-schedule]'),
      stop: document.querySelector('[data-plan-schedule-stop]'),
      confirm: document.querySelector('[data-plan-schedule-confirm]'),
    };
  }

  function setSlotStatus(index, text) {
    var row = document.querySelector(
      '[data-plan-rows] tr[data-slot-index="' + index + '"]'
    );
    if (!row) return;
    var cells = row.querySelectorAll('td');
    var cell = cells.length > 0 ? cells[cells.length - 1] : null;
    if (cell) cell.textContent = text;
  }

  function refreshPlanScheduleButton() {
    var buttons = planBatchButtons();
    if (!buttons.start) return;
    var active = lastAccountsState && lastAccountsState.active;
    var gate = active
      ? accounts.identityGate({ active: active }, detectedIdentity())
      : { ok: false, reason: 'no-profile' };
    var pGate = active ? proxyGate(active) : { ok: true, reason: 'no-profile' };
    var built =
      lastPlanState &&
      lastPlanState.ok === true &&
      Array.isArray(lastPlanState.slots) &&
      lastPlanState.slots.length > 0;

    buttons.start.disabled = !(
      built &&
      planBatchRunning === false &&
      buttons.confirm &&
      buttons.confirm.checked === true &&
      gate.ok === true &&
      pGate.ok === true
    );
    if (buttons.stop) buttons.stop.disabled = planBatchRunning === false;
    if (planBatchRunning) return;
    if (!built) {
      if (buttons.confirm && buttons.confirm.checked) {
        setPlanNote('Build a preview first — Schedule all hands exactly the preview rows to X.');
      }
    } else if (!gate.ok) {
      setPlanNote(identityBlockText(gate.reason));
    } else if (!pGate.ok) {
      setPlanNote(proxyBlockText(pGate.reason));
    } else if (buttons.confirm && buttons.confirm.checked && !planBatch) {
      // Only speak before the first run: after one, the finished summary
      // stays in the note until the next preview is built.
      setPlanNote(
        'Ready: ' +
          lastPlanState.slots.length +
          ' slot(s) for @' +
          active.handle +
          '. Each slot gets a caption from your weighted pool plus the post link.'
      );
    }
  }

  function onPlanScheduleStop() {
    planBatchStopRequested = true;
    setPlanNote('Stopping after the current slot...');
  }

  function onPlanScheduleAll() {
    var core = globalThis.QueuebirdCore;
    if (
      !core ||
      !core.batch ||
      typeof core.batch.createBatch !== 'function'
    ) {
      setPlanNote('The batch module is missing; nothing was scheduled.');
      return;
    }
    var buttons = planBatchButtons();
    var active = lastAccountsState && lastAccountsState.active;
    if (!active) {
      setPlanNote('Choose a profile first.');
      return;
    }
    var gate = accounts.identityGate({ active: active }, detectedIdentity());
    if (!gate.ok) {
      setPlanNote(identityBlockText(gate.reason));
      refreshPlanScheduleButton();
      return;
    }
    var pGate = proxyGate(active);
    if (!pGate.ok) {
      setPlanNote(proxyBlockText(pGate.reason));
      refreshPlanScheduleButton();
      return;
    }
    if (!buttons.confirm || !buttons.confirm.checked) {
      setPlanNote('Tick the confirmation first: these are real scheduled posts on X.');
      return;
    }
    if (!lastPlanState || !lastPlanState.ok) {
      setPlanNote('Build a preview first.');
      return;
    }

    var slots = lastPlanState.slots;
    var timezone = lastPlanState.timezone;
    var now = Date.now();
    var tooSoon = slots.filter(function (slot) {
      return planBatchSlotTooClose(slot, now);
    });
    if (tooSoon.length > 0) {
      setPlanNote(
        tooSoon.length === slots.length
          ? 'Every slot rounds to a time under a minute away. Rebuild the preview with later times.'
          : tooSoon.length + ' of ' + slots.length + ' slot(s) round to a time under a minute away. Rebuild the preview.'
      );
      return;
    }

    var created = core.batch.createBatch({ slots: slots });
    if (!created.ok) {
      setPlanNote('The batch was refused: ' + created.reason + '.');
      return;
    }

    activeProfile().then(function (profile) {
      if (!profile) {
        setPlanNote('Choose a profile first.');
        refreshPlanScheduleButton();
        return;
      }
      readCaptions(profile).then(function (saved) {
        if (saved.corrupt) {
          setPlanNote('The caption pool could not be read; it was left untouched.');
          return;
        }
        // Each slot asks for the caption group of the Library row it posts, so
        // a photo slot gets a photo caption and a video slot a video one.
        var slotItems = created.items.map(function (item) {
          var row = findLibraryItem(item.statusId);
          return captionModel ? captionModel.slotForItem(row) : { media: 'any' };
        });
        var planResult = globalThis.QueuebirdCore['caption-pool'].buildPlan({
          captions: saved.pool,
          count: created.items.length,
          seed: Date.now() >>> 0,
          items: slotItems.length > 0 ? slotItems : undefined,
        });
        if (!planResult.ok) {
          setPlanNote(
            saved.pool.length === 0
              ? 'Add captions to the pool first (Plan → "Caption pool (weighted, per media)").'
              : 'The caption pool could not be read: ' + planResult.reason + '.'
          );
          return;
        }
        var captions = planResult.plan;

        findXTab().then(function (tab) {
          if (!tab) {
            setPlanNote('Open x.com in a tab first, then Schedule all.');
            return;
          }

          planBatch = created;
          planBatchRunning = true;
          planBatchStopRequested = false;
          if (buttons.start) buttons.start.disabled = true;
          if (buttons.stop) buttons.stop.disabled = false;
          setPlanNote(
            'Scheduling ' + created.items.length + ' slot(s) for @' + profile.handle + '...'
          );
          recordAudit('plan-batch-start', 'info', 'Schedule all started', {
            slots: created.items.length,
            handle: profile.handle,
          });

          // The composer and the schedule picker only exist on the Home
          // timeline. Wherever the operator left the X tab, start from Home.
          try {
            chrome.tabs.update(tab.id, { url: 'https://x.com/home' });
          } catch (_) {
            planBatchRunning = false;
            if (buttons.start) buttons.start.disabled = false;
            if (buttons.stop) buttons.stop.disabled = true;
            setPlanNote('The X tab could not be navigated to Home. Open x.com and try again.');
            return;
          }
          sleep(PLAN_BATCH_RELOAD_WAIT_MS).then(function () {
            step();
          });

          function finish(prefix) {
            planBatchRunning = false;
            if (buttons.start) buttons.start.disabled = false;
            if (buttons.stop) buttons.stop.disabled = true;
            var s = core.batch.summary(planBatch);
            recordAudit(
              'plan-batch-finished',
              s.failed > 0 || s.submitted > 0 ? 'warn' : 'info',
              'Schedule all finished',
              {
                scheduled: s.verified,
                failed: s.failed,
                uncertain: s.submitted,
                total: s.total,
              }
            );
            // Refresh first: it would otherwise overwrite the summary note.
            refreshPlanScheduleButton();
            var parts = [];
            if (prefix) parts.push(prefix);
            parts.push(s.verified + ' of ' + s.total + ' scheduled');
            if (s.failed > 0) parts.push(s.failed + ' failed');
            if (s.submitted > 0) {
              parts.push(
                s.submitted + ' need a hand-check in X\'s Scheduled tab before retrying'
              );
            }
            setPlanNote(parts.join(', ') + '.');
          }

          function step() {
            var item = core.batch.next(planBatch);
            if (!item) {
              finish(planBatchStopRequested ? 'Stopped by you,' : '');
              return;
            }
            var index = -1;
            for (var i = 0; i < planBatch.items.length; i += 1) {
              if (planBatch.items[i].statusId === item.statusId) {
                index = i;
                break;
              }
            }
            var slot = lastPlanState.slots[index];
            if (!slot) {
              var missing = core.batch.fail(planBatch, item.statusId, 'slot-missing');
              if (missing.ok) planBatch = missing.batch;
              finish('A slot went missing;');
              return;
            }
            if (planBatchSlotTooClose(slot, Date.now())) {
              var late = core.batch.fail(planBatch, item.statusId, 'slot-too-soon');
              if (late.ok) planBatch = late.batch;
              setSlotStatus(index, 'too close');
              finish(
                'Slot ' + slot.day + ' ' + slot.time +
                  ' rounded to a time under a minute away — the batch stopped so nothing is scheduled blind. Rebuild the preview for the rest;'
              );
              return;
            }

            var isPhotoSlot = planPhotoIds().has(item.statusId);
            var link = isPhotoSlot
              ? 'https://x.com/i/status/' + item.statusId + '/photo/1'
              : 'https://x.com/i/status/' + item.statusId;
            var text = captions[index].text + '\n' + link;
            setPlanNote(
              'Scheduling ' + (index + 1) + ' of ' + planBatch.items.length +
                ': ' + slot.day + ' ' + slot.time + ' for @' + profile.handle + '...'
            );
            setSlotStatus(index, 'scheduling...');

            // pending -> submitted BEFORE anything touches X. Without this the
            // verify/fail transitions are invalid and next() would return the
            // same slot forever (live run 2026-12-18: one slot scheduled four
            // times before the batch tripped over a picker error).
            var started = core.batch.attempt(planBatch, item.statusId, Date.now());
            if (!started.ok) {
              finish('The batch refused its next slot (' + started.reason + ');');
              return;
            }
            planBatch = started.batch;

            // One scheduled post per page load: the one-shot guard in the
            // content script locks after a submit, so reload the tab first.
            try {
              chrome.tabs.reload(tab.id);
            } catch (_) {
              // The send below reports an unreachable tab.
            }

            function sendPublish(tryCount) {
              send({
                type: messages.TYPES.PUBLISH,
                text: text,
                link: link,
                at: slot.at,
                handle: profile.handle,
                timezone: timezone,
                dryRun: false,
                confirm: 'publish @' + profile.handle,
              }).then(function (result) {
                if (result === null && tryCount < 2) {
                  // The content script may not be injected yet right after the
                  // reload; the message was not delivered, so retrying is safe.
                  sleep(2000).then(function () {
                    sendPublish(tryCount + 1);
                  });
                  return;
                }
                if (!result || result.ok !== true || result.mode !== 'live') {
                  var reason = result ? (result.reason || 'unknown') : 'no response';
                  var failed = core.batch.fail(planBatch, item.statusId, String(reason));
                  if (failed.ok) planBatch = failed.batch;
                  setSlotStatus(index, 'failed: ' + reason);
                  recordAudit('plan-batch-slot', 'warn', 'Slot failed', {
                    statusId: item.statusId,
                    reason: String(reason),
                    day: slot.day,
                    time: slot.time,
                  });
                  finish(
                    'Slot ' + slot.day + ' ' + slot.time + ' failed (' + reason +
                      ') — the batch stopped so nothing is silently skipped.'
                  );
                  return;
                }
                var verified = core.batch.verify(planBatch, item.statusId);
                if (verified.ok) planBatch = verified.batch;
                setSlotStatus(
                  index,
                  'scheduled' + (result.chip ? ' (' + result.chip + ')' : '')
                );
                recordAudit('plan-batch-slot', 'info', 'Slot scheduled', {
                  statusId: item.statusId,
                  day: slot.day,
                  time: slot.time,
                  chip: typeof result.chip === 'string' ? result.chip : null,
                });
                writeLibrary(
                  profile,
                  function (record) {
                    return libraryModel.setUsed(record, item.statusId, true);
                  },
                  ''
                );
                if (isPhotoSlot) poolItemUsed(profile, item.statusId, true);
                setPlanNote(
                  'Scheduled ' + (index + 1) + ' of ' + planBatch.items.length +
                    (planBatchStopRequested
                      ? '. Stopping after this slot...'
                      : '. Next in ~3s...')
                );
                sleep(PLAN_BATCH_SLOT_GAP_MS).then(step);
              });
            }

            sleep(PLAN_BATCH_RELOAD_WAIT_MS).then(function () {
              sendPublish(0);
            });
          }
        });
      });
    });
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
    refreshPlanScheduleButton();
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

    var shuffleButton = document.querySelector('[data-plan-shuffle]');
    if (shuffleButton) shuffleButton.addEventListener('click', onPlanShuffle);

    var scheduleButton = document.querySelector('[data-plan-schedule]');
    if (scheduleButton) scheduleButton.addEventListener('click', onPlanScheduleAll);

    var scheduleStop = document.querySelector('[data-plan-schedule-stop]');
    if (scheduleStop) scheduleStop.addEventListener('click', onPlanScheduleStop);

    var scheduleConfirm = document.querySelector('[data-plan-schedule-confirm]');
    if (scheduleConfirm) {
      scheduleConfirm.addEventListener('change', refreshPlanScheduleButton);
    }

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

    ['[data-plan-items]', '[data-plan-start]', '[data-plan-end]', '[data-plan-gap]', '[data-plan-cap]', '[data-plan-timezone]', '[data-plan-preset]', '[data-plan-spread]', '[data-plan-group]', '[data-plan-seed]', '[data-plan-session-posts]', '[data-plan-session-count]'].forEach(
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

    setText(
      '[data-settings="version"]',
      state.version !== '-' && state.version !== 'unknown'
        ? state.version
        : manifestVersion()
    );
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

    var liveButton = document.querySelector('[data-publish-live]');
    if (liveButton) liveButton.addEventListener('click', onPublishLive);

    var liveConfirm = document.querySelector('[data-publish-live-confirm]');
    if (liveConfirm) liveConfirm.addEventListener('change', refreshLiveButton);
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
    refreshBrowserProxy();
    collect()
      .then(function (snapshot) {
        render(model.buildDashboardState(snapshot));
        var accountsState = renderAccounts(snapshot);
        renderProfileEdit(accountsState);
        renderWarmup(snapshot, accountsState);
        renderPublish(accountsState);
        renderCaptions(accountsState);
        renderPlan(accountsState);
        renderCommunities(snapshot, accountsState);
        renderLibraryWorkspace(snapshot, accountsState);
        renderDM(snapshot, accountsState);
        renderAnalytics(snapshot, accountsState);
        renderSettings(snapshot, accountsState);
        renderGuardrails();
        renderAudit(snapshot);
        renderProxyLine();
      })
      .catch(function (error) {
        console.error('QB refresh failed', error && error.stack ? error.stack : String(error));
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

  // ------------------------------------------------------------ Communities

  var lastCommunityPlan = null;

  function setCommunityNote(text) {
    var node = document.getElementById('community-note');
    if (node) node.textContent = text;
  }

  function setCommunitySessionNote(text) {
    var node = document.getElementById('community-session-note');
    if (node) node.textContent = text;
  }

  function communityKeys(profile) {
    if (!communitiesModel || !profile) return null;
    return communitiesModel.storeKeys(profile.handle);
  }

  var COMMUNITY_REASONS = {
    'invalid-state': 'The saved community record is not valid; it was left untouched.',
    'invalid-collection': 'That collection is not valid.',
    'invalid-community': 'That is not a community id or URL. Use the numeric id or x.com/i/communities/<id>.',
    'invalid-name': 'Enter a name (1-40 characters) for the collection.',
    duplicate: 'That is already saved.',
    'collection-full': 'That collection already holds 50 communities.',
    'too-many-collections': 'One account can keep at most 5 collections.',
    'unknown-collection': 'That collection does not exist.',
    'invalid-session': 'Sessions are numbered 1 to 12.',
    'invalid-queue': 'The Library queue could not be read.',
    'invalid-count': 'Posts per community must be 1 to 10.',
    'empty-queue': 'The Library has no unused live posts yet — harvest or free some in Library first.',
    'empty-collection': 'That collection has no communities yet — add one first.',
    'nothing-new': 'Nothing new to plan: every queued post is already recorded for each community in this collection.',
  };

  function communityReasonText(reason) {
    return COMMUNITY_REASONS[reason] || 'Not saved: ' + reason + '.';
  }

  function readCommunities(profile) {
    var keys = communityKeys(profile);
    if (!keys) {
      return Promise.resolve({ ok: false, reason: 'invalid-name', state: null, revision: 0, missing: true });
    }
    return send({ type: messages.TYPES.READ, key: keys.state }).then(function (record) {
      var missing = !record || record.reason === 'missing';
      var revision = record && record.ok === true ? record.revision : 0;
      if (!missing && (!record || record.ok !== true)) {
        return { ok: false, reason: 'corrupt-communities', state: null, revision: 0, missing: false };
      }
      var value = record && record.ok === true ? record.value : null;
      var parsed = communitiesModel.readState(value, profile.handle);
      if (!parsed.ok) {
        return { ok: false, reason: parsed.reason, state: null, revision: revision, missing: missing };
      }
      return { ok: true, state: parsed.state, reason: parsed.reason, revision: revision, missing: missing };
    });
  }

  function writeCommunities(profile, state, revision) {
    var keys = communityKeys(profile);
    if (!keys) return Promise.resolve(null);
    return send({
      type: messages.TYPES.WRITE,
      key: keys.state,
      value: state,
      expectedRevision: revision,
    });
  }

  function readCommunityDone(profile) {
    var keys = communityKeys(profile);
    if (!keys) return Promise.resolve({ ok: false, reason: 'invalid-name', done: {} });
    return send({ type: messages.TYPES.READ, key: keys.done }).then(function (record) {
      if (!record || record.reason === 'missing') return { ok: true, done: {} };
      if (record.ok === true && record.value && typeof record.value === 'object' && !Array.isArray(record.value)) {
        return { ok: true, done: record.value };
      }
      return { ok: false, reason: 'unreadable', done: {} };
    });
  }

  function setSelectOptions(select, options, placeholder) {
    if (!select) return;
    var previous = select.value;
    while (select.firstChild) select.removeChild(select.firstChild);
    if (placeholder !== null && placeholder !== undefined) {
      var blank = document.createElement('option');
      blank.value = '';
      blank.textContent = placeholder;
      select.appendChild(blank);
    }
    var kept = false;
    for (var i = 0; i < options.length; i += 1) {
      var option = document.createElement('option');
      option.value = options[i].value;
      option.textContent = options[i].label;
      select.appendChild(option);
      if (options[i].value === previous) kept = true;
    }
    if (options.length > 0) {
      select.value = kept ? previous : options[0].value;
    } else if (placeholder !== null && placeholder !== undefined) {
      select.value = '';
    }
  }

  function renderCommunityRows(state) {
    var body = document.querySelector('[data-community-rows]');
    if (!body) return;
    while (body.firstChild) body.removeChild(body.firstChild);
    var rows = communitiesModel.rows(state);
    if (rows.length === 0) {
      var emptyRow = document.createElement('tr');
      var emptyCell = document.createElement('td');
      emptyCell.colSpan = 4;
      emptyCell.textContent = 'No communities saved yet.';
      emptyRow.appendChild(emptyCell);
      body.appendChild(emptyRow);
      return;
    }
    rows.forEach(function (row) {
      var tr = document.createElement('tr');
      var collection = document.createElement('td');
      collection.textContent = row.collection;
      tr.appendChild(collection);
      var name = document.createElement('td');
      name.textContent = row.name + ' (' + row.id + ')';
      tr.appendChild(name);
      var linkCell = document.createElement('td');
      var link = document.createElement('a');
      link.href = row.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Open';
      linkCell.appendChild(link);
      tr.appendChild(linkCell);
      var removeCell = document.createElement('td');
      var remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'button button-secondary';
      remove.setAttribute('data-community-remove', row.id);
      remove.setAttribute('data-community-collection', row.collection);
      remove.textContent = 'Remove';
      removeCell.appendChild(remove);
      tr.appendChild(removeCell);
      body.appendChild(tr);
    });
  }

  function renderCommunityPlan() {
    var badge = document.querySelector('[data-community-plan-badge]');
    var body = document.querySelector('[data-community-plan-rows]');
    if (!body) return;
    while (body.firstChild) body.removeChild(body.firstChild);
    var plan = lastCommunityPlan;
    if (!plan || !Array.isArray(plan.plan) || plan.plan.length === 0) {
      var empty = document.createElement('tr');
      var cell = document.createElement('td');
      cell.colSpan = 5;
      cell.textContent = 'Build a community plan to see the rows.';
      empty.appendChild(cell);
      body.appendChild(empty);
      if (badge) badge.textContent = 'not built';
      return;
    }
    if (badge) badge.textContent = 'preview';
    plan.plan.forEach(function (row) {
      var tr = document.createElement('tr');
      var number = document.createElement('td');
      number.textContent = String(row.position + 1);
      tr.appendChild(number);
      var community = document.createElement('td');
      community.textContent = row.communityName;
      tr.appendChild(community);
      var post = document.createElement('td');
      post.textContent = row.id;
      tr.appendChild(post);
      var link = document.createElement('td');
      link.textContent = row.link || '-';
      tr.appendChild(link);
      var status = document.createElement('td');
      status.textContent = 'planned';
      tr.appendChild(status);
      body.appendChild(tr);
    });
  }

  function renderCommunities(snapshot, accountsState) {
    if (!communitiesModel || !communityCore) return;
    var active = accountsState && accountsState.active ? accountsState.active : null;
    var stat = function (name, value) {
      setText('[data-community="' + name + '"]', value);
    };
    var targetSelect = document.querySelector('[data-community-target]');
    var sessionCollection = document.querySelector('[data-community-session-collection]');
    var badge = document.querySelector('[data-community-badge]');

    var sessionOptions = [];
    for (var n = 1; n <= 12; n += 1) {
      sessionOptions.push({ value: String(n), label: 'Session ' + n });
    }
    setSelectOptions(document.querySelector('[data-community-session]'), sessionOptions, null);
    setSelectOptions(document.querySelector('[data-community-plan-session]'), sessionOptions, null);

    if (!active) {
      stat('collections', '-');
      stat('communities', '-');
      stat('sessions', '-');
      if (badge) badge.textContent = 'local';
      setSelectOptions(targetSelect, [], 'No collections yet');
      setSelectOptions(sessionCollection, [], 'Not mapped');
      renderCommunityRows(null);
      lastCommunityPlan = null;
      renderCommunityPlan();
      setCommunityNote('Choose a profile first.');
      return;
    }

    var keys = communityKeys(active);
    var entry = keys && snapshot && snapshot.entries ? snapshot.entries[keys.state] : null;
    var value = entry && Object.prototype.hasOwnProperty.call(entry, 'value') ? entry.value : null;
    var parsed = entry ? communitiesModel.readState(value, active.handle) : { ok: true, state: communityCore.emptyState(active.handle), reason: 'empty' };
    if (!parsed.ok) {
      stat('collections', '-');
      stat('communities', '-');
      stat('sessions', '-');
      if (badge) badge.textContent = 'corrupt';
      renderCommunityRows(null);
      setCommunityNote(communityReasonText(parsed.reason));
      return;
    }

    var state = parsed.state;
    var summary = communitiesModel.summarize(state);
    stat('collections', String(summary.collections));
    stat('communities', String(summary.communities));
    stat('sessions', String(summary.sessions));
    if (badge) badge.textContent = 'local';

    var names = state.collections.map(function (c) { return { value: c.name, label: c.name }; });
    setSelectOptions(targetSelect, names, names.length === 0 ? 'No collections yet' : null);
    setSelectOptions(sessionCollection, names, 'Not mapped');
    renderCommunityRows(state);
    renderCommunityPlan();

    var sessionSelect = document.querySelector('[data-community-session]');
    var planSessionSelect = document.querySelector('[data-community-plan-session]');
    if (sessionSelect && planSessionSelect) {
      var mapped = communitiesModel.collectionForSession(state, planSessionSelect.value);
      if (summary.collections === 0) {
        setCommunityNote('Create a collection and add communities first.');
      } else if (!mapped) {
        setCommunityNote('Session ' + planSessionSelect.value + ' has no collection mapped yet.');
      } else if (!lastCommunityPlan || lastCommunityPlan.handle !== active.handle) {
        setCommunityNote('Ready to plan for session ' + planSessionSelect.value + ' → ' + mapped + '. Click Build community plan.');
      }
    }
  }

  function onCommunityCreate() {
    if (!communitiesModel || !communityCore) return;
    var input = document.querySelector('[data-community-name]');
    var name = input ? input.value : '';
    activeProfile().then(function (profile) {
      if (!profile) {
        setCommunityNote('Choose a profile first.');
        return;
      }
      readCommunities(profile).then(function (current) {
        if (!current.ok) {
          setCommunityNote(communityReasonText(current.reason));
          return;
        }
        var result = communityCore.addCollection(current.state, { name: name, communities: [] });
        if (!result.ok) {
          setCommunityNote(communityReasonText(result.reason));
          return;
        }
        writeCommunities(profile, result.state, current.revision).then(function (written) {
          if (written && written.ok === true) {
            setCommunityNote('Created collection “' + result.state.collections[result.state.collections.length - 1].name + '”.');
            if (input) input.value = '';
            refresh();
          } else {
            setCommunityNote('Not saved: ' + ((written && written.reason) || 'unknown error') + '.');
          }
        });
      });
    });
  }

  function onCommunityAdd() {
    if (!communitiesModel || !communityCore) return;
    var target = document.querySelector('[data-community-target]');
    var input = document.querySelector('[data-community-input]');
    var collectionName = target ? target.value : '';
    var raw = input ? input.value : '';
    activeProfile().then(function (profile) {
      if (!profile) {
        setCommunityNote('Choose a profile first.');
        return;
      }
      var community = communityCore.normalizeCommunity(raw);
      if (community === null) {
        setCommunityNote(communityReasonText('invalid-community'));
        return;
      }
      if (!collectionName) {
        setCommunityNote('Choose a collection first.');
        return;
      }
      readCommunities(profile).then(function (current) {
        if (!current.ok) {
          setCommunityNote(communityReasonText(current.reason));
          return;
        }
        var result = communityCore.addCommunity(current.state, collectionName, raw);
        if (!result.ok) {
          setCommunityNote(communityReasonText(result.reason));
          return;
        }
        writeCommunities(profile, result.state, current.revision).then(function (written) {
          if (written && written.ok === true) {
            setCommunityNote('Added ' + community.name + ' (' + community.id + ') to ' + collectionName + '.');
            if (input) input.value = '';
            refresh();
          } else {
            setCommunityNote('Not saved: ' + ((written && written.reason) || 'unknown error') + '.');
          }
        });
      });
    });
  }

  function onCommunityRemove(event) {
    var button = event.target.closest('[data-community-remove]');
    if (!button || !communityCore) return;
    var id = button.getAttribute('data-community-remove');
    var collectionName = button.getAttribute('data-community-collection');
    activeProfile().then(function (profile) {
      if (!profile) {
        setCommunityNote('Choose a profile first.');
        return;
      }
      readCommunities(profile).then(function (current) {
        if (!current.ok) {
          setCommunityNote(communityReasonText(current.reason));
          return;
        }
        var result = communityCore.removeCommunity(current.state, collectionName, id);
        if (!result.ok) {
          setCommunityNote(communityReasonText(result.reason));
          return;
        }
        if (!result.removed) {
          setCommunityNote('That community is not in the collection.');
          return;
        }
        writeCommunities(profile, result.state, current.revision).then(function (written) {
          if (written && written.ok === true) {
            setCommunityNote('Removed community ' + id + ' from ' + collectionName + '.');
            refresh();
          } else {
            setCommunityNote('Not saved: ' + ((written && written.reason) || 'unknown error') + '.');
          }
        });
      });
    });
  }

  function onCommunityAssign() {
    if (!communitiesModel || !communityCore) return;
    var sessionSelect = document.querySelector('[data-community-session]');
    var collectionSelect = document.querySelector('[data-community-session-collection]');
    var session = sessionSelect ? sessionSelect.value : '';
    var collectionName = collectionSelect ? collectionSelect.value : '';
    activeProfile().then(function (profile) {
      if (!profile) {
        setCommunitySessionNote('Choose a profile first.');
        return;
      }
      readCommunities(profile).then(function (current) {
        if (!current.ok) {
          setCommunitySessionNote(communityReasonText(current.reason));
          return;
        }
        var result = communityCore.setSession(current.state, session, collectionName);
        if (!result.ok) {
          setCommunitySessionNote(communityReasonText(result.reason));
          return;
        }
        writeCommunities(profile, result.state, current.revision).then(function (written) {
          if (written && written.ok === true) {
            setCommunitySessionNote(
              collectionName === ''
                ? 'Session ' + session + ' is not mapped.'
                : 'Session ' + session + ' → ' + collectionName + '.'
            );
            refresh();
          } else {
            setCommunitySessionNote('Not saved: ' + ((written && written.reason) || 'unknown error') + '.');
          }
        });
      });
    });
  }

  function onCommunityBuild() {
    if (!communitiesModel || !communityCore) return;
    var sessionSelect = document.querySelector('[data-community-plan-session]');
    var perInput = document.querySelector('[data-community-per]');
    var session = Number(sessionSelect ? sessionSelect.value : '');
    var perCommunity = Number(perInput ? perInput.value : '');
    activeProfile().then(function (profile) {
      if (!profile) {
        setCommunityNote('Choose a profile first.');
        return;
      }
      readCommunities(profile).then(function (current) {
        if (!current.ok) {
          setCommunityNote(communityReasonText(current.reason));
          return;
        }
        var state = current.state;
        var collectionName = communitiesModel.collectionForSession(state, session);
        if (!collectionName) {
          setCommunityNote('Session ' + session + ' has no collection mapped. Assign one under Sessions first.');
          return;
        }
        readLibrary(profile).then(function (library) {
          if (!library || (library.record && library.record.ok !== true && !library.missing)) {
            setCommunityNote('The Library could not be read; the plan was not built.');
            return;
          }
          var libraryValue = library.record && library.record.ok === true ? library.record.value : null;
          var queue = communitiesModel.queueFromLibrary(libraryValue);
          if (!queue.ok) {
            setCommunityNote(communityReasonText('invalid-queue'));
            return;
          }
          readCommunityDone(profile).then(function (doneRecord) {
            if (!doneRecord.ok) {
              setCommunityNote('The “already posted to community” record is unreadable; nothing was planned so no repeat can happen.');
              return;
            }
            var built = communityCore.buildPlan({
              state: state,
              session: session,
              queue: queue.queue,
              perCommunity: perCommunity,
              done: doneRecord.done,
            });
            if (!built.ok) {
              lastCommunityPlan = null;
              renderCommunityPlan();
              setCommunityNote(communityReasonText(built.reason));
              return;
            }
            lastCommunityPlan = {
              handle: profile.handle,
              session: session,
              collection: collectionName,
              perCommunity: built.perCommunity,
              plan: built.plan,
            };
            renderCommunityPlan();
            var note =
              'Ready: ' + built.plan.length + ' row(s) across ' + built.communities + ' community(s) for @' + profile.handle +
              ' — session ' + session + ' (' + collectionName + '), up to ' + built.perCommunity +
              ' post(s) per community. Local only: nothing was posted or scheduled.';
            setCommunityNote(note);
            recordAudit('community-plan-built', 'info', 'Community plan built', {
              handle: profile.handle,
              session: session,
              collection: collectionName,
              rows: built.plan.length,
              communities: built.communities,
              perCommunity: built.perCommunity,
            });
          });
        });
      });
    });
  }

  function bindCommunities() {
    var create = document.querySelector('[data-community-create]');
    if (create) create.addEventListener('click', onCommunityCreate);
    var add = document.querySelector('[data-community-add]');
    if (add) add.addEventListener('click', onCommunityAdd);
    var rows = document.querySelector('[data-community-rows]');
    if (rows) rows.addEventListener('click', onCommunityRemove);
    var assign = document.querySelector('[data-community-assign]');
    if (assign) assign.addEventListener('click', onCommunityAssign);
    var build = document.querySelector('[data-community-build]');
    if (build) build.addEventListener('click', onCommunityBuild);
    var planSession = document.querySelector('[data-community-plan-session]');
    if (planSession) planSession.addEventListener('change', refresh);
  }

  // ---------------------------------------------------------------------
  // DM Bot workspace (local rules, limits, dry run, replied log)
  // ---------------------------------------------------------------------

  var DM_REASONS = {
    'corrupt-dm': 'The saved DM Bot record is not valid; it was left untouched.',
    'no-core': 'The DM core is missing; rebuild and reload the extension.',
    'invalid-name': 'Enter a rule name (1-40 characters).',
    'invalid-match': 'Choose when the rule applies.',
    'invalid-keywords': 'Add 1 to 10 keywords (up to 60 characters each), separated by commas.',
    'invalid-sender': 'Choose who the rule applies to.',
    'invalid-template': 'Write a reply (up to 400 characters). Only {{sender}} and {{time}} placeholders are allowed.',
    duplicate: 'A rule with that name already exists.',
    'too-many-rules': 'At most 10 rules are allowed.',
    'unknown-rule': 'That rule no longer exists.',
    'not-found': 'That rule no longer exists.',
    'invalid-settings': 'Limits out of range: max per hour 1-30, cooldown 0-10080 minutes, age 1-720 hours.',
    'invalid-json': 'That is not valid JSON.',
    'empty-scan': 'The scan is empty.',
    'invalid-messages': 'The scan must be a JSON array of messages with id, threadId, sender, text, at and inbound (true/false).',
  };

  function dmReasonText(reason) {
    return DM_REASONS[reason] || 'Not saved: ' + reason + '.';
  }

  function setDMNote(selector, text) {
    var node = document.querySelector(selector);
    if (node) node.textContent = text;
  }

  function dmKeyFor(profile) {
    if (!dmModel || !profile) return null;
    return dmModel.storeKey(profile.handle);
  }

  function readDM(profile) {
    var key = dmKeyFor(profile);
    if (!key) {
      return Promise.resolve({ ok: false, reason: 'invalid-name', state: null, revision: 0, missing: true });
    }
    return send({ type: messages.TYPES.READ, key: key }).then(function (record) {
      var missing = !record || record.reason === 'missing';
      var revision = record && record.ok === true ? record.revision : 0;
      if (!missing && (!record || record.ok !== true)) {
        return { ok: false, reason: 'corrupt-dm', state: null, revision: 0, missing: false };
      }
      var value = record && record.ok === true ? record.value : null;
      var parsed = dmModel.readState(value, profile.handle);
      if (!parsed.ok) {
        return { ok: false, reason: parsed.reason, state: null, revision: revision, missing: missing };
      }
      return { ok: true, state: parsed.state, reason: parsed.reason, revision: revision, missing: missing };
    });
  }

  function writeDM(profile, state, revision) {
    var key = dmKeyFor(profile);
    if (!key) return Promise.resolve(null);
    return send({
      type: messages.TYPES.WRITE,
      key: key,
      value: state,
      expectedRevision: revision,
    });
  }

  function dmRuleFormValues() {
    var name = document.querySelector('[data-dm-rule-name]');
    var match = document.querySelector('[data-dm-rule-match]');
    var keywords = document.querySelector('[data-dm-rule-keywords]');
    var sender = document.querySelector('[data-dm-rule-sender]');
    var template = document.querySelector('[data-dm-rule-template]');
    var list = (keywords ? keywords.value : '')
      .split(',')
      .map(function (part) {
        return part.trim();
      })
      .filter(function (part) {
        return part.length > 0;
      });
    return {
      name: name ? name.value : '',
      match: match ? match.value : 'contains',
      keywords: list,
      sender: sender ? sender.value : 'any',
      template: template ? template.value : '',
    };
  }

  function resetDMRuleForm() {
    dmEditingId = null;
    var fields = ['[data-dm-rule-name]', '[data-dm-rule-keywords]', '[data-dm-rule-template]'];
    fields.forEach(function (selector) {
      var node = document.querySelector(selector);
      if (node) node.value = '';
    });
    var match = document.querySelector('[data-dm-rule-match]');
    if (match) match.value = 'contains';
    var sender = document.querySelector('[data-dm-rule-sender]');
    if (sender) sender.value = 'any';
    var cancel = document.querySelector('[data-dm-rule-cancel]');
    if (cancel) cancel.hidden = true;
  }

  function fillDMRuleForm(rule) {
    dmEditingId = rule.id;
    var name = document.querySelector('[data-dm-rule-name]');
    var match = document.querySelector('[data-dm-rule-match]');
    var keywords = document.querySelector('[data-dm-rule-keywords]');
    var sender = document.querySelector('[data-dm-rule-sender]');
    var template = document.querySelector('[data-dm-rule-template]');
    if (name) name.value = rule.name;
    if (match) match.value = rule.match;
    if (keywords) keywords.value = (rule.keywords || []).join(', ');
    if (sender) sender.value = rule.sender;
    if (template) template.value = rule.template;
    var cancel = document.querySelector('[data-dm-rule-cancel]');
    if (cancel) cancel.hidden = false;
  }

  function renderDMRules(state) {
    var body = document.querySelector('[data-dm-rule-rows]');
    if (!body) return;
    while (body.firstChild) body.removeChild(body.firstChild);
    var rules = state && Array.isArray(state.rules) ? state.rules : [];
    if (rules.length === 0) {
      var empty = document.createElement('tr');
      var cell = document.createElement('td');
      cell.colSpan = 6;
      cell.textContent = 'No rules yet. Write one above and click Save rule.';
      empty.appendChild(cell);
      body.appendChild(empty);
      return;
    }
    rules.forEach(function (rule, index) {
      var tr = document.createElement('tr');
      var order = document.createElement('td');
      order.textContent = String(index + 1);
      tr.appendChild(order);
      var name = document.createElement('td');
      name.textContent = rule.name;
      tr.appendChild(name);
      var when = document.createElement('td');
      when.textContent = dmModel.keywordText(rule);
      tr.appendChild(when);
      var from = document.createElement('td');
      from.textContent = dmModel.senderText(rule);
      tr.appendChild(from);
      var status = document.createElement('td');
      status.textContent = rule.enabled === false ? 'off' : 'on';
      tr.appendChild(status);
      var actions = document.createElement('td');
      var make = function (attr, label) {
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'button button-secondary';
        button.setAttribute(attr, rule.id);
        button.textContent = label;
        return button;
      };
      actions.appendChild(make('data-dm-rule-edit', 'Edit'));
      actions.appendChild(make('data-dm-rule-up', 'Up'));
      actions.appendChild(make('data-dm-rule-down', 'Down'));
      actions.appendChild(make('data-dm-rule-toggle', rule.enabled === false ? 'Enable' : 'Disable'));
      actions.appendChild(make('data-dm-rule-remove', 'Remove'));
      tr.appendChild(actions);
      body.appendChild(tr);
    });
  }

  function renderDMLog(state) {
    var body = document.querySelector('[data-dm-log-rows]');
    var badge = document.querySelector('[data-dm-log-badge]');
    if (!body) return;
    while (body.firstChild) body.removeChild(body.firstChild);
    var rows = dmModel.logRows(state);
    if (badge) badge.textContent = rows.length === 0 ? 'empty' : rows.length + ' recorded';
    if (rows.length === 0) {
      var empty = document.createElement('tr');
      var cell = document.createElement('td');
      cell.colSpan = 4;
      cell.textContent = 'No replies recorded yet.';
      empty.appendChild(cell);
      body.appendChild(empty);
      return;
    }
    rows.forEach(function (row) {
      var tr = document.createElement('tr');
      var when = document.createElement('td');
      when.textContent = new Date(row.at).toLocaleString();
      tr.appendChild(when);
      var to = document.createElement('td');
      to.textContent = row.sender;
      tr.appendChild(to);
      var id = document.createElement('td');
      id.textContent = row.messageId;
      tr.appendChild(id);
      var rule = document.createElement('td');
      rule.textContent = row.ruleId;
      tr.appendChild(rule);
      body.appendChild(tr);
    });
  }

  function renderDMPlan() {
    var body = document.querySelector('[data-dm-plan-rows]');
    var badge = document.querySelector('[data-dm-plan-badge]');
    if (!body) return;
    while (body.firstChild) body.removeChild(body.firstChild);
    var result = lastDMPlan;
    if (!result || !Array.isArray(result.plan) || result.plan.length === 0) {
      var empty = document.createElement('tr');
      var cell = document.createElement('td');
      cell.colSpan = 3;
      cell.textContent = 'Run a dry run to see the planned replies.';
      empty.appendChild(cell);
      body.appendChild(empty);
      if (badge) badge.textContent = result ? 'no replies' : 'not run';
      return;
    }
    if (badge) badge.textContent = result.plan.length + ' planned';
    result.plan.forEach(function (item) {
      var tr = document.createElement('tr');
      var to = document.createElement('td');
      to.textContent = '@' + item.sender;
      tr.appendChild(to);
      var rule = document.createElement('td');
      rule.textContent = item.ruleName;
      tr.appendChild(rule);
      var reply = document.createElement('td');
      reply.textContent = item.text;
      tr.appendChild(reply);
      body.appendChild(tr);
    });
  }

  function renderDM(snapshot, accountsState) {
    if (!dmModel) return;
    var active = accountsState && accountsState.active ? accountsState.active : null;
    var stat = function (name, value) {
      setText('[data-dm="' + name + '"]', value);
    };
    if (!active) {
      stat('rules', '-');
      stat('enabled', '-');
      stat('logged', '-');
      renderDMRules(null);
      renderDMLog(null);
      lastDMPlan = null;
      renderDMPlan();
      setDMNote('#dm-rule-note', 'Choose a profile first.');
      return;
    }

    var key = dmKeyFor(active);
    var entry = key && snapshot && snapshot.entries ? snapshot.entries[key] : null;
    var value = entry && Object.prototype.hasOwnProperty.call(entry, 'value') ? entry.value : null;
    var parsed = entry
      ? dmModel.readState(value, active.handle)
      : { ok: true, state: dmModel.emptyState(active.handle), reason: 'empty' };
    if (!parsed.ok) {
      stat('rules', '-');
      stat('enabled', '-');
      stat('logged', '-');
      renderDMRules(null);
      renderDMLog(null);
      setDMNote('#dm-rule-note', dmReasonText(parsed.reason));
      return;
    }

    var state = parsed.state;
    var summary = dmModel.summarize(state);
    stat('rules', String(summary.rules));
    stat('enabled', String(summary.enabled));
    stat('logged', String(summary.logged));
    renderDMRules(state);
    renderDMLog(state);

    if (dmLimitsHandle !== active.handle) {
      dmLimitsHandle = active.handle;
      var max = document.querySelector('[data-dm-limit-max]');
      var cooldown = document.querySelector('[data-dm-limit-cooldown]');
      var age = document.querySelector('[data-dm-limit-age]');
      if (max) max.value = String(state.settings.maxPerHour);
      if (cooldown) cooldown.value = String(state.settings.cooldownMin);
      if (age) age.value = String(state.settings.maxAgeHours);
      if (lastDMPlan && lastDMPlan.handle !== active.handle) {
        lastDMPlan = null;
        renderDMPlan();
      }
    }
  }

  function onDMRuleSave() {
    if (!dmModel || !dmRulesCore) return;
    activeProfile().then(function (profile) {
      if (!profile) {
        setDMNote('#dm-rule-note', 'Choose a profile first.');
        return;
      }
      readDM(profile).then(function (current) {
        if (!current.ok) {
          setDMNote('#dm-rule-note', dmReasonText(current.reason));
          return;
        }
        var values = dmRuleFormValues();
        var result = dmEditingId
          ? dmRulesCore.updateRule(current.state.rules, dmEditingId, values)
          : dmRulesCore.addRule(current.state.rules, values);
        if (!result.ok) {
          setDMNote('#dm-rule-note', dmReasonText(result.reason));
          return;
        }
        var next = {
          version: 1,
          handle: current.state.handle,
          rules: result.rules,
          settings: current.state.settings,
          log: current.state.log,
        };
        writeDM(profile, next, current.revision).then(function (saved) {
          if (saved && saved.ok === true) {
            var savedName = dmEditingId ? 'Updated' : 'Saved';
            setDMNote('#dm-rule-note', savedName + ' rule. Rules are checked top to bottom.');
            resetDMRuleForm();
            recordAudit('dm-rule-saved', 'info', 'DM rule saved', { handle: profile.handle });
            refresh();
          } else {
            setDMNote('#dm-rule-note', 'Not saved: ' + ((saved && saved.reason) || 'unknown error') + '.');
          }
        });
      });
    });
  }

  function onDMRuleRowClick(event) {
    if (!dmModel || !dmRulesCore) return;
    var button = event.target && event.target.closest ? event.target.closest('button') : null;
    if (!button) return;
    var edit = button.getAttribute('data-dm-rule-edit');
    var up = button.getAttribute('data-dm-rule-up');
    var down = button.getAttribute('data-dm-rule-down');
    var toggle = button.getAttribute('data-dm-rule-toggle');
    var remove = button.getAttribute('data-dm-rule-remove');
    if (!edit && !up && !down && !toggle && !remove) return;

    var id = edit || up || down || toggle || remove;
    activeProfile().then(function (profile) {
      if (!profile) return;
      readDM(profile).then(function (current) {
        if (!current.ok) {
          setDMNote('#dm-rule-note', dmReasonText(current.reason));
          return;
        }
        if (edit) {
          var found = current.state.rules.filter(function (rule) {
            return rule.id === edit;
          })[0];
          if (found) {
            fillDMRuleForm(found);
            setDMNote('#dm-rule-note', 'Editing rule "' + found.name + '". Change it above, then Save rule.');
          }
          return;
        }
        var result;
        var message = '';
        if (up) {
          result = dmRulesCore.moveRule(current.state.rules, up, -1);
          message = 'Moved up.';
        } else if (down) {
          result = dmRulesCore.moveRule(current.state.rules, down, 1);
          message = 'Moved down.';
        } else if (toggle) {
          var target = current.state.rules.filter(function (rule) {
            return rule.id === toggle;
          })[0];
          if (!target) {
            setDMNote('#dm-rule-note', dmReasonText('unknown-rule'));
            return;
          }
          result = dmRulesCore.updateRule(current.state.rules, toggle, { enabled: target.enabled === false });
          message = target.enabled === false ? 'Rule enabled.' : 'Rule disabled.';
        } else {
          result = dmRulesCore.removeRule(current.state.rules, remove);
          message = result.removed ? 'Rule removed.' : dmReasonText('not-found');
        }
        if (!result.ok) {
          setDMNote('#dm-rule-note', dmReasonText(result.reason));
          return;
        }
        var next = {
          version: 1,
          handle: current.state.handle,
          rules: result.rules,
          settings: current.state.settings,
          log: current.state.log,
        };
        writeDM(profile, next, current.revision).then(function (saved) {
          if (saved && saved.ok === true) {
            setDMNote('#dm-rule-note', message);
            refresh();
          } else {
            setDMNote('#dm-rule-note', 'Not saved: ' + ((saved && saved.reason) || 'unknown error') + '.');
          }
        });
      });
    });
  }

  function onDMLimitsSave() {
    if (!dmModel || !dmRulesCore) return;
    var max = document.querySelector('[data-dm-limit-max]');
    var cooldown = document.querySelector('[data-dm-limit-cooldown]');
    var age = document.querySelector('[data-dm-limit-age]');
    var settings = {
      maxPerHour: Number(max ? max.value : NaN),
      cooldownMin: Number(cooldown ? cooldown.value : NaN),
      maxAgeHours: Number(age ? age.value : NaN),
    };
    for (var key in dmModel.LIMITS) {
      var bounds = dmModel.LIMITS[key];
      var value = settings[key];
      if (!Number.isSafeInteger(value) || value < bounds.min || value > bounds.max) {
        setDMNote('#dm-limits-note', dmReasonText('invalid-settings'));
        return;
      }
    }
    activeProfile().then(function (profile) {
      if (!profile) {
        setDMNote('#dm-limits-note', 'Choose a profile first.');
        return;
      }
      readDM(profile).then(function (current) {
        if (!current.ok) {
          setDMNote('#dm-limits-note', dmReasonText(current.reason));
          return;
        }
        var next = {
          version: 1,
          handle: current.state.handle,
          rules: current.state.rules,
          settings: settings,
          log: current.state.log,
        };
        writeDM(profile, next, current.revision).then(function (saved) {
          if (saved && saved.ok === true) {
            dmLimitsHandle = null;
            setDMNote('#dm-limits-note', 'Saved limits: ' + settings.maxPerHour + '/hour, ' + settings.cooldownMin + ' min cooldown, ' + settings.maxAgeHours + ' h age limit.');
            refresh();
          } else {
            setDMNote('#dm-limits-note', 'Not saved: ' + ((saved && saved.reason) || 'unknown error') + '.');
          }
        });
      });
    });
  }

  /** Shared dry-run planner: reads the stored state and decides replies. */
  function runDMPlanner(messages) {
    if (!dmModel) return;
    activeProfile().then(function (profile) {
      if (!profile) {
        setDMNote('#dm-note', 'Choose a profile first.');
        return;
      }
      readDM(profile).then(function (current) {
        if (!current.ok) {
          setDMNote('#dm-note', dmReasonText(current.reason));
          return;
        }
        var timeLabel = new Date().toLocaleTimeString();
        var result = dmModel.dryRun(current.state, messages, Date.now(), timeLabel);
        if (!result.ok) {
          lastDMPlan = null;
          renderDMPlan();
          setDMNote('#dm-note', dmReasonText(result.reason));
          return;
        }
        lastDMPlan = {
          handle: profile.handle,
          plan: result.plan,
          counts: result.counts,
          reason: result.reason,
        };
        renderDMPlan();
        var c = result.counts;
        setDMNote(
          '#dm-note',
          'Dry run only, nothing was sent or saved: ' +
            c.planned + ' repl' + (c.planned === 1 ? 'y' : 'ies') + ' planned from ' +
            c.inbound + ' incoming (' + c.alreadyReplied + ' already replied, ' + c.cooldown + ' in cooldown, ' +
            c.noRule + ' no rule, ' + c.overCap + ' over the hourly cap, ' + c.stale + ' too old, ' +
            c.superseded + ' superseded).'
        );
      });
    });
  }

  function onDMDryRun() {
    if (!dmModel) return;
    var input = document.querySelector('[data-dm-scan]');
    var parsedScan = dmModel.parseScan(input ? input.value : '');
    if (!parsedScan.ok) {
      lastDMPlan = null;
      renderDMPlan();
      setDMNote('#dm-note', dmReasonText(parsedScan.reason));
      return;
    }
    runDMPlanner(parsedScan.messages);
  }

  var DM_SCAN_REASONS = {
    'core-unavailable': 'The DM scan core is missing; rebuild and reload the extension.',
    'not-a-conversation': 'Open a conversation at x.com/messages/<id>, then scan again.',
    'selectors-unavailable': 'The selector set is unavailable; rebuild and reload the extension.',
    'dm-conversation-missing': 'The DM conversation container did not match; the dm selectors are unprobed until the live DM check runs.',
    'dm-scan-failed': 'The DM scan failed on the page.',
    'dm-send-not-verified': 'DM sending is disabled until the live DM check verifies the composer.',
  };

  function dmScanReasonText(reason, result) {
    var detail = result && typeof result.detail === 'string' && result.detail ? ' ' + result.detail : '';
    var base = DM_SCAN_REASONS[reason] || 'The DM scan did not run (' + reason + ').';
    return base + detail;
  }

  /** Explains a scan that ran but kept zero messages, from the skip counts. */
  function dmScanEmptyText(result) {
    var c = result && result.counts ? result.counts : null;
    if (!c) return 'The scan read the conversation but kept no messages.';
    var parts = [];
    if (c.threadsSkippedGroup) parts.push(c.threadsSkippedGroup + ' group-or-unproven conversation(s)');
    if (c.threadsSkippedSender) parts.push(c.threadsSkippedSender + ' conversation(s) without a partner handle');
    if (c.threadsSkippedShape) parts.push(c.threadsSkippedShape + ' malformed conversation(s)');
    if (c.skippedNoId) parts.push(c.skippedNoId + ' message(s) without an id');
    if (c.skippedBadTime) parts.push(c.skippedBadTime + ' message(s) without an absolute time');
    if (c.skippedBadText) parts.push(c.skippedBadText + ' message(s) without text');
    if (c.skippedBadDirection) parts.push(c.skippedBadDirection + ' message(s) with unknown direction');
    var head = 'The scan read the conversation but kept 0 messages';
    if (parts.length) head += ' (' + parts.join(', ') + ')';
    head += '. Nothing was sent. The dm selectors are unprobed until the live DM check runs.';
    return head;
  }

  /** Read-only scan of the open X conversation tab, fed into the planner. */
  function onDMScanTab() {
    if (!dmModel) return;
    setDMNote('#dm-note', 'Scanning the open X conversation tab...');
    findXTab().then(function (tab) {
      if (!tab) {
        lastDMPlan = null;
        renderDMPlan();
        setDMNote('#dm-note', 'Open x.com in a tab first. Then open a conversation and scan again.');
        return;
      }
      askDmScan(tab).then(function (result) {
        if (!result || result.ok !== true) {
          lastDMPlan = null;
          renderDMPlan();
          setDMNote('#dm-note', dmScanReasonText(result && result.reason ? result.reason : 'dm-scan-failed', result));
          return;
        }
        var messages = Array.isArray(result.messages) ? result.messages : [];
        if (messages.length === 0) {
          lastDMPlan = null;
          renderDMPlan();
          setDMNote('#dm-note', dmScanEmptyText(result));
          return;
        }
        runDMPlanner(messages);
      });
    });
  }

  function onDMLogClear() {
    if (!dmModel || !dmRulesCore) return;
    activeProfile().then(function (profile) {
      if (!profile) return;
      readDM(profile).then(function (current) {
        if (!current.ok) {
          setDMNote('#dm-log-note', dmReasonText(current.reason));
          return;
        }
        var count = current.state.log.entries.length;
        if (count === 0) {
          setDMNote('#dm-log-note', 'The replied log is already empty.');
          return;
        }
        var next = {
          version: 1,
          handle: current.state.handle,
          rules: current.state.rules,
          settings: current.state.settings,
          log: { version: 1, entries: [] },
        };
        writeDM(profile, next, current.revision).then(function (saved) {
          if (saved && saved.ok === true) {
            setDMNote('#dm-log-note', 'Cleared ' + count + ' replied record' + (count === 1 ? '' : 's') + '. Cleared messages can be answered again if they are still in the inbox.');
            refresh();
          } else {
            setDMNote('#dm-log-note', 'Not saved: ' + ((saved && saved.reason) || 'unknown error') + '.');
          }
        });
      });
    });
  }

  function bindDM() {
    if (!dmModel) return;
    var save = document.querySelector('[data-dm-rule-save]');
    if (save) save.addEventListener('click', onDMRuleSave);
    var cancel = document.querySelector('[data-dm-rule-cancel]');
    if (cancel) {
      cancel.addEventListener('click', function () {
        resetDMRuleForm();
        setDMNote('#dm-rule-note', 'Edit cancelled.');
      });
    }
    var rows = document.querySelector('[data-dm-rule-rows]');
    if (rows) rows.addEventListener('click', onDMRuleRowClick);
    var limitsSave = document.querySelector('[data-dm-limits-save]');
    if (limitsSave) limitsSave.addEventListener('click', onDMLimitsSave);
    var dryRun = document.querySelector('[data-dm-dryrun]');
    if (dryRun) dryRun.addEventListener('click', onDMDryRun);
    var scanTab = document.querySelector('[data-dm-scan-tab]');
    if (scanTab) scanTab.addEventListener('click', onDMScanTab);
    var logClear = document.querySelector('[data-dm-log-clear]');
    if (logClear) logClear.addEventListener('click', onDMLogClear);
  }

  // ---------------------------------------------------------------------
  // Analytics workspace (own posts: best posts, heatmap, CSV)
  // ---------------------------------------------------------------------

  var ANALYTICS_REASONS = {
    'corrupt-analytics': 'The saved analytics record is not valid; it was left untouched.',
    'no-core': 'The analytics core is missing; rebuild and reload the extension.',
    'invalid-json': 'That is not valid JSON.',
    'empty-scan': 'The scan is empty.',
    'invalid-posts': 'Every post needs an id, at (ms), likes, reposts and replies (whole numbers, 0 or more); views and media are optional.',
    'invalid-threshold': 'Threshold must be a whole number from 0 to 1000000000.',
    'invalid-options': 'The report could not be built with those options.',
    'invalid-post': 'A post in the scan is malformed.',
    'too-many-posts': 'Too many posts in one scan (maximum 5000).',
  };

  function analyticsReasonText(reason) {
    return ANALYTICS_REASONS[reason] || 'Not saved: ' + reason + '.';
  }

  function analyticsKeyFor(profile) {
    if (!analyticsModel || !profile) return null;
    return analyticsModel.storeKey(profile.handle);
  }

  function readAnalytics(profile) {
    var key = analyticsKeyFor(profile);
    if (!key) {
      return Promise.resolve({ ok: false, reason: 'invalid-options', state: null, revision: 0, missing: true });
    }
    return send({ type: messages.TYPES.READ, key: key }).then(function (record) {
      var missing = !record || record.reason === 'missing';
      var revision = record && record.ok === true ? record.revision : 0;
      if (!missing && (!record || record.ok !== true)) {
        return { ok: false, reason: 'corrupt-analytics', state: null, revision: 0, missing: false };
      }
      var value = record && record.ok === true ? record.value : null;
      var parsed = analyticsModel.readState(value, profile.handle);
      if (!parsed.ok) {
        return { ok: false, reason: parsed.reason, state: null, revision: revision, missing: missing };
      }
      return { ok: true, state: parsed.state, reason: parsed.reason, revision: revision, missing: missing };
    });
  }

  function writeAnalytics(profile, state, revision) {
    var key = analyticsKeyFor(profile);
    if (!key) return Promise.resolve(null);
    return send({ type: messages.TYPES.WRITE, key: key, value: state, expectedRevision: revision });
  }

  function padAnalyticsHour(value) {
    return value < 10 ? '0' + value : String(value);
  }

  function renderAnalyticsBest(report) {
    var body = document.querySelector('[data-analytics-best-rows]');
    var badge = document.querySelector('[data-analytics-best-badge]');
    if (!body) return;
    while (body.firstChild) body.removeChild(body.firstChild);
    var rows = report && report.ok ? report.best : [];
    var total = report && report.ok ? report.summary.count : 0;
    if (badge) badge.textContent = report && report.ok ? rows.length + ' of ' + total : 'not run';
    if (!report || !report.ok || total === 0) {
      var empty = document.createElement('tr');
      var cell = document.createElement('td');
      cell.colSpan = 7;
      cell.textContent = 'Build a report to see the best posts.';
      empty.appendChild(cell);
      body.appendChild(empty);
      return;
    }
    if (rows.length === 0) {
      var none = document.createElement('tr');
      var noneCell = document.createElement('td');
      noneCell.colSpan = 7;
      noneCell.textContent = 'No post has at least ' + report.threshold + ' likes.';
      none.appendChild(noneCell);
      body.appendChild(none);
      return;
    }
    rows.forEach(function (post) {
      var tr = document.createElement('tr');
      var when = document.createElement('td');
      when.textContent = new Date(post.at).toLocaleString();
      tr.appendChild(when);
      var id = document.createElement('td');
      id.textContent = '#' + post.id + (post.media && post.media !== 'none' ? ' (' + post.media + ')' : '');
      tr.appendChild(id);
      ['likes', 'reposts', 'replies'].forEach(function (field) {
        var td = document.createElement('td');
        td.textContent = String(post[field]);
        tr.appendChild(td);
      });
      var views = document.createElement('td');
      views.textContent = post.views === null ? '-' : String(post.views);
      tr.appendChild(views);
      var engagement = document.createElement('td');
      engagement.textContent = analyticsCore
        ? String(analyticsCore.engagement(post))
        : String(post.likes + post.reposts + post.replies);
      tr.appendChild(engagement);
      body.appendChild(tr);
    });
  }

  function renderAnalyticsHeatmap(report) {
    var head = document.querySelector('[data-analytics-heatmap-head]');
    var body = document.querySelector('[data-analytics-heatmap]');
    var zone = document.querySelector('[data-analytics-zone]');
    if (zone) {
      zone.textContent = report && report.ok
        ? report.offsetLabel + (report.resolvedZone ? '' : ' (unknown zone)')
        : 'UTC';
    }
    if (!head || !body) return;
    while (head.firstChild) head.removeChild(head.firstChild);
    while (body.firstChild) body.removeChild(body.firstChild);
    var headRow = document.createElement('tr');
    var corner = document.createElement('th');
    corner.setAttribute('scope', 'col');
    corner.textContent = 'Day';
    headRow.appendChild(corner);
    for (var hour = 0; hour < 24; hour += 1) {
      var th = document.createElement('th');
      th.setAttribute('scope', 'col');
      th.textContent = padAnalyticsHour(hour);
      headRow.appendChild(th);
    }
    head.appendChild(headRow);
    var names = analyticsCore
      ? analyticsCore.DAY_NAMES
      : ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    var grid = report && report.ok ? report.heatmap.grid : null;
    var max = report && report.ok ? report.heatmap.max : 0;
    for (var day = 0; day < 7; day += 1) {
      var tr = document.createElement('tr');
      var label = document.createElement('th');
      label.setAttribute('scope', 'row');
      label.textContent = names[day];
      tr.appendChild(label);
      for (var h = 0; h < 24; h += 1) {
        var td = document.createElement('td');
        var cell = grid ? grid[day][h] : null;
        if (cell && cell.count > 0) {
          td.textContent = String(Math.round(cell.avg));
          td.title =
            names[day] + ' ' + padAnalyticsHour(h) + ':00 - avg ' + (Math.round(cell.avg * 10) / 10) +
            ' from ' + cell.count + ' post' + (cell.count === 1 ? '' : 's');
          td.setAttribute('data-count', String(cell.count));
          td.setAttribute('data-avg', String(Math.round(cell.avg * 10) / 10));
          var strength = max > 0 ? Math.max(0.08, Math.min(1, cell.avg / max)) : 0;
          td.style.backgroundColor = 'rgba(29, 155, 240, ' + (0.08 + 0.5 * strength).toFixed(2) + ')';
        } else {
          td.textContent = '';
          td.title = (names[day] || '') + ' ' + padAnalyticsHour(h) + ':00 - no posts';
        }
        tr.appendChild(td);
      }
      body.appendChild(tr);
    }
  }

  function renderAnalyticsTimes(report) {
    var body = document.querySelector('[data-analytics-times-rows]');
    if (!body) return;
    while (body.firstChild) body.removeChild(body.firstChild);
    var times = report && report.ok ? report.bestTimes : [];
    if (times.length === 0) {
      var empty = document.createElement('tr');
      var cell = document.createElement('td');
      cell.colSpan = 4;
      cell.textContent = 'Build a report to see the best posting times.';
      empty.appendChild(cell);
      body.appendChild(empty);
      return;
    }
    times.forEach(function (slot) {
      var tr = document.createElement('tr');
      var day = document.createElement('td');
      day.textContent = slot.dayName;
      tr.appendChild(day);
      var hour = document.createElement('td');
      hour.textContent = padAnalyticsHour(slot.hour) + ':00';
      tr.appendChild(hour);
      var avg = document.createElement('td');
      avg.textContent = String(Math.round(slot.avg * 10) / 10);
      tr.appendChild(avg);
      var count = document.createElement('td');
      count.textContent = String(slot.count);
      tr.appendChild(count);
      body.appendChild(tr);
    });
  }

  function renderAnalyticsStats(report) {
    var set = function (name, value) {
      setText('[data-analytics="' + name + '"]', value);
    };
    if (!report || !report.ok) {
      set('count', '-');
      set('engagement', '-');
      set('avg', '-');
      set('views', '-');
      return;
    }
    var s = report.summary;
    set('count', String(s.count));
    set('engagement', String(s.likes + s.reposts + s.replies));
    set('avg', String(Math.round(s.avgEngagement * 10) / 10));
    set('views', s.viewsKnown ? String(s.views) : s.count > 0 ? 'not in scan' : '-');
  }

  function renderAnalytics(snapshot, accountsState) {
    if (!analyticsModel) return;
    var active = accountsState && accountsState.active ? accountsState.active : null;
    var placeholder = function (text) {
      renderAnalyticsStats(null);
      renderAnalyticsBest(null);
      renderAnalyticsHeatmap(null);
      renderAnalyticsTimes(null);
      setText('[data-analytics-saved]', 'not saved');
      setText('#analytics-note', text);
    };
    if (!active) {
      placeholder('Choose a profile first.');
      return;
    }
    var key = analyticsKeyFor(active);
    var entry = key && snapshot && snapshot.entries ? snapshot.entries[key] : null;
    var value = entry && Object.prototype.hasOwnProperty.call(entry, 'value') ? entry.value : null;
    var parsed = entry
      ? analyticsModel.readState(value, active.handle)
      : { ok: true, state: analyticsModel.emptyState(active.handle), reason: 'empty' };
    if (!parsed.ok) {
      placeholder(analyticsReasonText(parsed.reason));
      setText('[data-analytics-saved]', 'corrupt');
      return;
    }
    var state = parsed.state;
    var thresholdInput = document.querySelector('[data-analytics-threshold]');
    if (thresholdInput && analyticsThresholdHandle !== active.handle) {
      analyticsThresholdHandle = active.handle;
      thresholdInput.value = String(state.threshold);
    }
    var report = analyticsModel.buildReport(state, {
      threshold: state.threshold,
      timeZone: active.timezone,
    });
    setText('[data-analytics-saved]', state.savedAt ? 'saved' : 'not saved');
    if (!report.ok) {
      placeholder(analyticsReasonText(report.reason));
      return;
    }
    renderAnalyticsStats(report);
    renderAnalyticsBest(report);
    renderAnalyticsHeatmap(report);
    renderAnalyticsTimes(report);
    if (state.posts.length === 0) {
      analyticsNoteHandle = active.handle;
      setText('#analytics-note', 'Paste a scan above and click Build report.');
    } else if (analyticsNoteHandle !== active.handle) {
      analyticsNoteHandle = active.handle;
      setText(
        '#analytics-note',
        'Report from ' + state.posts.length + ' saved post' + (state.posts.length === 1 ? '' : 's') +
          '; threshold ' + state.threshold + ' likes.'
      );
    }
  }

  function readAnalyticsThresholdInput() {
    var input = document.querySelector('[data-analytics-threshold]');
    return analyticsModel.readThreshold(input ? input.value : '');
  }

  function onAnalyticsBuild() {
    if (!analyticsModel) return;
    var threshold = readAnalyticsThresholdInput();
    if (!threshold.ok) {
      setText('#analytics-note', analyticsReasonText(threshold.reason));
      return;
    }
    var scanInput = document.querySelector('[data-analytics-scan]');
    var text = scanInput ? scanInput.value.trim() : '';
    var pasted = null;
    if (text.length > 0) {
      var parsedScan = analyticsModel.parseScan(text);
      if (!parsedScan.ok) {
        setText('#analytics-note', analyticsReasonText(parsedScan.reason));
        return;
      }
      pasted = parsedScan.posts;
    }
    activeProfile().then(function (profile) {
      if (!profile) {
        setText('#analytics-note', 'Choose a profile first.');
        return;
      }
      readAnalytics(profile).then(function (current) {
        if (!current.ok) {
          setText('#analytics-note', analyticsReasonText(current.reason));
          return;
        }
        var posts = pasted !== null ? pasted : current.state.posts;
        if (posts.length === 0) {
          setText('#analytics-note', 'Paste a scan above first.');
          return;
        }
        var next = {
          version: 1,
          handle: current.state.handle,
          savedAt: Date.now(),
          threshold: threshold.value,
          posts: posts,
        };
        writeAnalytics(profile, next, current.revision).then(function (saved) {
          if (saved && saved.ok === true) {
            setText(
              '#analytics-note',
              'Saved ' + posts.length + ' post' + (posts.length === 1 ? '' : 's') + '; report updated below.'
            );
            recordAudit('analytics-built', 'info', 'Analytics report built', {
              handle: profile.handle,
              posts: posts.length,
            });
            refresh();
          } else {
            setText('#analytics-note', 'Not saved: ' + ((saved && saved.reason) || 'unknown error') + '.');
          }
        });
      });
    });
  }

  function onAnalyticsApply() {
    if (!analyticsModel) return;
    var threshold = readAnalyticsThresholdInput();
    if (!threshold.ok) {
      setText('#analytics-note', analyticsReasonText(threshold.reason));
      return;
    }
    activeProfile().then(function (profile) {
      if (!profile) {
        setText('#analytics-note', 'Choose a profile first.');
        return;
      }
      readAnalytics(profile).then(function (current) {
        if (!current.ok) {
          setText('#analytics-note', analyticsReasonText(current.reason));
          return;
        }
        var next = {
          version: 1,
          handle: current.state.handle,
          savedAt: current.state.savedAt,
          threshold: threshold.value,
          posts: current.state.posts,
        };
        writeAnalytics(profile, next, current.revision).then(function (saved) {
          if (saved && saved.ok === true) {
            setText('#analytics-note', 'Threshold set to ' + threshold.value + ' likes.');
            refresh();
          } else {
            setText('#analytics-note', 'Not saved: ' + ((saved && saved.reason) || 'unknown error') + '.');
          }
        });
      });
    });
  }

  function onAnalyticsCsv() {
    if (!analyticsModel) return;
    activeProfile().then(function (profile) {
      if (!profile) {
        setText('#analytics-note', 'Choose a profile first.');
        return;
      }
      readAnalytics(profile).then(function (current) {
        if (!current.ok) {
          setText('#analytics-note', analyticsReasonText(current.reason));
          return;
        }
        var report = analyticsModel.buildReport(current.state, {
          threshold: current.state.threshold,
          timeZone: profile.timezone,
        });
        if (!report.ok) {
          setText('#analytics-note', analyticsReasonText(report.reason));
          return;
        }
        if (report.csvRows === 0) {
          setText('#analytics-note', 'No posts saved yet; build a report first.');
          return;
        }
        download('queuebird-analytics-' + profile.handle + '.csv', report.csv, 'text/csv;charset=utf-8');
        setText(
          '#analytics-note',
          'Exported ' + report.csvRows + ' post' + (report.csvRows === 1 ? '' : 's') + ' to CSV.'
        );
      });
    });
  }

  function bindAnalytics() {
    if (!analyticsModel) return;
    var build = document.querySelector('[data-analytics-build]');
    if (build) build.addEventListener('click', onAnalyticsBuild);
    var apply = document.querySelector('[data-analytics-apply]');
    if (apply) apply.addEventListener('click', onAnalyticsApply);
    var csvButton = document.querySelector('[data-analytics-csv]');
    if (csvButton) csvButton.addEventListener('click', onAnalyticsCsv);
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
        refreshLiveButton();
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
    bindLike();
    bindSourceList();
    bindPostNow();
    bindSettings();
    bindLibrary();
    bindCommunities();
    bindDM();
    bindAnalytics();
    bindProxyWatcher();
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
