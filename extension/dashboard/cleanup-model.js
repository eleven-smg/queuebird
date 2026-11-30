(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../../core/cleanup.js'));
  } else {
    root.QueuebirdCleanupModel = factory(root.QueuebirdCore.cleanup);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (cleanup) {
  'use strict';

  /**
   * Cleanup preview view model.
   *
   * Takes a scan result the user pasted, one item per line:
   *
   *   id,kind,proof-date
   *
   * `kind` is `unlike`, `unbookmark` or `delete`. An empty proof date means the
   * save could not be verified, so `core/cleanup.js` blocks the item and never
   * actions it. The proof date is parsed to epoch milliseconds and carried
   * through unchanged; this module does not invent a timestamp.
   *
   * Preview only: the plan is always dry-run, nothing is executed, and no
   * storage is written. A malformed line fails the whole parse with its line
   * number rather than previewing a partial plan.
   */

  const OK = 'ok';
  const EMPTY = 'empty';
  const INVALID = 'invalid';
  const INVALID_LINE = 'invalid-line';
  const INVALID_PROOF = 'invalid-proof';

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  /** Parses an epoch-millisecond or ISO date proof into epoch milliseconds. */
  function parseProofAt(value) {
    const text = typeof value === 'string' ? value.trim() : '';
    if (text.length === 0) return null;
    if (/^\d+$/.test(text)) {
      const epoch = Number(text);
      return Number.isSafeInteger(epoch) && epoch >= 0 ? epoch : null;
    }
    if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z)?$/.test(text)) {
      return null;
    }
    const parsed = Date.parse(text);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }

  /**
   * Parses pasted scan text into a dry-run plan.
   *
   * Returns `{ ok, plan, reason, line }`. On a malformed line `line` is the
   * 1-based line number. Blank lines are ignored.
   */
  function parseScanText(text) {
    if (typeof text !== 'string') {
      return { ok: false, plan: null, reason: INVALID, line: null };
    }

    const lines = text
      .split(/\r?\n/)
      .map((line, index) => ({ line: line.trim(), number: index + 1 }))
      .filter((entry) => entry.line.length > 0);

    if (lines.length === 0) {
      return { ok: false, plan: null, reason: EMPTY, line: null };
    }

    const items = [];
    for (const entry of lines) {
      const parts = entry.line.split(',').map((part) => part.trim());
      if (parts.length !== 3) {
        return { ok: false, plan: null, reason: INVALID_LINE, line: entry.number };
      }
      const [id, kind, proofText] = parts;
      let proof;
      if (proofText.length > 0) {
        const at = parseProofAt(proofText);
        if (at === null) {
          return { ok: false, plan: null, reason: INVALID_PROOF, line: entry.number };
        }
        proof = { verified: true, at };
      }
      items.push({ id, kind, proof });
    }

    const created = cleanup.createCleanupPlan({ items, dryRun: true });
    if (!created.ok) {
      return {
        ok: false,
        plan: null,
        reason: created.reason,
        line: created.index === null ? null : created.index + 1,
      };
    }

    return { ok: true, plan: created.plan, reason: OK, line: null };
  }

  /**
   * Builds the preview state for a dry-run plan.
   *
   * The ledger is created fresh so the counts are "what would run", not a
   * stored progress record. Returns the plan's action and blocked lists, the
   * ledger counts, the next action and the audit entries (empty while every
   * entry is pending).
   */
  function buildCleanupState(plan) {
    const authorized = cleanup.authorizeCleanup(plan, { confirmed: false });
    if (!authorized.ok) {
      return invalidState(authorized.reason);
    }

    const created = cleanup.createCleanupLedger(plan);
    if (!created.ok) {
      return invalidState(created.reason);
    }

    const summary = cleanup.cleanupSummary(created.ledger);
    if (!summary.ok) {
      return invalidState(summary.reason);
    }

    const next = cleanup.nextCleanupAction(created.ledger, { maxAttempts: 2 });
    const audit = cleanup.cleanupAuditEntries(created.ledger);

    return {
      ok: true,
      state: OK,
      reason: OK,
      mode: authorized.mode,
      actions: authorized.actions,
      blocked: plan.blocked,
      counts: summary.counts,
      removed: summary.removed,
      retained: summary.retained,
      next: next.ok ? next.action : null,
      audit: audit.ok ? audit.entries : [],
    };
  }

  function invalidState(reason) {
    return {
      ok: false,
      state: INVALID,
      reason,
      mode: null,
      actions: [],
      blocked: [],
      counts: null,
      removed: [],
      retained: [],
      next: null,
      audit: [],
    };
  }

  /** A preview straight from pasted text, or the parse error. */
  function previewScanText(text) {
    const parsed = parseScanText(text);
    if (!parsed.ok) return parsed;
    return { ...buildCleanupState(parsed.plan), plan: parsed.plan, line: null };
  }

  /** A stable, human-readable proof date for the blocked/action list. */
  function proofLabel(proof) {
    if (!isRecord(proof) || !Number.isSafeInteger(proof.at)) return 'unverified';
    return new Date(proof.at).toISOString().slice(0, 10);
  }

  return {
    parseScanText,
    buildCleanupState,
    previewScanText,
    parseProofAt,
    proofLabel,
    OK,
    EMPTY,
    INVALID,
    INVALID_LINE,
    INVALID_PROOF,
  };
});
