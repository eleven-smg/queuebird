'use strict';

/**
 * DM inbox scan parser.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 *
 * Input is what a read-only walk of the open x.com conversation found: thread
 * records whose message bubbles were already classified by the content script
 * (which bubble is outgoing, who the conversation partner is). Output is the
 * strict message list the planner accepts (`core/dm-reply.js` `readMessages`),
 * plus counts that explain every skipped message and thread.
 *
 * Hard rules:
 *   - one bad message never blinds the scan: junk is counted and reported,
 *     not fatal (the same philosophy as the post harvest);
 *   - a timestamp the page could not provide is dropped, never invented —
 *     the planner needs absolute times for age and cooldown, and a guess
 *     could make the bot answer a message it should leave alone;
 *   - a thread without a proven partner handle or a proven 1:1 shape is
 *     skipped: group chats and unattributed messages fail closed;
 *   - `followsMe` is always false in scan output: a page walk cannot prove
 *     follows-me, and `false` is the fail-closed default.
 */

const MAX_THREADS = 200;
const MAX_MESSAGES = 500;
const MAX_TEXT = 5000;
const MAX_PROBLEMS = 50;
const ID_PATTERN = /^[0-9]{1,25}$/;
const HANDLE_PATTERN = /^[A-Za-z0-9_]{1,15}$/;

const INVALID_INPUT = 'invalid-threads';

function zeroed() {
  return {
    threads: 0,
    threadsKept: 0,
    threadsSkippedShape: 0,
    threadsSkippedGroup: 0,
    threadsSkippedSender: 0,
    scanned: 0,
    kept: 0,
    inbound: 0,
    outbound: 0,
    skippedNoId: 0,
    skippedBadText: 0,
    skippedBadTime: 0,
    skippedBadDirection: 0,
    duplicates: 0,
    messagesDropped: 0,
    truncated: 0,
  };
}

function readId(value) {
  if (typeof value !== 'string') return null;
  try {
    return ID_PATTERN.test(value) ? value : null;
  } catch (_) {
    return null;
  }
}

function readHandle(value) {
  if (typeof value !== 'string') return null;
  try {
    return HANDLE_PATTERN.test(value) ? value.toLowerCase() : null;
  } catch (_) {
    return null;
  }
}

/** Reads one field without letting a hostile getter crash the scan. */
function field(object, name) {
  try {
    return object[name];
  } catch (_) {
    return undefined;
  }
}

/** Trims and caps message text; an empty result is a skip, not a failure. */
function readText(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return trimmed.length > MAX_TEXT ? trimmed.slice(0, MAX_TEXT) : trimmed;
}

/**
 * scanThreads({ threads }) -> { ok, reason, messages, counts, problems }
 *
 * `threads` entries: `{ id, isGroup, partner, messages }` where `messages`
 * entries are `{ id, text, at, inbound }`. Everything the planner could not
 * honestly consume is skipped and counted; `problems` names the first
 * MAX_PROBLEMS skips with a stable reason string.
 */
function scanThreads(input) {
  const counts = zeroed();
  const problems = [];
  const empty = { ok: true, reason: 'ok', messages: [], counts, problems };

  if (input === undefined || input === null || typeof input !== 'object') {
    return { ok: false, reason: INVALID_INPUT, messages: [], counts, problems };
  }
  let threads;
  try {
    threads = input.threads;
  } catch (_) {
    return { ok: false, reason: INVALID_INPUT, messages: [], counts, problems };
  }
  if (!Array.isArray(threads) || threads.length > MAX_THREADS) {
    return { ok: false, reason: INVALID_INPUT, messages: [], counts, problems };
  }

  const messages = [];
  const seen = new Set();

  function problem(reason, threadId) {
    if (problems.length >= MAX_PROBLEMS) return;
    problems.push({ reason, threadId: typeof threadId === 'string' ? threadId : null });
  }

  for (const thread of threads) {
    counts.threads += 1;
    if (typeof thread !== 'object' || thread === null || Array.isArray(thread)) {
      counts.threadsSkippedShape += 1;
      problem('thread-not-a-record', null);
      continue;
    }

    const threadId = readId(field(thread, 'id'));
    if (threadId === null) {
      const raw = field(thread, 'messages');
      counts.threadsSkippedShape += 1;
      counts.messagesDropped += Array.isArray(raw) ? raw.length : 0;
      problem('thread-id-missing', null);
      continue;
    }

    if (field(thread, 'isGroup') !== false) {
      // Fail closed: only a proven 1:1 conversation is eligible. The planner
      // needs one sender per thread, and group attribution is unreliable.
      const raw = field(thread, 'messages');
      counts.threadsSkippedGroup += 1;
      counts.messagesDropped += Array.isArray(raw) ? raw.length : 0;
      problem('thread-group-or-unproven', threadId);
      continue;
    }

    const sender = readHandle(field(thread, 'partner'));
    if (sender === null) {
      const raw = field(thread, 'messages');
      counts.threadsSkippedSender += 1;
      counts.messagesDropped += Array.isArray(raw) ? raw.length : 0;
      problem('thread-partner-missing', threadId);
      continue;
    }

    let rawMessages;
    try {
      rawMessages = thread.messages;
    } catch (_) {
      rawMessages = undefined;
    }
    if (!Array.isArray(rawMessages)) {
      counts.threadsSkippedShape += 1;
      problem('thread-messages-missing', threadId);
      continue;
    }

    let threadKept = false;
    for (const entry of rawMessages) {
      counts.scanned += 1;
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
        counts.skippedNoId += 1;
        problem('message-not-a-record', threadId);
        continue;
      }

      const id = readId(field(entry, 'id'));
      if (id === null) {
        counts.skippedNoId += 1;
        problem('message-id-missing', threadId);
        continue;
      }
      if (seen.has(id)) {
        counts.duplicates += 1;
        continue;
      }

      const text = readText(field(entry, 'text'));
      if (text === null) {
        counts.skippedBadText += 1;
        problem('message-text-missing', threadId);
        continue;
      }

      const at = field(entry, 'at');
      if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0) {
        // No invented timestamps: without a real time the planner cannot
        // apply the age limit, so the message is dropped, not guessed.
        counts.skippedBadTime += 1;
        problem('message-time-missing', threadId);
        continue;
      }

      const inbound = field(entry, 'inbound');
      if (typeof inbound !== 'boolean') {
        counts.skippedBadDirection += 1;
        problem('message-direction-unknown', threadId);
        continue;
      }

      if (messages.length >= MAX_MESSAGES) {
        counts.truncated += 1;
        continue;
      }

      seen.add(id);
      if (inbound) counts.inbound += 1;
      else counts.outbound += 1;
      messages.push({
        id,
        threadId,
        sender,
        text,
        at,
        inbound,
        followsMe: false,
      });
      threadKept = true;
      counts.kept += 1;
    }

    if (threadKept) counts.threadsKept += 1;
  }

  return { ok: true, reason: 'ok', messages, counts, problems };
}

module.exports = {
  scanThreads,
  MAX_THREADS,
  MAX_MESSAGES,
  MAX_TEXT,
  MAX_PROBLEMS,
  INVALID_INPUT,
};
