'use strict';

/**
 * Versioned X selector registry and presence probe.
 *
 * Pure module: no DOM global, no network, no storage, no clock, no randomness.
 * Contract: core/README.md ("core/selectors.js" - issue #150).
 *
 * Every X DOM selector the adapters need lives here, grouped by the workspace
 * that uses it. A UI change is a one-line edit plus a version bump, not a hunt
 * through a 2,000-line file.
 *
 * `probeSelectors` takes an injected root with `querySelector`, so the module
 * runs under Node with a fake. It reports presence only: a selector that matches
 * may still point at the wrong node, so a green probe is not proof the page
 * works. That distinction is carried in the result as `presenceOnly`.
 */

const OK = 'ok';
const INVALID_INPUT = 'invalid-input';
const INVALID_VERSION = 'invalid-version';
const INVALID_OVERRIDES = 'invalid-overrides';
const INVALID_SET = 'invalid-set';
const INVALID_ROOT = 'invalid-root';
const UNKNOWN_SELECTOR = 'unknown-selector';
const INVALID_SELECTOR = 'invalid-selector';
const MISSING_REQUIRED = 'missing-required';
const PROBE_ERROR = 'probe-error';

const SELECTOR_VERSION = '2026-12-22.1';
const MAX_SELECTOR = 300;
const MAX_VERSION = 40;
const CONTROL = /[\u0000-\u001f\u007f]/;

const DEFAULT_SELECTORS = Object.freeze({
  harvest: Object.freeze({
    article: 'article',
    tweetText: 'div[lang][dir="auto"]',
    videoPlayer:
      'video[poster*="amplify_video_thumb"], img[src*="amplify_video_thumb"], [data-testid="videoPlayer"], [data-testid="previewInterstitial"]',
    tweetPhoto: 'video[poster*="/media/"], img[src*="/media/"], [data-testid="tweetPhoto"]',
    statusLink: 'a[href*="/status/"]',
    socialContext: '[data-testid="socialContext"]',
    cardWrapper:
      '[data-testid="card.wrapper"], [data-testid="card.layoutLarge.media"]',
  }),
  composer: Object.freeze({
    composerBox:
      'textarea[aria-label="What\'s happening?"], [contenteditable="true"][role="textbox"], [data-testid="tweetTextarea_0"]',
    tweetButton: 'form button:not([aria-label]), [data-testid="tweetButton"]',
    tweetButtonInline:
      'form button:not([aria-label]), [data-testid="tweetButtonInline"]',
    scheduleButton: 'button[aria-label="Schedule post"], [data-testid="scheduleOption"]',
    replyBox:
      'textarea[aria-label="Post your reply"], [contenteditable="true"][role="textbox"]',
  }),
  picker: Object.freeze({
    dialog: '[role="dialog"]',
    monthTrigger: '[role="dialog"] button[data-slot="xds-menu-trigger"]',
    previousMonth: '[role="dialog"] button[aria-label="Previous month"]',
    nextMonth: '[role="dialog"] button[aria-label="Next month"]',
    day: '[role="dialog"] [role="grid"] button[aria-label]',
    timeInput: '[role="dialog"] input[type="time"]',
    timeList: '[role="dialog"] [role="listbox"][aria-label="Time"]',
    timeOption: '[role="dialog"] [role="listbox"][aria-label="Time"] [role="option"]',
    confirm: '[role="dialog"] button[data-slot="xds-button"].bg-btn-primary',
  }),
  account: Object.freeze({
    profileLink: 'a[aria-label="Profile"], [data-testid="AppTabBar_Profile_Link"]',
    accountSwitcher:
      'button[aria-label="Account menu"], [data-testid="SideNav_AccountSwitcher_Button"]',
    menu: '[role="menu"]',
    addAccount: 'a[role="menuitem"][href*="mode=login"]',
    logOut: 'a[role="menuitem"][href="/logout"]',
  }),
  cleanup: Object.freeze({
    likeButton: 'button[aria-label$=". Like" i], [data-testid="like"]',
    unlikeButton:
      'button[aria-label$=". Liked" i], button[aria-label$=". Unlike" i], [data-testid="unlike"]',
    bookmarkButton: 'button[aria-label$="bookmark" i], [data-testid="bookmark"]',
    bookmarkedButton: 'button[aria-label$="remove bookmark" i], button[aria-label$="Bookmarked" i]',
    shareButton: 'button[aria-label="Share"]',
  }),
  // UNPROBED: the DM page has never been live-probed (the test account was
  // suspended on 2026-12-20, live testing paused). These values are
  // best-known placeholders; the live DM check must confirm or replace them
  // before any DM run is enabled. The DM scan fails closed leaf by leaf —
  // a guess that does not match reports a clear reason, never a wrong
  // action, because scanning is read-only and every skip is counted.
  // See docs/LIVE-CHECK-DM-BOT.md.
  dm: Object.freeze({
    conversation: '[data-testid="DMConversation"]',
    message: '[data-testid="message"]',
    outgoing: '[data-testid="DMConversation__outgoingMessage"]',
    incoming: '[data-testid="DMConversation__incomingMessage"]',
    text: '[data-testid="messageText"], div[lang][dir="auto"]',
    time: 'time[datetime]',
    partner:
      '[data-testid="DMConversationHeader"] a[href^="/"], [data-testid="DMConversationsHeader"] a[href^="/"]',
    group:
      '[data-testid="DMConversation__groupAvatar"], [data-testid="DMConversationGroup"]',
    direct: '[data-testid="DMConversation__directConversation"]',
  }),
});

/**
 * Selectors a run cannot work without. The picker ids are deliberately absent:
 * the shipped script treats them as best-effort and has a heuristic fallback.
 */
const REQUIRED = Object.freeze([
  'harvest.article',
  'composer.composerBox',
  'composer.tweetButton',
  'cleanup.likeButton',
]);

const GROUPS = Object.freeze(Object.keys(DEFAULT_SELECTORS));

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPlainObject(value) {
  if (!isRecord(value)) return false;
  try {
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  } catch (_) {
    return false;
  }
}

function has(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return value;
}

function isRequired(group, name) {
  return REQUIRED.includes(`${group}.${name}`);
}

/** A selector is a trimmed, non-empty, single-line string. */
function readSelector(value) {
  if (typeof value !== 'string') return null;
  const selector = value.trim();
  if (selector.length === 0 || selector.length > MAX_SELECTOR) return null;
  if (CONTROL.test(selector)) return null;
  return selector;
}

function readVersion(value) {
  if (typeof value !== 'string') return null;
  const version = value.trim();
  if (version.length === 0 || version.length > MAX_VERSION) return null;
  if (CONTROL.test(version)) return null;
  return version;
}

/**
 * Builds a selector set: the defaults with any leaf overrides applied.
 *
 * Returns `{ ok, set, reason, path }`. `path` names the offending
 * `group.name` when one is invalid. Nothing is partially applied on failure.
 */
function createSelectorSet(input) {
  if (input !== undefined && input !== null && !isPlainObject(input)) {
    return { ok: false, set: null, reason: INVALID_INPUT, path: null };
  }

  let version = SELECTOR_VERSION;
  let overrides = {};

  if (input !== undefined && input !== null) {
    let rawVersion;
    let rawOverrides;
    try {
      rawVersion = input.version;
      rawOverrides = input.overrides;
    } catch (_) {
      return { ok: false, set: null, reason: INVALID_INPUT, path: null };
    }

    if (rawVersion !== undefined) {
      version = readVersion(rawVersion);
      if (version === null) {
        return { ok: false, set: null, reason: INVALID_VERSION, path: null };
      }
    }

    if (rawOverrides !== undefined && rawOverrides !== null) {
      if (!isPlainObject(rawOverrides)) {
        return { ok: false, set: null, reason: INVALID_OVERRIDES, path: null };
      }
      overrides = rawOverrides;
    }
  }

  const groups = {};
  for (const group of GROUPS) {
    groups[group] = { ...DEFAULT_SELECTORS[group] };
  }

  let overrideGroups;
  try {
    overrideGroups = Object.keys(overrides);
  } catch (_) {
    return { ok: false, set: null, reason: INVALID_OVERRIDES, path: null };
  }

  for (const group of overrideGroups) {
    if (!GROUPS.includes(group)) {
      return { ok: false, set: null, reason: UNKNOWN_SELECTOR, path: group };
    }

    let leaves;
    try {
      leaves = overrides[group];
    } catch (_) {
      return { ok: false, set: null, reason: INVALID_OVERRIDES, path: group };
    }
    if (!isPlainObject(leaves)) {
      return { ok: false, set: null, reason: INVALID_OVERRIDES, path: group };
    }

    let names;
    try {
      names = Object.keys(leaves);
    } catch (_) {
      return { ok: false, set: null, reason: INVALID_OVERRIDES, path: group };
    }

    for (const name of names) {
      const path = `${group}.${name}`;
      if (!has(DEFAULT_SELECTORS[group], name)) {
        return { ok: false, set: null, reason: UNKNOWN_SELECTOR, path };
      }

      let raw;
      try {
        raw = leaves[name];
      } catch (_) {
        return { ok: false, set: null, reason: INVALID_OVERRIDES, path };
      }

      const selector = readSelector(raw);
      if (selector === null) {
        return { ok: false, set: null, reason: INVALID_SELECTOR, path };
      }
      groups[group][name] = selector;
    }
  }

  return {
    ok: true,
    set: deepFreeze({ version, groups }),
    reason: OK,
    path: null,
  };
}

/** Validates a set returned by `createSelectorSet`, or a compatible object. */
function readSet(value) {
  if (!isPlainObject(value)) return null;

  let version;
  let groups;
  try {
    version = readVersion(value.version);
    groups = value.groups;
  } catch (_) {
    return null;
  }
  if (version === null || !isPlainObject(groups)) return null;

  const keys = Object.keys(groups);
  if (keys.length !== GROUPS.length) return null;

  const normalized = {};
  for (const group of GROUPS) {
    let leaves;
    try {
      leaves = groups[group];
    } catch (_) {
      return null;
    }
    if (!isPlainObject(leaves)) return null;

    const names = Object.keys(DEFAULT_SELECTORS[group]);
    if (Object.keys(leaves).length !== names.length) return null;

    normalized[group] = {};
    for (const name of names) {
      let raw;
      try {
        raw = leaves[name];
      } catch (_) {
        return null;
      }
      const selector = readSelector(raw);
      if (selector === null) return null;
      normalized[group][name] = selector;
    }
  }

  return { version, groups: normalized };
}

/**
 * Reports which selectors match in `root`.
 *
 * Returns `{ ok, version, presenceOnly, checked, found, missing,
 * requiredMissing, errors, reason }`. `found` counts matches; `missing` lists
 * every selector that did not match; `requiredMissing` is the subset a run
 * cannot start without. A root that throws or lacks `querySelector` yields
 * `ok: false` with an error entry, never an exception.
 *
 * `ok` means every required selector matched and no probe threw. It does not
 * mean the page is usable: presence is not correctness.
 */
function probeSelectors(root, set) {
  const current = readSet(set);
  if (current === null) {
    return {
      ok: false,
      version: null,
      presenceOnly: true,
      checked: 0,
      found: 0,
      missing: [],
      requiredMissing: [],
      errors: [],
      reason: INVALID_SET,
    };
  }

  let query = null;
  try {
    if (isRecord(root) || typeof root === 'function') {
      query = root.querySelector;
    }
  } catch (_) {
    query = null;
  }
  if (typeof query !== 'function') {
    return {
      ok: false,
      version: current.version,
      presenceOnly: true,
      checked: 0,
      found: 0,
      missing: [],
      requiredMissing: [],
      errors: [],
      reason: INVALID_ROOT,
    };
  }

  const missing = [];
  const requiredMissing = [];
  const errors = [];
  let checked = 0;
  let found = 0;

  for (const group of GROUPS) {
    for (const name of Object.keys(DEFAULT_SELECTORS[group])) {
      const selector = current.groups[group][name];
      checked += 1;
      let match;
      try {
        match = query.call(root, selector);
      } catch (error) {
        errors.push({ group, name, selector, error: true });
        missing.push({ group, name, selector });
        if (isRequired(group, name)) requiredMissing.push({ group, name, selector });
        continue;
      }
      if (match !== null && match !== undefined) {
        found += 1;
        continue;
      }
      missing.push({ group, name, selector });
      if (isRequired(group, name)) requiredMissing.push({ group, name, selector });
    }
  }

  return {
    ok: errors.length === 0 && requiredMissing.length === 0,
    version: current.version,
    presenceOnly: true,
    checked,
    found,
    missing,
    requiredMissing,
    errors,
    reason:
      errors.length > 0 ? PROBE_ERROR : requiredMissing.length > 0 ? MISSING_REQUIRED : OK,
  };
}

/** Flat description of a set, for a diagnostics panel or a docs table. */
function describeSelectors(set) {
  const current = readSet(set);
  if (current === null) {
    return { ok: false, version: null, entries: [], reason: INVALID_SET };
  }

  const entries = [];
  for (const group of GROUPS) {
    for (const name of Object.keys(DEFAULT_SELECTORS[group])) {
      entries.push({
        group,
        name,
        selector: current.groups[group][name],
        required: isRequired(group, name),
      });
    }
  }

  return { ok: true, version: current.version, entries, reason: OK };
}

module.exports = {
  createSelectorSet,
  probeSelectors,
  describeSelectors,
  DEFAULT_SELECTORS,
  REQUIRED,
  GROUPS,
  SELECTOR_VERSION,
};
