(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../../core/ratelimit.js'));
  } else {
    root.QueuebirdGuardrailsModel = factory(root.QueuebirdCore.ratelimit);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (ratelimit) {
  'use strict';

  /**
   * Guardrails workspace view model.
   *
   * Wraps `core/ratelimit.js` for display: the effective policy per action,
   * the circuit-breaker state, and an explicit "would one more action be
   * allowed?" preview. It never invents usage, failures or a clock value; the
   * caller supplies them, so the preview is a calculation, not a claim that an
   * action happened.
   *
   * No DOM, network or randomness.
   */

  const OK = 'ok';
  const INVALID_INPUT = 'invalid-input';
  const DEFAULT_THRESHOLD = 3;

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function readField(input, key) {
    try {
      return { ok: true, value: input[key] };
    } catch (_) {
      return { ok: false, value: undefined };
    }
  }

  function policyRows(limits) {
    return ratelimit.ACTIONS.map(function (action) {
      return {
        action: action,
        perDay: limits[action].perDay,
        perRun: limits[action].perRun,
        hardCeiling: limits[action].hardCeiling,
        minSpacingMs: limits[action].minSpacingMs,
      };
    });
  }

  /**
   * Builds the panel state.
   *
   * Input: `{ overrides?, usage?, lastAt?, failures?, threshold?, cooldownUntil?,
   * now?, action? }`. `action` adds a `check` for one more action. Returns
   * `{ ok, reason, policy, breaker, check, raised, field }`; on failure the
   * reason names the first bad value and nothing is guessed.
   */
  function buildGuardrailsState(input) {
    if (!isRecord(input)) {
      return {
        ok: false,
        reason: INVALID_INPUT,
        field: null,
        policy: [],
        breaker: null,
        check: null,
        raised: [],
      };
    }

    const fields = {};
    for (const key of [
      'overrides',
      'usage',
      'lastAt',
      'failures',
      'threshold',
      'cooldownUntil',
      'now',
      'action',
    ]) {
      const read = readField(input, key);
      if (!read.ok) {
        return {
          ok: false,
          reason: INVALID_INPUT,
          field: key,
          policy: [],
          breaker: null,
          check: null,
          raised: [],
        };
      }
      fields[key] = read.value;
    }

    const resolved = ratelimit.resolveLimits({ overrides: fields.overrides });
    if (!resolved.ok) {
      return {
        ok: false,
        reason: resolved.reason,
        field: resolved.field || null,
        policy: [],
        breaker: null,
        check: null,
        raised: [],
      };
    }

    const breaker = ratelimit.breakerState({
      failures: fields.failures === undefined ? 0 : fields.failures,
      threshold:
        fields.threshold === undefined ? DEFAULT_THRESHOLD : fields.threshold,
      cooldownUntil: fields.cooldownUntil,
      now: fields.now,
    });
    if (!breaker.ok) {
      return {
        ok: false,
        reason: breaker.reason,
        field: 'breaker',
        policy: policyRows(resolved.limits),
        breaker: null,
        check: null,
        raised: resolved.raised,
      };
    }

    let check = null;
    if (fields.action !== undefined && fields.action !== null) {
      check = ratelimit.checkAction({
        action: fields.action,
        used: fields.usage,
        limits: resolved.limits,
        now: fields.now,
        lastAt: fields.lastAt,
        cooldownUntil: fields.cooldownUntil,
      });
    }

    return {
      ok: true,
      reason: OK,
      field: null,
      policy: policyRows(resolved.limits),
      breaker: breaker,
      check: check,
      raised: resolved.raised,
    };
  }

  /** Display text for one limit: `null` is uncapped, `0` is a real zero. */
  function formatLimit(value) {
    return value === null || value === undefined ? 'uncapped' : String(value);
  }

  /** Display text for spacing in seconds. */
  function formatSpacing(ms) {
    if (ms === null || ms === undefined || ms === 0) return 'none';
    return (ms / 1000).toFixed(ms % 1000 === 0 ? 0 : 1) + ' s';
  }

  return {
    buildGuardrailsState,
    formatLimit,
    formatSpacing,
    OK,
    INVALID_INPUT,
  };
});
