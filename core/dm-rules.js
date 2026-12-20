'use strict';

/**
 * DM reply rules.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 *
 * Owner decision (2026-12): Queuebird may answer **incoming** direct messages
 * only. It never starts a conversation, never messages a stranger first, and
 * every reply carries an automated label. This module owns the rule shape,
 * validation and template rendering. `core/dm-reply.js` owns the decision of
 * which message gets which reply.
 *
 * A rule is evaluated in list order; the first enabled rule that matches wins.
 *
 *   { id, name, enabled, match, keywords, sender, template }
 *
 *   match:    'any'      every inbound message
 *             'contains' the message text contains one of `keywords`
 *             'equals'   the message text equals one of `keywords`
 *   sender:   'any'      anyone who writes in
 *             'follows-me' only people the account follows (needs evidence;
 *                          unknown follows never match)
 *   template: text with optional {{sender}} and {{time}} placeholders
 */

const INVALID_RULES = 'invalid-rules';
const INVALID_RULE = 'invalid-rule';
const INVALID_NAME = 'invalid-name';
const INVALID_MATCH = 'invalid-match';
const INVALID_KEYWORDS = 'invalid-keywords';
const INVALID_SENDER = 'invalid-sender';
const INVALID_TEMPLATE = 'invalid-template';
const DUPLICATE = 'duplicate';
const TOO_MANY_RULES = 'too-many-rules';
const UNKNOWN_RULE = 'unknown-rule';

const MAX_RULES = 10;
const MAX_NAME = 40;
const MAX_KEYWORD = 60;
const MAX_KEYWORDS = 10;
const MAX_TEMPLATE = 400;
const AUTOMATED_LABEL = 'Automated reply';

const MATCHES = Object.freeze(['any', 'contains', 'equals']);
const SENDERS = Object.freeze(['any', 'follows-me']);

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readName(value, max) {
  if (typeof value !== 'string') return null;
  const name = value.trim().replace(/\s+/g, ' ');
  if (name.length === 0 || name.length > max) return null;
  return name;
}

/** normalizeText(value) -> lowercased, whitespace-collapsed string. */
function normalizeText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * hasAutomatedLabel(text) -> boolean
 *
 * True when the reply already says it is automated, so the sender is never
 * tricked into thinking a person answered. The check is deliberately loose:
 * "automated", "auto-reply", "bot" and the configured label all count.
 */
function hasAutomatedLabel(text) {
  const text_ = normalizeText(text);
  if (text_.length === 0) return false;
  return (
    text_.includes(normalizeText(AUTOMATED_LABEL)) ||
    text_.includes('automated') ||
    text_.includes('auto-reply') ||
    text_.includes('auto reply') ||
    text_.includes('automatic reply')
  );
}

/**
 * ensureAutomatedLabel(text) -> text with the label appended when missing.
 *
 * Idempotent: a reply that already identifies itself is returned unchanged.
 */
function ensureAutomatedLabel(text) {
  const value = typeof text === 'string' ? text : '';
  if (hasAutomatedLabel(value)) return value;
  const trimmed = value.replace(/\s+$/, '');
  return trimmed.length === 0
    ? AUTOMATED_LABEL
    : trimmed + '\n\n(' + AUTOMATED_LABEL + ')';
}

/** readKeywords(value) -> array | null. Trimmed, de-duplicated, lowercase kept. */
function readKeywords(value) {
  if (!Array.isArray(value)) return null;
  if (value.length === 0 || value.length > MAX_KEYWORDS) return null;
  const keywords = [];
  const seen = new Set();
  for (const entry of value) {
    if (typeof entry !== 'string') return null;
    const keyword = entry.trim().replace(/\s+/g, ' ');
    if (keyword.length === 0 || keyword.length > MAX_KEYWORD) return null;
    const key = keyword.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    keywords.push(keyword);
  }
  return keywords.length === 0 ? null : keywords;
}

/**
 * validateTemplate(value) -> { ok, template, reason }
 *
 * Refuses unknown placeholders instead of shipping `{{snder}}` to a stranger.
 * The automated label is added later by `ensureAutomatedLabel`, not stored, so
 * the owner's text stays exactly as typed.
 */
function validateTemplate(value) {
  if (typeof value !== 'string') return { ok: false, template: null, reason: INVALID_TEMPLATE };
  const template = value.replace(/\r\n/g, '\n').trim();
  if (template.length === 0 || template.length > MAX_TEMPLATE) {
    return { ok: false, template: null, reason: INVALID_TEMPLATE };
  }
  const placeholders = template.match(/\{\{[^}]*\}\}/g) || [];
  for (const placeholder of placeholders) {
    if (placeholder !== '{{sender}}' && placeholder !== '{{time}}') {
      return { ok: false, template: null, reason: INVALID_TEMPLATE };
    }
  }
  return { ok: true, template, reason: 'ok' };
}

function readRule(value) {
  if (!isRecord(value)) return { ok: false, rule: null, reason: INVALID_RULE };
  let name;
  let match;
  let sender;
  let keywords;
  let template;
  let enabled;
  let id;
  try {
    name = value.name;
    match = value.match;
    sender = value.sender;
    keywords = value.keywords;
    template = value.template;
    enabled = value.enabled;
    id = value.id;
  } catch (_) {
    return { ok: false, rule: null, reason: INVALID_RULE };
  }

  const cleanName = readName(name, MAX_NAME);
  if (cleanName === null) return { ok: false, rule: null, reason: INVALID_NAME };

  const cleanMatch = typeof match === 'string' ? match.trim().toLowerCase() : '';
  if (!MATCHES.includes(cleanMatch)) return { ok: false, rule: null, reason: INVALID_MATCH };

  const cleanSender =
    sender === undefined || sender === null
      ? 'any'
      : typeof sender === 'string'
        ? sender.trim().toLowerCase()
        : '';
  if (!SENDERS.includes(cleanSender)) return { ok: false, rule: null, reason: INVALID_SENDER };

  let cleanKeywords = [];
  if (cleanMatch !== 'any') {
    cleanKeywords = readKeywords(keywords);
    if (cleanKeywords === null) {
      return { ok: false, rule: null, reason: INVALID_KEYWORDS };
    }
  } else if (keywords !== undefined && keywords !== null && !Array.isArray(keywords)) {
    return { ok: false, rule: null, reason: INVALID_KEYWORDS };
  }

  const checked = validateTemplate(template);
  if (!checked.ok) return { ok: false, rule: null, reason: checked.reason };

  const rule = {
    id: typeof id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(id) ? id : null,
    name: cleanName,
    enabled: enabled === undefined || enabled === null ? true : enabled === true,
    match: cleanMatch,
    keywords: cleanKeywords,
    sender: cleanSender,
    template: checked.template,
  };
  return { ok: true, rule, reason: 'ok' };
}

function slug(name) {
  return (
    normalizeText(name)
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 30) || 'rule'
  );
}

/**
 * parseRules(value) -> { ok, rules, reason }
 *
 * Strict: one bad rule refuses the whole set, so a typo never silently
 * disables a rule that is answering real people.
 */
function parseRules(value) {
  if (value === undefined || value === null) {
    return { ok: true, rules: [], reason: 'ok' };
  }
  let list;
  try {
    list = value;
  } catch (_) {
    return { ok: false, rules: [], reason: INVALID_RULES };
  }
  if (!Array.isArray(list)) return { ok: false, rules: [], reason: INVALID_RULES };
  if (list.length > MAX_RULES) return { ok: false, rules: [], reason: TOO_MANY_RULES };

  const rules = [];
  const names = new Set();
  const ids = new Set();
  for (const entry of list) {
    const parsed = readRule(entry);
    if (!parsed.ok) return { ok: false, rules: [], reason: parsed.reason };
    const nameKey = parsed.rule.name.toLowerCase();
    if (names.has(nameKey)) return { ok: false, rules: [], reason: DUPLICATE };
    names.add(nameKey);
    if (parsed.rule.id !== null) {
      if (ids.has(parsed.rule.id)) return { ok: false, rules: [], reason: DUPLICATE };
      ids.add(parsed.rule.id);
    }
    rules.push(parsed.rule);
  }

  // Give every rule a stable id, derived from the name when missing.
  const used = new Set();
  const filled = rules.map((rule, index) => {
    let id = rule.id;
    if (id === null) {
      const base = slug(rule.name);
      id = base;
      let suffix = 2;
      while (used.has(id)) {
        id = base + '-' + suffix;
        suffix += 1;
      }
    }
    used.add(id);
    return { ...rule, id };
  });

  return { ok: true, rules: filled, reason: 'ok' };
}

function addRule(rules, value) {
  const parsed = parseRules(rules);
  if (!parsed.ok) return { ok: false, rules, reason: parsed.reason };
  if (parsed.rules.length >= MAX_RULES) {
    return { ok: false, rules: parsed.rules, reason: TOO_MANY_RULES };
  }
  const next = readRule(value);
  if (!next.ok) return { ok: false, rules: parsed.rules, reason: next.reason };
  const nameKey = next.rule.name.toLowerCase();
  if (parsed.rules.some((rule) => rule.name.toLowerCase() === nameKey)) {
    return { ok: false, rules: parsed.rules, reason: DUPLICATE };
  }
  const added = parseRules(parsed.rules.concat([{ ...next.rule, id: next.rule.id }]));
  if (!added.ok) return { ok: false, rules: parsed.rules, reason: added.reason };
  return { ok: true, rules: added.rules, reason: 'ok' };
}

/**
 * updateRule(rules, id, patch) -> { ok, rules, reason }
 *
 * Patch fields are merged over the stored rule, then the whole set is
 * re-validated, so an edit can never leave an invalid rule behind.
 */
function updateRule(rules, id, patch) {
  const parsed = parseRules(rules);
  if (!parsed.ok) return { ok: false, rules, reason: parsed.reason };
  if (typeof id !== 'string' || id.length === 0) {
    return { ok: false, rules: parsed.rules, reason: INVALID_RULE };
  }
  const index = parsed.rules.findIndex((rule) => rule.id === id);
  if (index === -1) return { ok: false, rules: parsed.rules, reason: UNKNOWN_RULE };
  if (!isRecord(patch)) return { ok: false, rules: parsed.rules, reason: INVALID_RULE };

  const merged = { ...parsed.rules[index] };
  try {
    for (const key of Object.keys(patch)) {
      if (key === 'id') continue;
      merged[key] = patch[key];
    }
  } catch (_) {
    return { ok: false, rules: parsed.rules, reason: INVALID_RULE };
  }

  const nextRules = parsed.rules.slice();
  nextRules[index] = merged;
  const validated = parseRules(nextRules);
  if (!validated.ok) return { ok: false, rules: parsed.rules, reason: validated.reason };
  return { ok: true, rules: validated.rules, reason: 'ok' };
}

function removeRule(rules, id) {
  const parsed = parseRules(rules);
  if (!parsed.ok) return { ok: false, rules, reason: parsed.reason };
  const kept = parsed.rules.filter((rule) => rule.id !== id);
  if (kept.length === parsed.rules.length) {
    return { ok: true, rules: parsed.rules, removed: false, reason: 'not-found' };
  }
  const validated = parseRules(kept);
  if (!validated.ok) return { ok: false, rules: parsed.rules, reason: validated.reason };
  return { ok: true, rules: validated.rules, removed: true, reason: 'ok' };
}

/** moveRule(rules, id, delta) -> { ok, rules, reason }. Keeps list order stable. */
function moveRule(rules, id, delta) {
  const parsed = parseRules(rules);
  if (!parsed.ok) return { ok: false, rules, reason: parsed.reason };
  const index = parsed.rules.findIndex((rule) => rule.id === id);
  if (index === -1) return { ok: false, rules: parsed.rules, reason: UNKNOWN_RULE };
  const step = Number(delta);
  if (!Number.isSafeInteger(step) || step === 0) {
    return { ok: false, rules: parsed.rules, reason: INVALID_RULE };
  }
  const target = index + step;
  if (target < 0 || target >= parsed.rules.length) {
    return { ok: true, rules: parsed.rules, moved: false, reason: 'at-edge' };
  }
  const next = parsed.rules.slice();
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item);
  return { ok: true, rules: next, moved: true, reason: 'ok' };
}

/** ruleMatches(rule, message) -> boolean. Fail closed on missing evidence. */
function ruleMatches(rule, message) {
  if (!isRecord(rule) || !isRecord(message)) return false;
  if (rule.enabled === false) return false;
  if (rule.sender === 'follows-me' && message.followsMe !== true) return false;
  if (rule.match === 'any') return true;
  const text = normalizeText(message.text);
  if (text.length === 0) return false;
  const keywords = Array.isArray(rule.keywords) ? rule.keywords : [];
  if (rule.match === 'equals') {
    return keywords.some((keyword) => normalizeText(keyword) === text);
  }
  if (rule.match === 'contains') {
    return keywords.some((keyword) => {
      const needle = normalizeText(keyword);
      return needle.length > 0 && text.includes(needle);
    });
  }
  return false;
}

/** findRule(rules, message) -> rule | null. First enabled match in order. */
function findRule(rules, message) {
  const parsed = parseRules(rules);
  if (!parsed.ok) return null;
  for (const rule of parsed.rules) {
    if (ruleMatches(rule, message)) return rule;
  }
  return null;
}

/**
 * renderTemplate(template, { sender, time }) -> text with the automated label.
 *
 * Unknown placeholders cannot reach here (`validateTemplate` refuses them).
 * The label is always present in the output, so a reply can never look like a
 * person typing.
 */
function renderTemplate(template, vars) {
  const checked = validateTemplate(template);
  if (!checked.ok) return null;
  const source = isRecord(vars) ? vars : {};
  let sender = '';
  let time = '';
  try {
    sender = typeof source.sender === 'string' ? source.sender : '';
    time = typeof source.time === 'string' ? source.time : '';
  } catch (_) {
    return null;
  }
  const rendered = checked.template
    .replace(/\{\{sender\}\}/g, sender.replace(/^@/, ''))
    .replace(/\{\{time\}\}/g, time);
  return ensureAutomatedLabel(rendered);
}

module.exports = {
  AUTOMATED_LABEL,
  MATCHES,
  SENDERS,
  MAX_RULES,
  MAX_NAME,
  MAX_KEYWORD,
  MAX_KEYWORDS,
  MAX_TEMPLATE,
  normalizeText,
  hasAutomatedLabel,
  ensureAutomatedLabel,
  validateTemplate,
  parseRules,
  addRule,
  updateRule,
  removeRule,
  moveRule,
  ruleMatches,
  findRule,
  renderTemplate,
  INVALID_RULES,
  INVALID_RULE,
  INVALID_NAME,
  INVALID_MATCH,
  INVALID_KEYWORDS,
  INVALID_SENDER,
  INVALID_TEMPLATE,
  DUPLICATE,
  TOO_MANY_RULES,
  UNKNOWN_RULE,
};
