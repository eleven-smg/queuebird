(function (root, factory) {
  const profilesApi = factory();
  if (typeof module === 'object' && module.exports) module.exports = profilesApi;
  root.QueuebirdUserScriptProfiles = profilesApi;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Userscript persistence for the profile book (`core/profiles.js`).
   *
   * The book is stored as its internal value
   * `{ profiles: { handle: profile }, order: [...], selected }` and hydrated
   * through `readProfileBook`, which is strict: a stored profile missing a field
   * is rejected instead of being repaired with defaults. Defaulting a missing
   * `status` to `active` would silently un-pause an account.
   *
   * Nothing here deletes or repairs a record it cannot read. A malformed value is
   * reported as `corrupt` and left in place; overwriting it needs an explicit
   * `allowOverwrite`. No DOM, network, clock or randomness: the store and the
   * storage adapter are injected.
   */

  const OK = 'ok';
  const EMPTY = 'empty';
  const CORRUPT = 'corrupt';
  const UNREADABLE = 'unreadable';
  const INVALID_BOOK = 'invalid-book';
  const CONFLICT = 'conflict';
  const WRITE_FAILED = 'write-failed';
  const INVALID_STORE = 'invalid-store';
  const INVALID_KEY = 'invalid-key';
  const INVALID_OPTIONS = 'invalid-options';

  const DEFAULT_KEY = 'profiles';
  const MISSING = 'missing';
  const MALFORMED = 'malformed';
  const MALFORMED_RECORD = 'malformed-record';
  const ADAPTER_ERROR = 'adapter-error';

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function isValidKey(key) {
    return typeof key === 'string' && key.length > 0;
  }

  function profilesModule() {
    return typeof module === 'object' && module.exports
      ? require('../../core/profiles.js')
      : globalThis.QueuebirdCore.profiles;
  }

  /** A plain, JSON-safe copy with exactly the documented profile fields. */
  function toStorageValue(book) {
    const profiles = {};
    for (const handle of book.order) {
      const profile = book.profiles[handle];
      profiles[handle] = {
        handle: profile.handle,
        displayName: profile.displayName,
        timezone: profile.timezone,
        createdAt: profile.createdAt,
        warmupStage: profile.warmupStage,
        limits: {
          posts: profile.limits.posts,
          replies: profile.limits.replies,
          follows: profile.limits.follows,
        },
        status: profile.status,
      };
    }
    return { profiles, order: book.order.slice(), selected: book.selected };
  }

  function createProfileStore(options) {
    const opts = isRecord(options) ? options : {};
    const store = opts.store;
    const profiles = opts.profiles || profilesModule();
    const key = typeof opts.key === 'string' ? opts.key : DEFAULT_KEY;

    let usable = false;
    try {
      usable =
        isRecord(store) &&
        typeof store.read === 'function' &&
        typeof store.write === 'function';
    } catch (_) {
      usable = false;
    }

    if (!usable || !isValidKey(key)) {
      const reason = usable ? INVALID_KEY : INVALID_STORE;
      return {
        load: function load() {
          return { ok: false, book: null, revision: 0, reason };
        },
        save: function save() {
          return { ok: false, revision: 0, reason };
        },
        key,
        status: function status() {
          return { key, usable: false };
        },
      };
    }

    function readRecord() {
      try {
        return store.read(key);
      } catch (_) {
        return { ok: false, value: null, revision: 0, reason: ADAPTER_ERROR };
      }
    }

    /**
     * Reads the stored book.
     *
     * `missing` is a fresh install, not an error: it returns an empty book with
     * reason `empty`. A record that exists but cannot be read or parsed is
     * `corrupt` or `unreadable`, and it is never rewritten here.
     */
    function load() {
      const read = readRecord();

      if (read.reason === MISSING) {
        const empty = profiles.createProfileBook();
        return { ok: true, book: empty.book, revision: 0, reason: EMPTY };
      }
      if (read.reason === MALFORMED) {
        return { ok: false, book: null, revision: 0, reason: CORRUPT };
      }
      if (read.reason === ADAPTER_ERROR) {
        return { ok: false, book: null, revision: 0, reason: UNREADABLE };
      }
      if (!read.ok) {
        return { ok: false, book: null, revision: 0, reason: UNREADABLE };
      }

      const book = profiles.readProfileBook(read.value);
      if (book === null) {
        return { ok: false, book: null, revision: read.revision, reason: CORRUPT };
      }

      return { ok: true, book, revision: read.revision, reason: OK };
    }

    /**
     * Writes the book.
     *
     * `expectedRevision` gives a compare-and-set write. Without it the write is
     * unconditional, except that an existing malformed record is preserved
     * unless `allowOverwrite: true` is passed: a transient parse failure must not
     * silently discard a user's accounts.
     */
    function save(book, options) {
      const current = profiles.readProfileBook(book);
      if (current === null) {
        return { ok: false, revision: 0, reason: INVALID_BOOK };
      }

      let expectedRevision;
      let allowOverwrite = false;
      try {
        if (options !== undefined && options !== null) {
          if (!isRecord(options)) {
            return { ok: false, revision: 0, reason: INVALID_OPTIONS };
          }
          expectedRevision = options.expectedRevision;
          allowOverwrite = options.allowOverwrite === true;
        }
      } catch (_) {
        return { ok: false, revision: 0, reason: INVALID_OPTIONS };
      }

      const conditional = expectedRevision !== undefined && expectedRevision !== null;
      if (conditional && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)) {
        return { ok: false, revision: 0, reason: INVALID_OPTIONS };
      }

      const existing = readRecord();
      if (existing.reason === ADAPTER_ERROR) {
        return { ok: false, revision: 0, reason: UNREADABLE };
      }
      if (existing.reason === MALFORMED && !allowOverwrite && !conditional) {
        return { ok: false, revision: 0, reason: CORRUPT };
      }

      let written;
      try {
        written = store.write(
          key,
          toStorageValue(current),
          conditional ? { expectedRevision } : {}
        );
      } catch (_) {
        return { ok: false, revision: 0, reason: WRITE_FAILED };
      }
      if (!isRecord(written)) {
        return { ok: false, revision: 0, reason: WRITE_FAILED };
      }
      if (written.ok) {
        return { ok: true, revision: written.revision, reason: OK };
      }
      if (written.reason === 'stale-revision') {
        return { ok: false, revision: written.revision, reason: CONFLICT };
      }
      if (written.reason === MALFORMED || written.reason === MALFORMED_RECORD) {
        return { ok: false, revision: 0, reason: CORRUPT };
      }
      return { ok: false, revision: written.revision, reason: WRITE_FAILED };
    }

    function status() {
      return { key, usable: true };
    }

    return { load, save, key, status };
  }

  return {
    createProfileStore,
    DEFAULT_KEY,
  };
});
