(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('../../core/plan.js'),
      require('../../core/spread.js'),
      require('../../core/shuffle.js')
    );
  } else {
    root.QueuebirdPlanModel = factory(root.QueuebirdCore.plan, root.QueuebirdCore.spread, root.QueuebirdCore.shuffle);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (plan, spread, shuffle) {
  'use strict';

  /**
   * Plan preview view model.
   *
   * Takes the status ids the user pasted, one per line, plus the timing
   * settings from the Plan workspace, and asks `core/plan.js` for the exact
   * slots a run would schedule. The plan is always a preview: nothing is
   * scheduled, posted or written to storage.
   *
   * A line is `statusId` or `statusId,availability`. `unavailable` marks a
   * known-dead post, which `core/plan.js` skips. A malformed line fails the
   * whole parse with its line number rather than previewing a partial plan.
   *
   * No clock, network or randomness: `now` is passed in as epoch milliseconds
   * and the profile timezone is used only to label the slots.
   */

  const OK = 'ok';
  const EMPTY = 'empty';
  const INVALID = 'invalid';
  const INVALID_LINE = 'invalid-line';
  const INVALID_ID = 'invalid-id';
  const INVALID_AVAILABILITY = 'invalid-availability';
  const INVALID_SPREAD = 'invalid-spread';
  const INVALID_SEED = 'invalid-seed';
  const TOO_FEW = 'too-few';

  const STATUS_ID = /^\d{1,25}$/;
  const AVAILABILITY = new Set(['available', 'unavailable']);

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  /**
   * Parses pasted status ids into plan items.
   *
   * Returns `{ ok, items, reason, line }`. On a malformed line `line` is the
   * 1-based line number. Blank lines are ignored.
   */
  function parseItemText(text) {
    if (typeof text !== 'string') {
      return { ok: false, items: [], reason: INVALID, line: null };
    }

    const lines = text
      .split(/\r?\n/)
      .map((line, index) => ({ line: line.trim(), number: index + 1 }))
      .filter((entry) => entry.line.length > 0);

    if (lines.length === 0) {
      return { ok: false, items: [], reason: EMPTY, line: null };
    }

    const items = [];
    for (const entry of lines) {
      const parts = entry.line.split(',').map((part) => part.trim());
      if (parts.length < 1 || parts.length > 2) {
        return { ok: false, items: [], reason: INVALID_LINE, line: entry.number };
      }
      const statusId = parts[0];
      if (!STATUS_ID.test(statusId)) {
        return { ok: false, items: [], reason: INVALID_ID, line: entry.number };
      }
      let availability;
      if (parts.length === 2) {
        if (!AVAILABILITY.has(parts[1])) {
          return {
            ok: false,
            items: [],
            reason: INVALID_AVAILABILITY,
            line: entry.number,
          };
        }
        availability = parts[1];
      }
      items.push({ statusId, availability });
    }

    return { ok: true, items, reason: OK, line: null };
  }

  /**
   * shuffleLines({ text, seed, authors }) -> {
   *   ok, lines, text, seed, adjacentSame, reason, line
   * }
   *
   * Reorders a valid status-id list with the seeded free shuffle in
   * `core/shuffle.js`. `authors` is an optional `{ statusId: author }` map (the
   * Library's own records) so neighbours from the same creator are pulled apart.
   *
   * An invalid list is refused with the same reason and line number as
   * `parseItemText`, so a shuffle can never hide a bad entry. Nothing is
   * scheduled, saved or sent; only the text box changes.
   */
  function shuffleLines(source) {
    const input = isRecord(source) ? source : {};
    const parsed = parseItemText(input.text);
    if (!parsed.ok) {
      return {
        ok: false,
        lines: [],
        text: typeof input.text === 'string' ? input.text : '',
        seed: null,
        adjacentSame: null,
        reason: parsed.reason,
        line: parsed.line,
      };
    }
    if (parsed.items.length < 2) {
      return {
        ok: false,
        lines: [],
        text: input.text,
        seed: null,
        adjacentSame: null,
        reason: TOO_FEW,
        line: null,
      };
    }
    if (!Number.isInteger(input.seed) || input.seed < 0 || input.seed > 0xffffffff) {
      return {
        ok: false,
        lines: [],
        text: input.text,
        seed: null,
        adjacentSame: null,
        reason: INVALID_SEED,
        line: null,
      };
    }

    const authors = isRecord(input.authors) ? input.authors : {};
    const result = shuffle.shuffle(parsed.items, {
      seed: input.seed,
      authorOf: function (item) {
        const author = authors[item.statusId];
        return typeof author === 'string' && author.length > 0
          ? author.toLowerCase()
          : null;
      },
    });
    if (!result.ok) {
      return {
        ok: false,
        lines: [],
        text: input.text,
        seed: input.seed,
        adjacentSame: null,
        reason: result.reason,
        line: null,
      };
    }

    const lines = result.items.map(function (item) {
      return item.availability ? item.statusId + ',' + item.availability : item.statusId;
    });
    return {
      ok: true,
      lines,
      text: lines.join('\n'),
      seed: input.seed,
      adjacentSame: result.adjacentSame,
      reason: OK,
      line: null,
    };
  }

  /** Formats one instant as `{ day, time }` in the given IANA zone. */
  function formatSlot(at, timeZone) {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    const parts = {};
    for (const part of formatter.formatToParts(new Date(at))) {
      parts[part.type] = part.value;
    }
    return {
      day: `${parts.weekday} ${parts.day} ${parts.month}`,
      time: `${parts.hour}:${parts.minute}`,
    };
  }

  function statusIdOf(value) {
    if (!isRecord(value)) return null;
    try {
      return typeof value.statusId === 'string' ? value.statusId : null;
    } catch (_) {
      return null;
    }
  }

  function invalidState(reason, extra) {
    return {
      ok: false,
      state: INVALID,
      reason,
      field: extra && extra.field ? extra.field : null,
      line: extra && extra.line ? extra.line : null,
      slots: [],
      skipped: [],
      conflicts: [],
      summary: { slots: 0, skipped: 0, conflicts: 0, days: 0 },
      first: null,
      last: null,
      spread: null,
      timezone: extra && extra.timezone ? extra.timezone : null,
    };
  }

  /**
   * Builds the preview from pasted items and timing settings.
   *
   * `settings` is `{ timezone, dailyCap, spacingMinutes, windowStart,
   * windowEnd }`, `now` is epoch milliseconds and `reservations` is an optional
   * array of already-reserved epoch milliseconds. Every field is validated by
   * `core/plan.js`; this module only labels and counts the result.
   */
  function buildPlanState(source) {
    if (!isRecord(source)) return invalidState(INVALID);

    const parsed = parseItemText(source.text);
    if (!parsed.ok) {
      return invalidState(parsed.reason, { line: parsed.line });
    }

    const settings = isRecord(source.settings) ? source.settings : {};
    const timezone =
      typeof settings.timezone === 'string' ? settings.timezone.trim() : '';

    let items = parsed.items;
    let spreadInfo = null;
    if (source.spread !== undefined && source.spread !== null) {
      const request = isRecord(source.spread) ? source.spread : {};
      const groupSize = request.groupSize;
      const seed = request.seed;
      if (!Number.isSafeInteger(groupSize) || groupSize < 2) {
        return invalidState(INVALID_SPREAD, { field: 'groupSize', timezone });
      }
      if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
        return invalidState(INVALID_SPREAD, { field: 'seed', timezone });
      }
      const shuffled = spread.spread(items, { groupSize, seed });
      if (!shuffled.ok) {
        return invalidState(INVALID_SPREAD, { field: 'groupSize', timezone });
      }
      items = shuffled.items;
      spreadInfo = {
        applied: true,
        groupSize,
        seed,
        adjacentSameGroup: shuffled.adjacentSameGroup,
      };
    }

    const result = plan.buildPlan({
      settings,
      now: source.now,
      items,
      reservations: Array.isArray(source.reservations)
        ? source.reservations
        : [],
    });

    if (result.reason === 'invalid-settings') {
      const conflict = Array.isArray(result.conflicts) ? result.conflicts[0] : null;
      return invalidState(result.reason, {
        field: conflict && typeof conflict.field === 'string' ? conflict.field : null,
        timezone,
      });
    }
    if (result.reason === 'invalid-now') {
      return invalidState(result.reason, { field: 'now', timezone });
    }

    const slots = [];
    for (const slot of result.slots) {
      if (!isRecord(slot) || typeof slot.statusId !== 'string') continue;
      const label = formatSlot(slot.at, timezone);
      slots.push({
        statusId: slot.statusId,
        at: slot.at,
        day: label.day,
        time: label.time,
      });
    }

    const skipped = result.skipped.map((entry) => ({
      statusId: statusIdOf(entry),
      reason: entry && typeof entry.reason === 'string' ? entry.reason : null,
    }));

    const conflicts = result.conflicts.map((entry) => ({
      statusId: statusIdOf(entry),
      reason: entry && typeof entry.reason === 'string' ? entry.reason : null,
    }));

    const days = new Set(slots.map((slot) => slot.day));

    return {
      ok: true,
      state: OK,
      reason: OK,
      field: null,
      line: null,
      slots,
      skipped,
      conflicts,
      summary: {
        slots: slots.length,
        skipped: skipped.length,
        conflicts: conflicts.length,
        days: days.size,
      },
      first: slots.length > 0 ? slots[0] : null,
      last: slots.length > 0 ? slots[slots.length - 1] : null,
      spread: spreadInfo,
      timezone,
    };
  }

  return {
    parseItemText,
    shuffleLines,
    buildPlanState,
    formatSlot,
    OK,
    EMPTY,
    INVALID,
    INVALID_LINE,
    INVALID_ID,
    INVALID_AVAILABILITY,
    INVALID_SPREAD,
    INVALID_SEED,
    TOO_FEW,
  };
});
