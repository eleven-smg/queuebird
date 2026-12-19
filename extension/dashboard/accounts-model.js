(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../../core/profiles.js'));
  } else {
    root.QueuebirdAccountsModel = factory(root.QueuebirdCore.profiles);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (profiles) {
  'use strict';

  /**
   * Accounts workspace view model.
   *
   * The dashboard owns the DOM; this module decides what the Accounts workspace
   * says and how an add/switch changes the stored book. It reads the profile
   * book strictly through `core/profiles.js`: a stored record that cannot be
   * read is reported as `corrupt` and is never repaired here.
   *
   * No DOM, network, clock or randomness: input is the storage snapshot that
   * `live.js` already collects, and the operations return a new book.
   */

  const OK = 'ok';
  const EMPTY = 'empty';
  const CORRUPT = 'corrupt';
  const INVALID_INPUT = 'invalid-input';
  const INVALID_JSON = 'invalid-json';
  const TOO_LARGE = 'too-large';
  const MAX_IMPORT_TEXT = 512 * 1024;

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function copyProfile(profile) {
    return {
      handle: profile.handle,
      displayName: profile.displayName,
      timezone: profile.timezone,
      warmupStage: profile.warmupStage,
      status: profile.status,
      limits: {
        posts: profile.limits.posts,
        replies: profile.limits.replies,
        follows: profile.limits.follows,
      },
      proxy:
        profile.proxy === null || profile.proxy === undefined
          ? null
          : {
              type: profile.proxy.type,
              host: profile.proxy.host,
              port: profile.proxy.port,
            },
    };
  }

  function emptyState(reason) {
    return {
      ok: true,
      state: EMPTY,
      reason,
      active: null,
      profiles: [],
      count: 0,
      selected: null,
      revision: 0,
    };
  }

  /**
   * Builds the Accounts view from `{ entries }` as collected by `live.js`.
   *
   * `entries.profiles` is the `{ value, revision }` envelope the worker returns.
   * A missing envelope is a fresh install (`empty`), not an error. A present but
   * unreadable envelope is `corrupt` and keeps `ok: false`, so the UI can say so
   * instead of pretending there are no accounts.
   */
  function buildAccountsState(input) {
    const source = isRecord(input) ? input : {};
    const entries = isRecord(source.entries) ? source.entries : {};
    const record = entries.profiles;

    if (record === undefined) {
      return emptyState(EMPTY);
    }
    if (!isRecord(record)) {
      return {
        ok: false,
        state: CORRUPT,
        reason: CORRUPT,
        active: null,
        profiles: [],
        count: 0,
        selected: null,
        revision: 0,
      };
    }

    const book = profiles.readProfileBook(record.value);
    if (book === null) {
      return {
        ok: false,
        state: CORRUPT,
        reason: CORRUPT,
        active: null,
        profiles: [],
        count: 0,
        selected: null,
        revision: 0,
      };
    }

    const listed = profiles.listProfiles(book);
    const list = listed.ok ? listed.profiles.map(copyProfile) : [];
    const active = profiles.activeProfile(book);

    return {
      ok: true,
      state: list.length === 0 ? EMPTY : OK,
      reason: OK,
      active: active.ok ? copyProfile(active.profile) : null,
      profiles: list,
      count: list.length,
      selected: book.selected,
      revision: typeof record.revision === 'number' ? record.revision : 0,
    };
  }

  /** A valid empty book, for the first profile on a fresh install. */
  function emptyBook() {
    const created = profiles.createProfileBook();
    return created.ok ? created.book : { profiles: {}, order: [], selected: null };
  }

  /**
   * Adds a profile to a stored book value. Returns a new book or a reason.
   *
   * `handle` is the only required input; `core/profiles.js` fills the rest with
   * documented defaults. An existing handle is refused, never overwritten.
   */
  function addProfile(rawBook, handle) {
    const result = profiles.addProfile(rawBook, { handle });
    if (!result.ok) {
      return { ok: false, book: null, reason: result.reason };
    }
    return { ok: true, book: result.book, reason: OK };
  }

  /** Selects an existing profile. An unknown handle is refused. */
  function selectProfile(rawBook, handle) {
    const result = profiles.selectProfile(rawBook, handle);
    if (!result.ok) {
      return { ok: false, book: null, reason: result.reason };
    }
    return { ok: true, book: result.book, reason: OK };
  }

  /**
   * Updates the editable fields of one profile: timezone and daily limits.
   *
   * Everything else (handle, display name, creation time, stage, status) is
   * carried through unchanged, so this cannot silently un-pause an account.
   * `core/profiles.js` validates the zone and the limits; a bad value is
   * refused instead of normalised.
   */
  function updateProfile(rawBook, handle, changes) {
    const current = profiles.readProfileBook(rawBook);
    if (current === null) {
      return { ok: false, book: null, reason: CORRUPT };
    }

    const found = profiles.getProfile(current, handle);
    if (!found.ok) {
      return { ok: false, book: null, reason: found.reason };
    }

    const source = isRecord(changes) ? changes : {};
    const built = profiles.createProfile({
      handle: found.profile.handle,
      displayName: found.profile.displayName,
      timezone:
        source.timezone === undefined ? found.profile.timezone : source.timezone,
      createdAt: found.profile.createdAt,
      warmupStage: found.profile.warmupStage,
      limits: source.limits === undefined ? found.profile.limits : source.limits,
      status: found.profile.status,
      proxy: source.proxy === undefined ? found.profile.proxy : source.proxy,
    });
    if (!built.ok) {
      return { ok: false, book: null, reason: built.reason };
    }

    return {
      ok: true,
      book: {
        profiles: { ...current.profiles, [built.profile.handle]: built.profile },
        order: current.order.slice(),
        selected: current.selected,
      },
      reason: OK,
    };
  }

  /**
   * The JSON-safe value to persist. The internal book shape is what
   * `readProfileBook` accepts, so hydration can stay strict.
   */
  function toStorageValue(book) {
    const current = profiles.readProfileBook(book);
    if (current === null) return null;
    return {
      profiles: current.profiles,
      order: current.order.slice(),
      selected: current.selected,
    };
  }

  /** Portable export payload, or a reason. */
  function exportProfileData(rawBook) {
    const book = profiles.readProfileBook(rawBook);
    if (book === null) return { ok: false, value: null, reason: CORRUPT };
    return profiles.exportProfiles(book);
  }

  /**
   * Imports a pasted profile-book export into an existing book.
   *
   * The payload is parsed here, then validated all-or-nothing by
   * `core/profiles.js`: a malformed entry or a handle that already exists
   * refuses the whole import rather than writing a partial book. The returned
   * book is new; the input is never mutated.
   */
  function importProfileData(rawBook, text) {
    const book = profiles.readProfileBook(rawBook);
    if (book === null) {
      return { ok: false, book: null, added: 0, reason: CORRUPT, index: null };
    }
    if (typeof text !== 'string') {
      return { ok: false, book: null, added: 0, reason: INVALID_INPUT, index: null };
    }
    if (text.length > MAX_IMPORT_TEXT) {
      return { ok: false, book: null, added: 0, reason: TOO_LARGE, index: null };
    }

    let payload;
    try {
      payload = JSON.parse(text);
    } catch (_) {
      return { ok: false, book: null, added: 0, reason: INVALID_JSON, index: null };
    }

    return profiles.importProfiles(book, payload);
  }

  /**
   * Checks the active profile against the handle detected on the X tab.
   *
   * This is `core/profiles.js` `identityGuard` with the dashboard's profile
   * shape. A missing or mismatched handle blocks; the reason is passed through
   * so the page can name it. It does not read X itself.
   */
  function checkIdentity(rawProfile, detectedHandle) {
    if (!isRecord(rawProfile)) {
      return { ok: false, decision: 'block', reason: 'no-profile' };
    }
    return profiles.identityGuard({
      profile: rawProfile,
      detectedHandle: detectedHandle,
    });
  }

  /**
   * Blocks an action unless the active profile's identity is confirmed.
   *
   * `state` is a `buildAccountsState` result and `detectedHandle` is what the
   * X tab shows. Publish and cleanup both go through this, so an unknown or
   * mismatched account cannot act even when the action itself is only a
   * preview today. No profile, an unknown profile and an unconfirmed handle all
   * block with the reason from `core/profiles.identityGuard`.
   */
  function identityGate(state, detectedHandle) {
    const active = isRecord(state) && isRecord(state.active) ? state.active : null;
    return checkIdentity(active, detectedHandle);
  }

  return {
    buildAccountsState,
    addProfile,
    selectProfile,
    updateProfile,
    checkIdentity,
    identityGate,
    toStorageValue,
    exportProfileData,
    importProfileData,
    emptyBook,
    EMPTY,
    CORRUPT,
    INVALID_INPUT,
    INVALID_JSON,
    TOO_LARGE,
  };
});
