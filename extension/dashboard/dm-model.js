(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('../../core/dm-rules.js'),
      require('../../core/dm-reply.js')
    );
  } else {
    root.QueuebirdDMBotModel = factory(
      root.QueuebirdCore && root.QueuebirdCore['dm-rules'],
      root.QueuebirdCore && root.QueuebirdCore['dm-reply']
    );
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (dmRules, dmReply) {
  'use strict';

  /**
   * DM Bot workspace view model.
   *
   * Pure: no chrome.*, no DOM, no network, no clock. Rule validation and reply
   * decisions live in `core/dm-rules.js` and `core/dm-reply.js`; this layer
   * maps the stored record to what the dashboard renders, parses a pasted scan
   * for dry runs, and turns corrupt stored data into a visible reason instead
   * of repairing it silently.
   */

  const CORRUPT = 'corrupt-dm';
  const NO_CORE = 'no-core';
  const INVALID_JSON = 'invalid-json';
  const EMPTY_SCAN = 'empty-scan';
  const INVALID_SCAN = 'invalid-messages';
  const INVALID_SETTINGS = 'invalid-settings';

  const DEFAULT_SETTINGS = Object.freeze({
    maxPerHour: 20,
    cooldownMin: 30,
    maxAgeHours: 24,
  });
  const LIMITS = Object.freeze({
    maxPerHour: { min: 1, max: 30 },
    cooldownMin: { min: 0, max: 10080 },
    maxAgeHours: { min: 1, max: 720 },
  });

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function handleKey(handle) {
    if (typeof handle !== 'string') return null;
    const name = handle.trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9_]{1,15}$/.test(name)) return null;
    return name;
  }

  /** Key passed to the worker and the router (the worker adds `qb:`). */
  function storeKey(handle) {
    const name = handleKey(handle);
    return name === null ? null : 'dm:' + name;
  }

  function emptyState(handle) {
    return {
      version: 1,
      handle: handleKey(handle),
      rules: [],
      settings: { ...DEFAULT_SETTINGS },
      log: dmReply ? dmReply.emptyLog() : { version: 1, entries: [] },
    };
  }

  function readSettings(value) {
    if (value === undefined || value === null) {
      return { ok: true, settings: { ...DEFAULT_SETTINGS }, reason: 'ok' };
    }
    if (!isRecord(value)) return { ok: false, settings: null, reason: INVALID_SETTINGS };
    const settings = { ...DEFAULT_SETTINGS };
    for (const key of Object.keys(LIMITS)) {
      const raw = value[key];
      if (raw === undefined || raw === null) continue;
      const number = Number(raw);
      const bounds = LIMITS[key];
      if (!Number.isSafeInteger(number) || number < bounds.min || number > bounds.max) {
        return { ok: false, settings: null, reason: INVALID_SETTINGS };
      }
      settings[key] = number;
    }
    return { ok: true, settings, reason: 'ok' };
  }

  /**
   * readState(record, handle) -> { ok, state, reason }
   *
   * A missing record is an empty state. A present but invalid record is
   * refused (`corrupt-dm`) so the dashboard can say so instead of overwriting
   * rules or a reply log it could not read.
   */
  function readState(record, handle) {
    if (!dmRules || !dmReply) return { ok: false, state: null, reason: NO_CORE };
    if (record === undefined || record === null) {
      return { ok: true, state: emptyState(handle), reason: 'empty' };
    }
    if (!isRecord(record)) return { ok: false, state: null, reason: CORRUPT };
    let version;
    let rawRules;
    try {
      version = record.version;
      rawRules = record.rules;
    } catch (_) {
      return { ok: false, state: null, reason: CORRUPT };
    }
    if (version !== undefined && version !== 1) {
      return { ok: false, state: null, reason: CORRUPT };
    }
    const parsedRules = dmRules.parseRules(rawRules === undefined || rawRules === null ? [] : rawRules);
    if (!parsedRules.ok) return { ok: false, state: null, reason: CORRUPT };
    const parsedSettings = readSettings(record.settings);
    if (!parsedSettings.ok) return { ok: false, state: null, reason: CORRUPT };
    let parsedLog;
    try {
      parsedLog = dmReply.parseLog(record.log);
    } catch (_) {
      return { ok: false, state: null, reason: CORRUPT };
    }
    if (!parsedLog.ok) return { ok: false, state: null, reason: CORRUPT };
    return {
      ok: true,
      state: {
        version: 1,
        handle: handleKey(handle),
        rules: parsedRules.rules,
        settings: parsedSettings.settings,
        log: parsedLog.log,
      },
      reason: 'ok',
    };
  }

  /**
   * parseScan(text) -> { ok, messages, reason }
   *
   * A scan is the JSON array the live inbox scanner will produce:
   * `[{ id, threadId, sender, text, at, inbound, followsMe }]`. `followsMe`
   * is optional and defaults to false (fail closed for follows-me rules).
   */
  function parseScan(text) {
    if (!dmReply) return { ok: false, messages: [], reason: NO_CORE };
    if (typeof text !== 'string') return { ok: false, messages: [], reason: INVALID_JSON };
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (_) {
      return { ok: false, messages: [], reason: INVALID_JSON };
    }
    if (isRecord(parsed) && Array.isArray(parsed.messages)) parsed = parsed.messages;
    if (!Array.isArray(parsed)) return { ok: false, messages: [], reason: INVALID_SCAN };
    if (parsed.length === 0) return { ok: false, messages: [], reason: EMPTY_SCAN };
    const messages = parsed.map((entry) => {
      if (!isRecord(entry)) return entry;
      return { followsMe: false, ...entry };
    });
    const checked = dmReply.readMessages(messages);
    if (checked === null) return { ok: false, messages: [], reason: INVALID_SCAN };
    return { ok: true, messages: checked, reason: 'ok' };
  }

  /** dryRun(state, messages, now, timeLabel) -> decideReplies result. */
  function dryRun(state, messages, now, timeLabel) {
    if (!dmReply) {
      return {
        ok: false,
        plan: [],
        counts: null,
        reason: NO_CORE,
      };
    }
    const settings = state && isRecord(state.settings) ? state.settings : DEFAULT_SETTINGS;
    const cooldownMin = Number.isFinite(settings.cooldownMin) ? settings.cooldownMin : DEFAULT_SETTINGS.cooldownMin;
    const maxAgeHours = Number.isFinite(settings.maxAgeHours) ? settings.maxAgeHours : DEFAULT_SETTINGS.maxAgeHours;
    return dmReply.decideReplies({
      messages,
      rules: state ? state.rules : [],
      log: state ? state.log : dmReply.emptyLog(),
      now,
      maxPerHour: settings.maxPerHour,
      cooldownMs: cooldownMin * 60 * 1000,
      maxAgeMs: maxAgeHours * 60 * 60 * 1000,
      timeLabel,
    });
  }

  /** summarize(state) -> counts for the workspace stat list. */
  function summarize(state) {
    if (!isRecord(state)) {
      return { rules: 0, enabled: 0, logged: 0 };
    }
    const rules = Array.isArray(state.rules) ? state.rules : [];
    const enabled = rules.filter((rule) => isRecord(rule) && rule.enabled !== false).length;
    const logged = isRecord(state.log) && Array.isArray(state.log.entries) ? state.log.entries.length : 0;
    return { rules: rules.length, enabled, logged };
  }

  /** keywordText(rule) -> "price, cost" for the rules table. */
  function keywordText(rule) {
    if (!isRecord(rule)) return '';
    if (rule.match === 'any') return 'any message';
    const keywords = Array.isArray(rule.keywords) ? rule.keywords : [];
    return (rule.match === 'equals' ? '= ' : 'has ') + keywords.join(', ');
  }

  /** senderText(rule) -> human label for the rules table. */
  function senderText(rule) {
    if (isRecord(rule) && rule.sender === 'follows-me') return 'people I follow back';
    return 'anyone';
  }

  /** logRows(state) -> newest first, for the replied log table. */
  function logRows(state) {
    if (!isRecord(state) || !isRecord(state.log) || !Array.isArray(state.log.entries)) return [];
    return state.log.entries
      .slice()
      .sort((a, b) => b.at - a.at)
      .map((entry) => ({
        messageId: entry.messageId,
        sender: entry.sender || '-',
        ruleId: entry.ruleId || '-',
        at: entry.at,
      }));
  }

  return {
    storeKey,
    emptyState,
    readState,
    parseScan,
    dryRun,
    summarize,
    keywordText,
    senderText,
    logRows,
    DEFAULT_SETTINGS,
    LIMITS,
    CORRUPT,
    NO_CORE,
    INVALID_JSON,
    EMPTY_SCAN,
    INVALID_SCAN,
    INVALID_SETTINGS,
  };
});
