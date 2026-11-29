(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../../core/composer.js'));
  } else {
    root.QueuebirdPublishModel = factory(root.QueuebirdCore.composer);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (composer) {
  'use strict';

  /**
   * Publish preview view model.
   *
   * Builds the exact payload a live run would submit through
   * `core/composer.js`, from the form fields the Publish workspace owns. The
   * dashboard only previews: `dryRun` is always true here, and nothing in this
   * module touches the network, the clock or storage.
   *
   * `at` is a `datetime-local` string in the browser's wall clock. It is parsed
   * once and passed to the core as epoch milliseconds; the profile timezone is
   * a label for the preview, not a conversion. Live picker timezone handling
   * remains unverified.
   */

  const OK = 'ok';
  const EMPTY = 'empty';
  const INVALID = 'invalid';
  const INVALID_AT = 'invalid-at';

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function readString(value) {
    return typeof value === 'string' ? value : '';
  }

  function zoneParts(ts, timeZone) {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const parts = formatter.formatToParts(new Date(ts));
    const map = {};
    for (const part of parts) {
      if (part.type !== 'literal') map[part.type] = Number(part.value);
    }
    return map;
  }

  function zoneOffset(ts, timeZone) {
    const parts = zoneParts(ts, timeZone);
    const asUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second
    );
    return asUtc - ts;
  }

  /**
   * Parses a `datetime-local` wall time in an IANA timezone.
   *
   * Returns `{ ok, at, reason }`. The wall time is resolved in `timeZone`, not
   * in the browser's zone, so 18:30 means 18:30 for the profile. A time that
   * does not exist in that zone (a DST gap) or a rolled-over date is refused
   * instead of silently shifted.
   */
  function parseWhenInZone(value, timeZone) {
    if (typeof value !== 'string' || value.trim().length === 0) {
      return { ok: false, at: null, reason: INVALID_AT };
    }
    if (typeof timeZone !== 'string' || timeZone.trim().length === 0) {
      return { ok: false, at: null, reason: 'invalid-timezone' };
    }

    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(
      value.trim()
    );
    if (!match) return { ok: false, at: null, reason: INVALID_AT };

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = match[6] === undefined ? 0 : Number(match[6]);
    const guess = Date.UTC(year, month - 1, day, hour, minute, second);
    if (!Number.isFinite(guess)) return { ok: false, at: null, reason: INVALID_AT };

    let offset;
    let at;
    try {
      offset = zoneOffset(guess, timeZone);
      at = guess - offset;
      // Re-check at the resolved instant so a DST transition does not leave a
      // one-hour error.
      const settled = zoneOffset(at, timeZone);
      if (settled !== offset) at = guess - settled;
    } catch (_) {
      return { ok: false, at: null, reason: 'invalid-timezone' };
    }

    let check;
    try {
      check = zoneParts(at, timeZone);
    } catch (_) {
      return { ok: false, at: null, reason: 'invalid-timezone' };
    }

    if (
      check.year !== year ||
      check.month !== month ||
      check.day !== day ||
      check.hour !== hour ||
      check.minute !== minute
    ) {
      return { ok: false, at: null, reason: INVALID_AT };
    }

    return { ok: true, at, reason: OK };
  }

  /** Parses a `datetime-local` value in the browser's zone, or null. */
  function parseWhen(value) {
    if (typeof value !== 'string' || value.trim().length === 0) return null;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  /**
   * Builds a preview state from form input.
   *
   * Returns `{ ok, state, reason, preview, atIso }` where `state` is `empty`
   * before anything is typed, `invalid` when the core rejects the payload, and
   * `ok` with a frozen preview otherwise. The input is never mutated.
   */
  function buildPublishState(input) {
    const source = isRecord(input) ? input : {};
    const text = readString(source.text);
    const link = readString(source.link);

    if (text.trim().length === 0 && link.trim().length === 0) {
      return {
        ok: false,
        state: EMPTY,
        reason: 'empty',
        preview: null,
        atIso: null,
      };
    }

    const when = parseWhenInZone(source.at, source.timezone);
    if (!when.ok) {
      return {
        ok: false,
        state: INVALID,
        reason: when.reason,
        preview: null,
        atIso: null,
      };
    }

    const result = composer.buildPublishPreview({
      text,
      link,
      at: when.at,
      handle: source.handle,
      timezone: source.timezone,
      dryRun: true,
    });

    if (!result.ok) {
      return {
        ok: false,
        state: INVALID,
        reason: result.reason,
        preview: null,
        atIso: null,
      };
    }

    return {
      ok: true,
      state: OK,
      reason: OK,
      preview: result.preview,
      atIso: new Date(result.preview.at).toISOString(),
    };
  }

  /** A readable label for the preview instant in the profile timezone. */
  function formatWhen(preview) {
    if (!isRecord(preview) || !Number.isSafeInteger(preview.at)) return null;
    try {
      return new Intl.DateTimeFormat('en-GB', {
        timeZone: preview.timezone,
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(preview.at));
    } catch (_) {
      return new Date(preview.at).toISOString();
    }
  }

  return {
    buildPublishState,
    formatWhen,
    parseWhen,
    parseWhenInZone,
    OK,
    EMPTY,
    INVALID,
    INVALID_AT,
  };
});
