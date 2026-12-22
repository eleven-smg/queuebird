(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../../core/caption-pool.js'));
  } else {
    root.QueuebirdCaptionModel = factory(
      root.QueuebirdCore && root.QueuebirdCore['caption-pool']
    );
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (captionPool) {
  'use strict';

  /**
   * Dashboard view model for the caption pool (Stage 6).
   *
   * Pure: no chrome.*, no DOM, no network, no clock. Parsing and the drawing
   * arithmetic live in `core/caption-pool.js`; this layer turns the textarea
   * text into a pool, back again for editing, reads and writes the stored
   * record, and maps Library rows to the slot requests the plan is built
   * from.
   *
   * Stored record (`captions::<handle>`, worker key `qb:captions::<handle>`):
   *   `{ version: 1, pool: [{ text, weight, media, mediaKey }],
   *      ownMedia: [{ key, url, used }] }`
   * A record written before own media existed still reads (`ownMedia` is
   * optional); a record that is not a caption pool at all is refused.
   */

  const VERSION = 1;
  const CORRUPT = 'corrupt-captions';
  const NO_CORE = 'no-core';
  const INVALID_INPUT = 'invalid-input';
  const DUPLICATE_TEXT = 'duplicate-text';
  const DUPLICATE_KEY = 'duplicate-key';
  const BAD_WEIGHT = 'bad-weight';
  const BAD_MEDIA = 'bad-media';
  const BAD_URL = 'bad-url';
  const LINE_TOO_LONG = 'line-too-long';

  const MEDIA = ['any', 'photo', 'video', 'text'];

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  /**
   * parsePoolText(text) -> { ok, pool } | { ok: false, line, reason }
   *
   * One caption per line:
   *   `caption text`                  general (media any)
   *   `caption text|7`                general, weight 7
   *   `caption text|photo`            filed under photo (or video / text)
   *   `caption text|7|photo`          filed under photo, weight 7
   *   `caption text||clip-42`         pinned to the clip name clip-42
   *   `caption text|7|clip-42`        pinned to clip-42, weight 7
   * The second field is always the weight (empty means none); the third field
   * is a media group when it is one of any/photo/video/text and a clip name
   * otherwise. Empty lines are skipped.
   */
  function parsePoolText(value) {
    if (!captionPool) return { ok: false, line: 0, reason: NO_CORE };
    const lines = String(value === undefined || value === null ? '' : value).split(/\r?\n/);
    const pool = [];
    const seen = new Set();
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index].trim();
      if (line.length === 0) continue;
      if (line.length > 1200) return { ok: false, line: index + 1, reason: LINE_TOO_LONG };
      const parts = line.split('|');
      const text = parts[0].trim();
      if (text.length === 0) return { ok: false, line: index + 1, reason: INVALID_INPUT };
      let weight = null;
      let media = 'any';
      let mediaKey = null;
      if (parts.length > 1 && parts[1].trim().length > 0) {
        const raw = parts[1].trim();
        if (/^\d+$/.test(raw)) {
          weight = Number(raw);
        } else if (MEDIA.indexOf(raw.toLowerCase()) !== -1) {
          // `text|photo` — a media group with no weight.
          media = raw.toLowerCase();
        } else {
          return { ok: false, line: index + 1, reason: BAD_WEIGHT };
        }
      }
      if (parts.length > 2 && parts[2].trim().length > 0) {
        const token = parts[2].trim();
        if (MEDIA.indexOf(token.toLowerCase()) !== -1) {
          media = token.toLowerCase();
        } else {
          mediaKey = token;
        }
      }
      const entry = captionPool.readCaption({ text, weight, media, mediaKey });
      if (entry === null) {
        return { ok: false, line: index + 1, reason: BAD_MEDIA };
      }
      const signature = entry.text + '\u0000' + entry.media + '\u0000' + (entry.mediaKey || '');
      if (seen.has(signature)) return { ok: false, line: index + 1, reason: DUPLICATE_TEXT };
      seen.add(signature);
      pool.push(entry);
    }
    return { ok: true, pool };
  }

  /** formatPool(pool) -> the textarea text for those captions. */
  function formatPool(pool) {
    if (!Array.isArray(pool)) return '';
    const lines = [];
    for (const entry of pool) {
      if (!isRecord(entry) || typeof entry.text !== 'string') continue;
      let line = entry.text;
      const weight = typeof entry.weight === 'number' && entry.weight > 0 ? String(entry.weight) : '';
      const group =
        typeof entry.mediaKey === 'string' && entry.mediaKey.length > 0
          ? entry.mediaKey
          : typeof entry.media === 'string' && entry.media !== 'any'
            ? entry.media
            : null;
      // A pinned or filed caption always keeps the three-field shape so the
      // empty weight field stays explicit and the line reads back the same.
      lines.push(group === null ? (weight ? line + '|' + weight : line) : line + '|' + weight + '|' + group);
    }
    return lines.join('\n');
  }

  /**
   * parseOwnMediaText(text) -> { ok, entries } | { ok: false, line, reason }
   *
   * One own-media entry per line: `clip name` or `clip name|https://x.com/...`
   * (the link is optional; a bare name still rotates and gets a caption).
   */
  function parseOwnMediaText(value) {
    if (!captionPool) return { ok: false, line: 0, reason: NO_CORE };
    const lines = String(value === undefined || value === null ? '' : value).split(/\r?\n/);
    const entries = [];
    const seen = new Set();
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index].trim();
      if (line.length === 0) continue;
      const parts = line.split('|');
      const key = parts[0].trim();
      if (key.length === 0) return { ok: false, line: index + 1, reason: INVALID_INPUT };
      let url = null;
      if (parts.length > 1 && parts[1].trim().length > 0) {
        url = parts[1].trim();
        if (!/^https?:\/\//i.test(url) && url.charAt(0) !== '/') {
          return { ok: false, line: index + 1, reason: BAD_URL };
        }
      }
      const clean = normaliseOwnEntry({ key, url, used: false });
      if (clean === null) return { ok: false, line: index + 1, reason: BAD_URL };
      if (seen.has(clean.key)) return { ok: false, line: index + 1, reason: DUPLICATE_KEY };
      seen.add(clean.key);
      entries.push(clean);
    }
    return { ok: true, entries };
  }

  /** One stored own-media entry, or null when it is not one. */
  function normaliseOwnEntry(value) {
    if (!isRecord(value)) return null;
    if (typeof value.key !== 'string') return null;
    const key = value.key.trim();
    if (key.length === 0 || key.length > 100) return null;
    if (key.indexOf('|') !== -1 || key.indexOf('\u0000') !== -1) return null;
    let url = null;
    if (value.url !== undefined && value.url !== null) {
      if (typeof value.url !== 'string') return null;
      url = value.url.trim();
      if (url.length === 0 || url.length > 300) return null;
      if (!/^https?:\/\//i.test(url) && url.charAt(0) !== '/') return null;
    }
    let used = false;
    if (value.used !== undefined && value.used !== null) {
      if (typeof value.used !== 'boolean') return null;
      used = value.used;
    }
    return { key, url, used };
  }

  /** formatOwnMedia(entries) -> the textarea text for those entries. */
  function formatOwnMedia(entries) {
    if (!Array.isArray(entries)) return '';
    const lines = [];
    for (const entry of entries) {
      if (!isRecord(entry) || typeof entry.key !== 'string') continue;
      lines.push(
        typeof entry.url === 'string' && entry.url.length > 0
          ? entry.key + '|' + entry.url
          : entry.key
      );
    }
    return lines.join('\n');
  }

  /**
   * readRecord(value) -> { ok, record, reason }
   *
   * A missing record is an empty pool. A record that is not a caption pool is
   * refused so the dashboard says so instead of overwriting it. Own media is
   * optional: records written before it existed still read.
   */
  function readRecord(value) {
    if (!captionPool) return { ok: false, record: null, reason: NO_CORE };
    if (value === undefined || value === null) {
      return { ok: true, record: emptyRecord(), reason: 'empty' };
    }
    if (!isRecord(value)) return { ok: false, record: null, reason: CORRUPT };
    if (value.version !== VERSION) return { ok: false, record: null, reason: CORRUPT };
    if (!Array.isArray(value.pool)) return { ok: false, record: null, reason: CORRUPT };

    const pool = [];
    const seen = new Set();
    for (const entry of value.pool) {
      const clean = captionPool.readCaption(entry);
      if (clean === null) return { ok: false, record: null, reason: CORRUPT };
      const signature = clean.text + '\u0000' + clean.media + '\u0000' + (clean.mediaKey || '');
      if (seen.has(signature)) return { ok: false, record: null, reason: CORRUPT };
      seen.add(signature);
      pool.push(clean);
    }

    let ownMedia = [];
    if (value.ownMedia !== undefined && value.ownMedia !== null) {
      if (!Array.isArray(value.ownMedia)) {
        return { ok: false, record: null, reason: CORRUPT };
      }
      const keys = new Set();
      for (const entry of value.ownMedia) {
        const clean = normaliseOwnEntry(entry);
        if (clean === null) return { ok: false, record: null, reason: CORRUPT };
        if (keys.has(clean.key)) return { ok: false, record: null, reason: CORRUPT };
        keys.add(clean.key);
        ownMedia.push(clean);
      }
    }

    return { ok: true, record: { version: VERSION, pool, ownMedia }, reason: 'ok' };
  }

  function emptyRecord() {
    return { version: VERSION, pool: [], ownMedia: [] };
  }

  /** The record to store for a pool and an own-media list. */
  function writeRecord(pool, ownMedia) {
    const read = readRecord({ version: VERSION, pool: pool || [], ownMedia: ownMedia || [] });
    return read.ok ? read.record : null;
  }

  /**
   * slotForItem(item) -> { media } the plan asks for on one Library row.
   * Photos and videos ask for their own group; anything else is general.
   */
  function slotForItem(item) {
    if (!isRecord(item)) return { media: 'any' };
    if (item.media === 'photo') return { media: 'photo' };
    if (item.media === 'video') return { media: 'video' };
    return { media: 'any' };
  }

  /** captionOnlySlots(count) -> `count` text-only slot requests. */
  function captionOnlySlots(count) {
    const slots = [];
    const total = Number.isSafeInteger(count) && count > 0 ? count : 0;
    for (let index = 0; index < total; index += 1) {
      slots.push({ captionOnly: true });
    }
    return slots;
  }

  /**
   * ownMediaSlots(picks) -> slot requests for rotated own-media entries.
   * An entry with a link names its clip so a pinned caption can win; one
   * without a link is a plain general slot.
   */
  function ownMediaSlots(picks) {
    if (!Array.isArray(picks)) return [];
    const slots = [];
    for (const pick of picks) {
      if (!isRecord(pick)) continue;
      slots.push(
        typeof pick.url === 'string' && pick.url.length > 0
          ? { mediaKey: pick.key }
          : { media: 'any' }
      );
    }
    return slots;
  }

  return {
    VERSION,
    CORRUPT,
    NO_CORE,
    INVALID_INPUT,
    DUPLICATE_TEXT,
    DUPLICATE_KEY,
    BAD_WEIGHT,
    BAD_MEDIA,
    BAD_URL,
    LINE_TOO_LONG,
    MEDIA,
    parsePoolText,
    formatPool,
    parseOwnMediaText,
    formatOwnMedia,
    readRecord,
    writeRecord,
    emptyRecord,
    slotForItem,
    captionOnlySlots,
    ownMediaSlots,
  };
});
