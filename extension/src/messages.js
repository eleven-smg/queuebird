(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.QueuebirdMessages = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Message protocol shared by the extension page, content script and worker.
   *
   * Pure: no chrome.*, no DOM, no network. Validation returns a result object;
   * it never throws on hostile input.
   */

  const TYPES = Object.freeze({
    PING: 'queuebird:ping',
    LIST: 'queuebird:list',
    READ: 'queuebird:read',
    WRITE: 'queuebird:write',
    OPEN: 'queuebird:open',
    HARVEST: 'queuebird:harvest',
    HARVEST_CLEANUP: 'queuebird:harvest-cleanup',
    CLEANUP_SCAN: 'queuebird:cleanup-scan',
    PUBLISH: 'queuebird:publish',
    LIKE: 'queuebird:like',
    LIKE_STOP: 'queuebird:like-stop',
    POST_NOW: 'queuebird:post-now',
    POST_NOW_STOP: 'queuebird:post-now-stop',
    DM_SCAN: 'queuebird:dm-scan',
    DM_REPLY: 'queuebird:dm-reply',
    DM_STOP: 'queuebird:dm-stop',
  });

  const REASONS = Object.freeze({
    INVALID_MESSAGE: 'invalid-message',
    INVALID_KEY: 'invalid-key',
    INVALID_VALUE: 'invalid-value',
    INVALID_EXPECTED_REVISION: 'invalid-expected-revision',
    INVALID_CONFIRM: 'invalid-confirm',
    UNKNOWN_MESSAGE: 'unknown-message',
  });

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function hasValue(message) {
    try {
      return 'value' in message;
    } catch (_) {
      return false;
    }
  }

  /**
   * normalizeRequest(message) -> { ok: true, type, ... } | { ok: false, reason }
   *
   * Unknown fields are dropped; the router only ever sees a normalized request.
   */
  function normalizeRequest(message) {
    if (!isRecord(message)) {
      return { ok: false, reason: REASONS.INVALID_MESSAGE };
    }

    let type;
    try {
      type = message.type;
    } catch (_) {
      return { ok: false, reason: REASONS.INVALID_MESSAGE };
    }

    if (typeof type !== 'string') {
      return { ok: false, reason: REASONS.INVALID_MESSAGE };
    }

    if (type === TYPES.PING || type === TYPES.LIST || type === TYPES.OPEN) {
      return { ok: true, type };
    }

    if (type === TYPES.HARVEST) {
      const limit = message.limit;
      if (limit !== undefined && limit !== null) {
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) {
          return { ok: false, reason: REASONS.INVALID_VALUE };
        }
      }
      const scroll = message.scroll;
      if (scroll !== undefined && typeof scroll !== 'boolean') {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      const anyPage = message.anyPage;
      if (anyPage !== undefined && typeof anyPage !== 'boolean') {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      // Harvest-time cleanup flags: strict booleans only, so a malformed
      // message can never trigger a click the owner did not ask for.
      const unlike = message.unlike;
      if (unlike !== undefined && typeof unlike !== 'boolean') {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      const unbookmark = message.unbookmark;
      if (unbookmark !== undefined && typeof unbookmark !== 'boolean') {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      const dryRun = message.dryRun;
      if (dryRun !== undefined && typeof dryRun !== 'boolean') {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      const photos = message.photos;
      if (photos !== undefined && typeof photos !== 'boolean') {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      const knownIds = message.knownIds;
      if (knownIds !== undefined) {
        if (!Array.isArray(knownIds) || knownIds.length > 5000) {
          return { ok: false, reason: REASONS.INVALID_VALUE };
        }
        for (const id of knownIds) {
          if (typeof id !== 'string' || id.trim().length === 0 || id.length > 64) {
            return { ok: false, reason: REASONS.INVALID_VALUE };
          }
        }
      }
      const validated = { ok: true, type, limit: limit };
      if (scroll !== undefined) validated.scroll = scroll;
      if (anyPage !== undefined) validated.anyPage = anyPage;
      if (unlike !== undefined) validated.unlike = unlike;
      if (unbookmark !== undefined) validated.unbookmark = unbookmark;
      if (dryRun !== undefined) validated.dryRun = dryRun;
      if (photos !== undefined) validated.photos = photos;
      if (knownIds !== undefined) validated.knownIds = knownIds;
      return validated;
    }

    // Harvest-time cleanup: strictly validated, because this one clicks.
    if (type === TYPES.HARVEST_CLEANUP) {
      const statusIds = message.statusIds;
      if (!Array.isArray(statusIds) || statusIds.length > 200) {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      for (const id of statusIds) {
        if (typeof id !== 'string' || !/^[0-9]{1,20}$/.test(id)) {
          return { ok: false, reason: REASONS.INVALID_VALUE };
        }
      }
      const unlike = message.unlike;
      if (unlike !== undefined && typeof unlike !== 'boolean') {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      const unbookmark = message.unbookmark;
      if (unbookmark !== undefined && typeof unbookmark !== 'boolean') {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      const dryRun = message.dryRun;
      if (dryRun !== undefined && typeof dryRun !== 'boolean') {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      // Optional human pace override (defaults to the rail's own 1500 ms plus
      // spread). Bounded so a malformed message can never make the rail
      // click faster than a person could react.
      const paceMs = message.paceMs;
      if (paceMs !== undefined) {
        if (!Number.isSafeInteger(paceMs) || paceMs < 300 || paceMs > 10000) {
          return { ok: false, reason: REASONS.INVALID_VALUE };
        }
      }
      const cleanup = { ok: true, type, statusIds };
      if (unlike !== undefined) cleanup.unlike = unlike;
      if (unbookmark !== undefined) cleanup.unbookmark = unbookmark;
      if (dryRun !== undefined) cleanup.dryRun = dryRun;
      if (paceMs !== undefined) cleanup.paceMs = paceMs;
      return cleanup;
    }

    // Cleanup workspace scan: read-only. Reads the open Likes, Bookmarks or
    // profile tab through the verified harvest reader and returns rows with
    // status ids and (when present) the post timestamp. It never clicks.
    if (type === TYPES.CLEANUP_SCAN) {
      const limit = message.limit;
      if (limit !== undefined && limit !== null) {
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) {
          return { ok: false, reason: REASONS.INVALID_VALUE };
        }
      }
      const scroll = message.scroll;
      if (scroll !== undefined && typeof scroll !== 'boolean') {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      const validated = { ok: true, type };
      if (limit !== undefined) validated.limit = limit;
      if (scroll !== undefined) validated.scroll = scroll;
      return validated;
    }

    if (type === TYPES.PUBLISH) {
      const text = message.text;
      if (typeof text !== 'string' || text.length === 0 || text.length > 10000) {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      const link = message.link;
      if (typeof link !== 'string' || link.length === 0 || link.length > 2048) {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      const at = message.at;
      if (!Number.isSafeInteger(at) || at < 0) {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      const handle = message.handle;
      if (typeof handle !== 'string' || handle.length === 0 || handle.length > 16) {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      const timezone = message.timezone;
      if (typeof timezone !== 'string' || timezone.length === 0 || timezone.length > 64) {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }

      let dryRun = true;
      if (message.dryRun !== undefined && message.dryRun !== null) {
        if (typeof message.dryRun !== 'boolean') {
          return { ok: false, reason: REASONS.INVALID_VALUE };
        }
        dryRun = message.dryRun;
      }

      let confirm = '';
      if (message.confirm !== undefined && message.confirm !== null) {
        if (typeof message.confirm !== 'string' || message.confirm.length > 80) {
          return { ok: false, reason: REASONS.INVALID_VALUE };
        }
        confirm = message.confirm;
      }

      // A live request must carry the per-run confirmation from the dashboard.
      // The content script repeats this check; refusing early keeps an
      // accidental live call from reaching the page at all.
      if (dryRun === false && confirm.length === 0) {
        return { ok: false, reason: REASONS.INVALID_CONFIRM };
      }

      return {
        ok: true,
        type,
        text,
        link,
        at,
        handle,
        timezone,
        dryRun,
        confirm,
      };
    }

    if (type === TYPES.LIKE) {
      // The like/save run: real actions on the open X tab. It must carry an
      // explicit confirm flag, the acting handle, at least one action, and a
      // bounded pace. `count` has no maximum: the safety rails, not the
      // message, decide how far a run may go.
      const count = message.count;
      if (!Number.isSafeInteger(count) || count < 1 || count > 100000) {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      const like = message.like;
      const bookmark = message.bookmark;
      if (typeof like !== 'boolean' || typeof bookmark !== 'boolean') {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      if (!like && !bookmark) {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      const handle = message.handle;
      if (typeof handle !== 'string' || handle.length === 0 || handle.length > 16) {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      if (message.confirm !== true) {
        return { ok: false, reason: REASONS.INVALID_CONFIRM };
      }
      const rails = message.rails;
      if (typeof rails !== 'boolean') {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      return {
        ok: true,
        type,
        count,
        like,
        bookmark,
        handle,
        confirm: true,
        rails,
      };
    }

    if (type === TYPES.LIKE_STOP) {
      return { ok: true, type };
    }

    if (type === TYPES.POST_NOW) {
      // An immediate post: the text goes into the composer and Post is clicked
      // (not Schedule). Gated like publish: the acting handle and a per-run
      // confirmation string.
      const text = message.text;
      if (typeof text !== 'string' || text.length === 0 || text.length > 10000) {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      const handle = message.handle;
      if (typeof handle !== 'string' || handle.length === 0 || handle.length > 16) {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      if (typeof message.confirm !== 'string' || message.confirm.length === 0) {
        return { ok: false, reason: REASONS.INVALID_CONFIRM };
      }
      return {
        ok: true,
        type,
        text,
        handle,
        confirm: message.confirm,
      };
    }

    if (type === TYPES.POST_NOW_STOP) {
      return { ok: true, type };
    }

    if (type === TYPES.DM_SCAN) {
      // Scan x.com/messages and return the message list for the planner.
      // Read-only: no clicks, no sends. The dashboard decides what to do.
      return { ok: true, type };
    }

    if (type === TYPES.DM_REPLY) {
      // Send a planned reply. Gated: the acting handle and a per-run
      // confirmation string. The content script repeats this check.
      const messageId = message.messageId;
      if (typeof messageId !== 'string' || !/^[0-9]{1,25}$/.test(messageId)) {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      const text = message.text;
      if (typeof text !== 'string' || text.length === 0 || text.length > 10000) {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      const handle = message.handle;
      if (typeof handle !== 'string' || handle.length === 0 || handle.length > 16) {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      if (typeof message.confirm !== 'string' || message.confirm.length === 0) {
        return { ok: false, reason: REASONS.INVALID_CONFIRM };
      }
      return {
        ok: true,
        type,
        messageId,
        text,
        handle,
        confirm: message.confirm,
      };
    }

    if (type === TYPES.DM_STOP) {
      return { ok: true, type };
    }

    if (type === TYPES.READ) {
      const key = message.key;
      if (typeof key !== 'string' || key.length === 0) {
        return { ok: false, reason: REASONS.INVALID_KEY };
      }
      return { ok: true, type, key };
    }

    if (type === TYPES.WRITE) {
      const key = message.key;
      if (typeof key !== 'string' || key.length === 0) {
        return { ok: false, reason: REASONS.INVALID_KEY };
      }
      if (!hasValue(message)) {
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      if (message.value === undefined) {
        // chrome.storage cannot persist undefined; treat it as a missing value.
        return { ok: false, reason: REASONS.INVALID_VALUE };
      }
      const expectedRevision = message.expectedRevision;
      if (
        expectedRevision !== undefined &&
        expectedRevision !== null &&
        !Number.isInteger(expectedRevision)
      ) {
        return { ok: false, reason: REASONS.INVALID_EXPECTED_REVISION };
      }
      return {
        ok: true,
        type,
        key,
        value: message.value,
        expectedRevision,
      };
    }

    return { ok: false, reason: REASONS.UNKNOWN_MESSAGE };
  }

  return { TYPES, REASONS, normalizeRequest, isRecord };
});
