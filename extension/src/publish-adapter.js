(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.QueuebirdPublishAdapter = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Pure helpers for the guarded publish adapter.
   *
   * The DOM orchestration lives in content.js. Everything here is a decision or
   * a formatting rule, so it can run under Node without a document: handle
   * detection from a profile href, wall-clock parts for the picker, and the
   * chip-label parser used to verify the selected instant.
   *
   * No clock, no network, no storage. `Intl` is deterministic for a fixed
   * instant and timezone.
   */

  const RESERVED = Object.freeze([
    'home',
    'explore',
    'notifications',
    'messages',
    'i',
    'settings',
    'compose',
    'search',
    'bookmarks',
    'jobs',
    'communities',
    'premium',
    'tos',
    'privacy',
  ]);

  const MONTHS = Object.freeze([
    'january',
    'february',
    'march',
    'april',
    'may',
    'june',
    'july',
    'august',
    'september',
    'october',
    'november',
    'december',
  ]);

  const WEEKDAYS = Object.freeze([
    'Sunday',
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
  ]);

  function normalizeHandle(value) {
    if (typeof value !== 'string') return null;
    let trimmed = value.trim();
    if (trimmed.charAt(0) === '@') trimmed = trimmed.slice(1);
    const lower = trimmed.toLowerCase();
    if (!/^[a-z0-9_]{1,15}$/.test(lower)) return null;
    if (RESERVED.includes(lower)) return null;
    return lower;
  }

  function handleFromHref(href) {
    if (typeof href !== 'string') return null;
    const match = /^\/([A-Za-z0-9_]{1,15})(?:[/?#]|$)/.exec(href.trim());
    if (!match) return null;
    return normalizeHandle(match[1]);
  }

  /**
   * Reads the signed-in handle from the page's own account controls.
   *
   * The profile link is authoritative. The account switcher's text is a
   * fallback, because it carries the handle in a child node. An unknown page
   * returns an empty string; the caller blocks on that rather than guessing.
   */
  function detectedHandleFromDom(root, accountSelectors) {
    if (!root || !accountSelectors) return '';

    let link = null;
    try {
      link = root.querySelector(accountSelectors.profileLink);
    } catch (_) {
      link = null;
    }
    if (link && typeof link.getAttribute === 'function') {
      const handle = handleFromHref(link.getAttribute('href'));
      if (handle) return handle;
    }

    let switcher = null;
    try {
      switcher = root.querySelector(accountSelectors.accountSwitcher);
    } catch (_) {
      switcher = null;
    }
    if (switcher && typeof switcher.textContent === 'string') {
      const match = /@([A-Za-z0-9_]{1,15})/.exec(switcher.textContent);
      if (match) return normalizeHandle(match[1]) || '';
    }

    return '';
  }

  /** Wall-clock parts for an instant in an IANA zone, or null. */
  function partsInZone(ts, timeZone) {
    if (!Number.isSafeInteger(ts) || ts < 0) return null;
    if (typeof timeZone !== 'string' || timeZone.trim().length === 0) return null;

    let parts;
    try {
      parts = new Intl.DateTimeFormat('en-US', {
        timeZone,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).formatToParts(new Date(ts));
    } catch (_) {
      return null;
    }

    const map = {};
    for (const part of parts) {
      if (part.type !== 'literal') map[part.type] = part.value;
    }

    const year = Number(map.year);
    const month = Number(map.month);
    const day = Number(map.day);
    const hour = Number(map.hour);
    const minute = Number(map.minute);
    const second = Number(map.second);
    if (![year, month, day, hour, minute, second].every(Number.isFinite)) {
      return null;
    }
    return { year, month, day, hour, minute, second };
  }

  function pad2(value) {
    return (value < 10 ? '0' : '') + value;
  }

  /** "Wednesday, December 2, 2026" — the day button's aria-label. */
  function dayLabel(parts) {
    if (!parts) return '';
    const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
    return (
      WEEKDAYS[date.getUTCDay()] +
      ', ' +
      MONTHS[parts.month - 1].charAt(0).toUpperCase() +
      MONTHS[parts.month - 1].slice(1) +
      ' ' +
      parts.day +
      ', ' +
      parts.year
    );
  }

  /** "09:18" — the picker time input's value. */
  function timeValue(parts) {
    if (!parts) return '';
    return pad2(parts.hour) + ':' + pad2(parts.minute);
  }

  /** "9:18 AM" — a time listbox option's label. */
  function clockLabel(parts) {
    if (!parts) return '';
    const hour = parts.hour % 12 === 0 ? 12 : parts.hour % 12;
    return hour + ':' + pad2(parts.minute) + ' ' + (parts.hour < 12 ? 'AM' : 'PM');
  }

  /**
   * Rounds wall-clock parts to the nearest quarter hour.
   *
   * X's native picker lists times in 15-minute steps, so a requested 09:18
   * cannot be chosen: the live adapter schedules 09:15 and reports the shift
   * instead of claiming the exact minute was accepted.
   */
  function nearestQuarter(parts) {
    if (!parts) return null;
    if (
      !Number.isSafeInteger(parts.year) ||
      !Number.isSafeInteger(parts.month) ||
      !Number.isSafeInteger(parts.day) ||
      !Number.isSafeInteger(parts.hour) ||
      !Number.isSafeInteger(parts.minute)
    ) {
      return null;
    }

    const at = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second || 0
    );
    const step = 15 * 60 * 1000;
    const rounded = new Date(Math.round(at / step) * step);
    return {
      year: rounded.getUTCFullYear(),
      month: rounded.getUTCMonth() + 1,
      day: rounded.getUTCDate(),
      hour: rounded.getUTCHours(),
      minute: rounded.getUTCMinutes(),
      second: 0,
    };
  }

  /** Signed wall-clock difference in ms (`to - from`), ignoring time zones. */
  function wallClockDeltaMs(fromParts, toParts) {
    if (!fromParts || !toParts) return null;
    return (
      Date.UTC(
        toParts.year,
        toParts.month - 1,
        toParts.day,
        toParts.hour,
        toParts.minute,
        toParts.second || 0
      ) -
      Date.UTC(
        fromParts.year,
        fromParts.month - 1,
        fromParts.day,
        fromParts.hour,
        fromParts.minute,
        fromParts.second || 0
      )
    );
  }

  function normalizeLabel(value) {
    return String(value || '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function dayLabelMatches(label, parts) {
    return normalizeLabel(label) === normalizeLabel(dayLabel(parts));
  }

  function monthIndex(name) {
    if (typeof name !== 'string') return -1;
    const lower = name.trim().toLowerCase();
    if (lower.length < 3) return -1;
    for (let i = 0; i < MONTHS.length; i += 1) {
      if (MONTHS[i].slice(0, 3) === lower.slice(0, 3)) return i + 1;
    }
    return -1;
  }

  /** Parses "December 2026" from the picker's month trigger. */
  function parseMonthLabel(label) {
    if (typeof label !== 'string') return null;
    const match = /([A-Za-z]+)\s+(\d{4})/.exec(label);
    if (!match) return null;
    const month = monthIndex(match[1]);
    const year = Number(match[2]);
    if (month < 1 || !Number.isSafeInteger(year)) return null;
    return { year, month };
  }

  /**
   * Parses the composer chip: "Will send on Wed, Dec 2, 2026 at 9:18 AM".
   *
   * Returns wall-clock parts only. The chip is rendered in the account's
   * timezone, so the caller compares these parts with the intended parts in the
   * profile timezone instead of treating the label as a browser-local instant.
   */
  function parseChipLabel(label) {
    if (typeof label !== 'string') return null;
    const text = label.trim().replace(/^Will send on\s+/i, '');
    const match =
      /^[A-Za-z]{3},\s+([A-Za-z]{3,9})\s+(\d{1,2}),\s+(\d{4})\s+at\s+(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(
        text
      );
    if (!match) return null;

    const month = monthIndex(match[1]);
    const day = Number(match[2]);
    const year = Number(match[3]);
    const minute = Number(match[5]);
    if (month < 1 || !Number.isSafeInteger(year) || !Number.isSafeInteger(day)) {
      return null;
    }
    if (!Number.isSafeInteger(minute) || minute < 0 || minute > 59) return null;

    let hour = Number(match[4]);
    if (!Number.isSafeInteger(hour) || hour < 1 || hour > 12) return null;
    hour = hour % 12;
    if (/pm/i.test(match[6])) hour += 12;

    return { year, month, day, hour, minute, second: 0 };
  }

  /**
   * Encodes two wall-clock readings as UTC so `core/composer.js`
   * `verifyScheduledInstant` can compare them without a timezone database.
   * Equal values mean the picker and the request name the same local time.
   */
  function instantPair(selectedParts, intendedParts) {
    if (!selectedParts || !intendedParts) return null;
    return {
      selected: Date.UTC(
        selectedParts.year,
        selectedParts.month - 1,
        selectedParts.day,
        selectedParts.hour,
        selectedParts.minute,
        selectedParts.second || 0
      ),
      intended: Date.UTC(
        intendedParts.year,
        intendedParts.month - 1,
        intendedParts.day,
        intendedParts.hour,
        intendedParts.minute,
        intendedParts.second || 0
      ),
    };
  }

  return {
    RESERVED,
    normalizeHandle,
    handleFromHref,
    detectedHandleFromDom,
    partsInZone,
    dayLabel,
    timeValue,
    clockLabel,
    nearestQuarter,
    wallClockDeltaMs,
    normalizeLabel,
    dayLabelMatches,
    parseMonthLabel,
    parseChipLabel,
    instantPair,
  };
});
