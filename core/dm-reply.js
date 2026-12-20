'use strict';

/**
 * DM reply decisions.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 *
 * Input is what a scan of `x.com/messages` found; output is the list of replies
 * that are safe to send right now. Nothing here sends anything.
 *
 * Hard rules, from the owner:
 *   - reply to **incoming** messages only (`inbound === true`);
 *   - never reply twice to the same message;
 *   - only the newest unanswered inbound message in a thread is eligible, so a
 *     backlog is never answered in one burst;
 *   - old messages are left alone (`maxAgeMs`);
 *   - a per-thread cooldown, so one person cannot be answered repeatedly;
 *   - a per-hour cap, counted from the reply log;
 *   - every reply text carries the automated label (added by
 *     `core/dm-rules.js`).
 */

const dmRules = require('./dm-rules.js');

const INVALID_INPUT = 'invalid-input';
const INVALID_MESSAGES = 'invalid-messages';
const INVALID_LOG = 'invalid-log';
const INVALID_NOW = 'invalid-now';
const INVALID_CAP = 'invalid-cap';
const INVALID_COOLDOWN = 'invalid-cooldown';
const INVALID_AGE = 'invalid-age';

const MAX_MESSAGES = 500;
const MAX_LOG = 500;
const HOUR = 60 * 60 * 1000;
const DEFAULT_MAX_PER_HOUR = 20;
const MIN_MAX_PER_HOUR = 1;
const MAX_MAX_PER_HOUR = 30;
const DEFAULT_COOLDOWN_MS = 30 * 60 * 1000;
const DEFAULT_MAX_AGE_MS = 24 * HOUR;
const MAX_MAX_AGE_MS = 30 * 24 * HOUR;

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isHandle(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_]{1,15}$/.test(value);
}

function emptyLog() {
  return { version: 1, entries: [] };
}

/**
 * parseLog(value) -> { ok, log, reason }
 *
 * Entries are `{ messageId, threadId, sender, ruleId, at }`. A corrupt log is
 * refused rather than treated as empty: an empty log would let the bot answer
 * people it has already answered.
 */
function parseLog(value) {
  if (value === undefined || value === null) {
    return { ok: true, log: emptyLog(), reason: 'ok' };
  }
  if (!isRecord(value)) return { ok: false, log: emptyLog(), reason: INVALID_LOG };
  let entries;
  try {
    entries = value.entries === undefined || value.entries === null ? [] : value.entries;
  } catch (_) {
    return { ok: false, log: emptyLog(), reason: INVALID_LOG };
  }
  if (!Array.isArray(entries) || entries.length > MAX_LOG) {
    return { ok: false, log: emptyLog(), reason: INVALID_LOG };
  }
  const clean = [];
  const seen = new Set();
  for (const entry of entries) {
    if (!isRecord(entry)) return { ok: false, log: emptyLog(), reason: INVALID_LOG };
    let messageId;
    let threadId;
    let sender;
    let ruleId;
    let at;
    try {
      messageId = entry.messageId;
      threadId = entry.threadId;
      sender = entry.sender;
      ruleId = entry.ruleId;
      at = entry.at;
    } catch (_) {
      return { ok: false, log: emptyLog(), reason: INVALID_LOG };
    }
    if (typeof messageId !== 'string' || !/^[0-9]{1,25}$/.test(messageId)) {
      return { ok: false, log: emptyLog(), reason: INVALID_LOG };
    }
    if (typeof threadId !== 'string' || !/^[0-9]{1,25}$/.test(threadId)) {
      return { ok: false, log: emptyLog(), reason: INVALID_LOG };
    }
    if (!Number.isFinite(at) || at <= 0) {
      return { ok: false, log: emptyLog(), reason: INVALID_LOG };
    }
    if (seen.has(messageId)) continue;
    seen.add(messageId);
    clean.push({
      messageId,
      threadId,
      sender: isHandle(sender) ? sender.toLowerCase() : null,
      ruleId: typeof ruleId === 'string' && ruleId.length <= 40 ? ruleId : null,
      at,
    });
  }
  return { ok: true, log: { version: 1, entries: clean }, reason: 'ok' };
}

/** readMessages(value) -> array | null. Strict; one bad message refuses the scan. */
function readMessages(value) {
  if (!Array.isArray(value) || value.length > MAX_MESSAGES) return null;
  const messages = [];
  for (const entry of value) {
    if (!isRecord(entry)) return null;
    let id;
    let threadId;
    let sender;
    let text;
    let at;
    let inbound;
    let followsMe;
    try {
      id = entry.id;
      threadId = entry.threadId;
      sender = entry.sender;
      text = entry.text;
      at = entry.at;
      inbound = entry.inbound;
      followsMe = entry.followsMe;
    } catch (_) {
      return null;
    }
    if (typeof id !== 'string' || !/^[0-9]{1,25}$/.test(id)) return null;
    if (typeof threadId !== 'string' || !/^[0-9]{1,25}$/.test(threadId)) return null;
    if (!isHandle(sender)) return null;
    if (typeof text !== 'string' || text.length > 5000) return null;
    if (!Number.isFinite(at) || at <= 0) return null;
    if (typeof inbound !== 'boolean') return null;
    messages.push({
      id,
      threadId,
      sender: sender.toLowerCase(),
      text,
      at,
      inbound,
      followsMe: followsMe === true,
    });
  }
  return messages;
}

function readIntOption(value, fallback, min, max, reason) {
  if (value === undefined || value === null) return { ok: true, value: fallback };
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max) {
    return { ok: false, value: fallback, reason };
  }
  return { ok: true, value: number };
}

/**
 * decideReplies({ messages, rules, log, now, maxPerHour, cooldownMs, maxAgeMs,
 *                 timeLabel }) -> { ok, plan, reason, counts }
 *
 * `plan` entries: `{ messageId, threadId, sender, ruleId, ruleName, text, at }`.
 * `counts` explains every message that was not planned, so the dashboard can
 * show why nothing happened.
 */
function decideReplies(input) {
  if (!isRecord(input)) return failure(INVALID_INPUT);

  const messages = readMessages(input.messages);
  if (messages === null) return failure(INVALID_MESSAGES);

  const parsedRules = dmRules.parseRules(input.rules);
  if (!parsedRules.ok) return failure(parsedRules.reason);
  const rules = parsedRules.rules;

  const parsedLog = parseLog(input.log);
  if (!parsedLog.ok) return failure(parsedLog.reason);
  const log = parsedLog.log;

  const now = Number(input.now);
  if (!Number.isFinite(now) || now <= 0) return failure(INVALID_NOW);

  const cap = readIntOption(
    input.maxPerHour,
    DEFAULT_MAX_PER_HOUR,
    MIN_MAX_PER_HOUR,
    MAX_MAX_PER_HOUR,
    INVALID_CAP
  );
  if (!cap.ok) return failure(cap.reason);

  const cooldown = readIntOption(
    input.cooldownMs,
    DEFAULT_COOLDOWN_MS,
    0,
    7 * 24 * HOUR,
    INVALID_COOLDOWN
  );
  if (!cooldown.ok) return failure(cooldown.reason);

  const maxAge = readIntOption(
    input.maxAgeMs,
    DEFAULT_MAX_AGE_MS,
    60 * 1000,
    MAX_MAX_AGE_MS,
    INVALID_AGE
  );
  if (!maxAge.ok) return failure(maxAge.reason);

  const counts = {
    scanned: messages.length,
    inbound: 0,
    outbound: 0,
    stale: 0,
    superseded: 0,
    alreadyReplied: 0,
    cooldown: 0,
    noRule: 0,
    overCap: 0,
    planned: 0,
  };

  const repliedIds = new Set(log.entries.map((entry) => entry.messageId));
  const lastByThread = new Map();
  for (const entry of log.entries) {
    const current = lastByThread.get(entry.threadId);
    if (current === undefined || entry.at > current) {
      lastByThread.set(entry.threadId, entry.at);
    }
  }

  const sentThisHour = log.entries.filter((entry) => entry.at > now - HOUR).length;
  let remaining = Math.max(0, cap.value - sentThisHour);

  // Newest first, so the cap is spent on the most recent conversations.
  const ordered = messages.slice().sort((a, b) => {
    if (a.at !== b.at) return b.at - a.at;
    return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
  });

  const newestInboundByThread = new Map();
  for (const message of ordered) {
    if (!message.inbound) continue;
    const current = newestInboundByThread.get(message.threadId);
    if (current === undefined || message.at > current.at) {
      newestInboundByThread.set(message.threadId, message);
    }
  }

  const plan = [];
  for (const message of ordered) {
    if (!message.inbound) {
      counts.outbound += 1;
      continue;
    }
    counts.inbound += 1;

    if (message.at < now - maxAge.value) {
      counts.stale += 1;
      continue;
    }
    const newest = newestInboundByThread.get(message.threadId);
    if (newest !== undefined && newest.id !== message.id) {
      counts.superseded += 1;
      continue;
    }
    if (repliedIds.has(message.id)) {
      counts.alreadyReplied += 1;
      continue;
    }
    const last = lastByThread.get(message.threadId);
    if (last !== undefined && cooldown.value > 0 && message.at < last + cooldown.value) {
      counts.cooldown += 1;
      continue;
    }

    const rule = dmRules.findRule(rules, message);
    if (rule === null) {
      counts.noRule += 1;
      continue;
    }
    if (remaining <= 0) {
      counts.overCap += 1;
      continue;
    }

    let timeLabel = '';
    try {
      timeLabel = typeof input.timeLabel === 'string' ? input.timeLabel : '';
    } catch (_) {
      timeLabel = '';
    }
    const text = dmRules.renderTemplate(rule.template, {
      sender: message.sender,
      time: timeLabel,
    });
    if (text === null) {
      counts.noRule += 1;
      continue;
    }

    plan.push({
      messageId: message.id,
      threadId: message.threadId,
      sender: message.sender,
      ruleId: rule.id,
      ruleName: rule.name,
      text,
      at: message.at,
    });
    repliedIds.add(message.id);
    remaining -= 1;
  }

  counts.planned = plan.length;
  return {
    ok: true,
    plan,
    counts,
    reason: plan.length === 0 ? emptyReason(counts) : 'ok',
  };
}

function emptyReason(counts) {
  if (counts.inbound === 0) return 'no-inbound';
  if (counts.overCap > 0) return 'cap-reached';
  if (counts.noRule > 0 && counts.planned === 0) return 'no-rule';
  if (counts.cooldown > 0 && counts.planned === 0) return 'cooldown';
  if (counts.alreadyReplied > 0 && counts.planned === 0) return 'already-replied';
  if (counts.stale > 0 && counts.planned === 0) return 'stale';
  return 'nothing-to-do';
}

/** appendReplies(log, plan, now) -> new log. Never mutates the input. */
function appendReplies(log, plan, now) {
  const parsed = parseLog(log);
  if (!parsed.ok) return null;
  if (!Array.isArray(plan)) return null;
  if (!Number.isFinite(now) || now <= 0) return null;
  const entries = parsed.log.entries.slice();
  const seen = new Set(entries.map((entry) => entry.messageId));
  for (const item of plan) {
    if (!isRecord(item)) return null;
    const messageId = item.messageId;
    const threadId = item.threadId;
    if (typeof messageId !== 'string' || !/^[0-9]{1,25}$/.test(messageId)) return null;
    if (typeof threadId !== 'string' || !/^[0-9]{1,25}$/.test(threadId)) return null;
    if (seen.has(messageId)) continue;
    seen.add(messageId);
    entries.push({
      messageId,
      threadId,
      sender: isHandle(item.sender) ? item.sender.toLowerCase() : null,
      ruleId: typeof item.ruleId === 'string' && item.ruleId.length <= 40 ? item.ruleId : null,
      at: now,
    });
  }
  while (entries.length > MAX_LOG) entries.shift();
  return { version: 1, entries };
}

/** repliesLastHour(log, now) -> count. */
function repliesLastHour(log, now) {
  const parsed = parseLog(log);
  if (!parsed.ok) return 0;
  if (!Number.isFinite(now)) return 0;
  return parsed.log.entries.filter((entry) => entry.at > now - HOUR).length;
}

function failure(reason) {
  return {
    ok: false,
    plan: [],
    counts: {
      scanned: 0,
      inbound: 0,
      outbound: 0,
      stale: 0,
      superseded: 0,
      alreadyReplied: 0,
      cooldown: 0,
      noRule: 0,
      overCap: 0,
      planned: 0,
    },
    reason,
  };
}

module.exports = {
  emptyLog,
  parseLog,
  readMessages,
  decideReplies,
  appendReplies,
  repliesLastHour,
  HOUR,
  MAX_MESSAGES,
  MAX_LOG,
  DEFAULT_MAX_PER_HOUR,
  MIN_MAX_PER_HOUR,
  MAX_MAX_PER_HOUR,
  DEFAULT_COOLDOWN_MS,
  DEFAULT_MAX_AGE_MS,
  INVALID_INPUT,
  INVALID_MESSAGES,
  INVALID_LOG,
  INVALID_NOW,
  INVALID_CAP,
  INVALID_COOLDOWN,
  INVALID_AGE,
};
