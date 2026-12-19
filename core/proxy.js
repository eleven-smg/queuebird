'use strict';

/**
 * Browser proxy verification for per-brand isolation.
 *
 * Pure module: no DOM, no network, no storage, no clock, no randomness.
 *
 * The owner's model is one Chrome instance per brand/client, each launched
 * with its own `--user-data-dir` and `--proxy-server`. The extension cannot
 * change the browser proxy per account (MV3 `chrome.proxy` settings are
 * profile-wide and the command-line flag wins), so the only honest
 * enforcement is a check: before a live action, compare the browser's
 * effective proxy with the proxy configured on the active profile and refuse
 * to act when they do not match or when the browser proxy cannot be proven.
 *
 * `browserProxy` parses the value `chrome.proxy.settings.get({})` reports.
 * `proxyGate` is the decision table. `formatProxy` and `formatBrowser` are
 * the user-facing renderings. The profile side of the shape (the optional
 * `proxy` field on a profile) is owned and validated by `core/profiles.js`;
 * this module only re-checks the shape defensively so a hostile value can
 * never crash the gate.
 */

const PROXY_TYPES = Object.freeze(['http', 'socks5']);
const BROWSER_SCHEMES = Object.freeze({
  http: 'http',
  https: 'https',
  socks5: 'socks5',
  socks4: 'socks4',
  quic: 'quic',
});
const MODES = Object.freeze([
  'direct',
  'auto_detect',
  'pac_script',
  'fixed_servers',
  'system',
]);

const OK = 'ok';
const INVALID_INPUT = 'invalid-input';
const NO_PROFILE_PROXY = 'no-proxy-required';
const PROXY_MATCH = 'proxy-match';
const PROXY_MISMATCH = 'proxy-mismatch';
const PROXY_UNVERIFIED = 'proxy-unverified';
const PROXY_UNKNOWN = 'proxy-unknown';
const BROWSER_UNREADABLE = 'invalid-browser-proxy';

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Defensive shape check for a stored profile proxy. `core/profiles.js`
 * validates the real field; this only guarantees the gate cannot throw.
 */
function looksLikeProxy(value) {
  if (!isRecord(value)) return false;
  try {
    return (
      typeof value.type === 'string' &&
      PROXY_TYPES.includes(value.type) &&
      typeof value.host === 'string' &&
      value.host.length > 0 &&
      Number.isInteger(value.port) &&
      value.port >= 1 &&
      value.port <= 65535
    );
  } catch (_) {
    return false;
  }
}

function sameProxy(a, b) {
  if (!looksLikeProxy(a) || !looksLikeProxy(b)) return false;
  return (
    a.type === b.type &&
    a.host.toLowerCase() === b.host.toLowerCase() &&
    a.port === b.port
  );
}

function readPort(value) {
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value === 'string' && /^[0-9]{1,5}$/.test(value.trim())) {
    return Number(value.trim());
  }
  return null;
}

/**
 * Reads one proxy rule ({scheme, host, port}) defensively.
 * Returns `{type, host, port}` or `null` when unreadable.
 */
function readRule(rule) {
  if (!isRecord(rule)) return null;
  try {
    const scheme = typeof rule.scheme === 'string' ? rule.scheme.trim().toLowerCase() : '';
    const type = Object.prototype.hasOwnProperty.call(BROWSER_SCHEMES, scheme)
      ? BROWSER_SCHEMES[scheme]
      : null;
    const host = typeof rule.host === 'string' ? rule.host.trim() : '';
    const port = readPort(rule.port);
    if (type === null || host.length === 0 || host.length > 253 || port === null) {
      return null;
    }
    return { type, host, port };
  } catch (_) {
    return null;
  }
}

/**
 * browserProxy(details) -> { ok, mode, proxy, levelOfControl, reason }
 *
 * `details` is what `chrome.proxy.settings.get({})` hands to its callback:
 * `{ value: { mode, rules }, levelOfControl }`. Hostile or missing input is
 * reported, never thrown. `proxy` is the rule that would carry x.com traffic
 * (singleProxy, then proxyForHttp, then proxyForHttps), or `null` when the
 * mode has no fixed rule or the rule cannot be read.
 */
function browserProxy(details) {
  if (!isRecord(details)) {
    return { ok: false, mode: 'unknown', proxy: null, levelOfControl: null, reason: BROWSER_UNREADABLE };
  }

  let value = null;
  let levelOfControl = null;
  try {
    value = isRecord(details.value) ? details.value : null;
    levelOfControl = typeof details.levelOfControl === 'string' ? details.levelOfControl : null;
  } catch (_) {
    return { ok: false, mode: 'unknown', proxy: null, levelOfControl: null, reason: BROWSER_UNREADABLE };
  }

  let mode = null;
  let rules = null;
  if (value !== null) {
    try {
      mode = typeof value.mode === 'string' ? value.mode : null;
      rules = isRecord(value.rules) ? value.rules : null;
    } catch (_) {
      mode = null;
      rules = null;
    }
  }

  if (mode === null || !MODES.includes(mode)) {
    return { ok: false, mode: 'unknown', proxy: null, levelOfControl, reason: BROWSER_UNREADABLE };
  }

  if (mode !== 'fixed_servers') {
    return { ok: true, mode, proxy: null, levelOfControl, reason: OK };
  }

  const rule =
    (rules && readRule(rules.singleProxy)) ||
    (rules && readRule(rules.proxyForHttp)) ||
    (rules && readRule(rules.proxyForHttps));
  if (!rule) {
    // Fixed servers are in effect, but the rule is hidden or unreadable: the
    // exit cannot be proven, so the gate must treat this as unverified.
    return { ok: true, mode, proxy: null, levelOfControl, reason: OK };
  }
  return { ok: true, mode, proxy: rule, levelOfControl, reason: OK };
}

/**
 * proxyGate({ profileProxy, browser }) -> { ok, decision, reason }
 *
 * - A profile with no configured proxy may always act: the browser owner's
 *   own system proxy or extensions are outside Queuebird's contract.
 * - A profile with a configured proxy may only act when the browser's
 *   effective proxy provably is that exact proxy (type, host, port).
 *   Anything else blocks: `direct` and a different rule are
 *   `proxy-mismatch`; `system`, `auto_detect`, `pac_script`, an unreadable
 *   rule, or an unreadable browser setting are `proxy-unverified` /
 *   `proxy-unknown`.
 */
function proxyGate(input) {
  if (!isRecord(input)) {
    return { ok: false, decision: 'block', reason: INVALID_INPUT };
  }

  let profileProxy;
  let browser;
  try {
    profileProxy = input.profileProxy === undefined ? null : input.profileProxy;
    browser = input.browser;
  } catch (_) {
    return { ok: false, decision: 'block', reason: INVALID_INPUT };
  }

  if (profileProxy === null || profileProxy === undefined) {
    return { ok: true, decision: 'allow', reason: NO_PROFILE_PROXY };
  }
  if (!looksLikeProxy(profileProxy)) {
    return { ok: false, decision: 'block', reason: PROXY_UNKNOWN };
  }

  if (!isRecord(browser) || browser.ok !== true) {
    return { ok: false, decision: 'block', reason: PROXY_UNKNOWN };
  }

  if (browser.mode === 'fixed_servers') {
    if (!looksLikeProxy(browser.proxy)) {
      return { ok: false, decision: 'block', reason: PROXY_UNVERIFIED };
    }
    if (sameProxy(profileProxy, browser.proxy)) {
      return { ok: true, decision: 'allow', reason: PROXY_MATCH };
    }
    return { ok: false, decision: 'block', reason: PROXY_MISMATCH };
  }

  if (browser.mode === 'direct') {
    return { ok: false, decision: 'block', reason: PROXY_MISMATCH };
  }

  return { ok: false, decision: 'block', reason: PROXY_UNVERIFIED };
}

/** 'http proxy.example.com:8080', or 'direct' for null. */
function formatProxy(proxy) {
  if (!looksLikeProxy(proxy)) return 'direct';
  return proxy.type + ' ' + proxy.host + ':' + proxy.port;
}

/** User-facing rendering of a browserProxy result. */
function formatBrowser(browser) {
  if (!isRecord(browser) || browser.ok !== true) return 'unreadable';
  if (browser.mode === 'fixed_servers') {
    return looksLikeProxy(browser.proxy) ? formatProxy(browser.proxy) : 'fixed (unreadable rule)';
  }
  if (browser.mode === 'direct') return 'direct';
  return browser.mode;
}

module.exports = {
  browserProxy,
  proxyGate,
  formatProxy,
  formatBrowser,
  PROXY_TYPES,
  MODES,
  OK,
  INVALID_INPUT,
  NO_PROFILE_PROXY,
  PROXY_MATCH,
  PROXY_MISMATCH,
  PROXY_UNVERIFIED,
  PROXY_UNKNOWN,
  BROWSER_UNREADABLE,
};
