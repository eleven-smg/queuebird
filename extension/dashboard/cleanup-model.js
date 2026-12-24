(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('../../core/cleanup.js'),
      require('../../core/cleanup-rules.js'),
      require('../../core/save-proof.js')
    );
  } else {
    var core = root.QueuebirdCore || {};
    root.QueuebirdCleanupModel = factory(core.cleanup, core['cleanup-rules'], core['save-proof']);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (cleanup, cleanupRules, saveProof) {
  'use strict';

  /**
   * Cleanup view model: pasted-scan preview, tab scan state, save-proof,
   * resumable run record and the delete gate (rebuild Stage B).
   *
   * Two ways in:
   *
   *   1. Pasted text (the original preview): one item per line
   *      `id,kind,proof-date`. Dry run only; nothing runs and nothing is stored.
   *   2. Tab scan: rows read from the open Likes or Bookmarks tab are filtered
   *      by one of the five retention rules (`core/cleanup-rules.js`), each
   *      candidate's save is proven against the Library / General Queue /
   *      parked photo pool (`core/save-proof.js`), and only proven items reach
   *      the plan actions. The ledger is persisted per profile at
   *      `cleanup:<handle>` so an interrupted run resumes from its next item.
   *
   * Delete stays closed: `prepareDeleteRun` checks the typed confirmation and
   * requires every item to be confirmed `unavailable` (never `unknown`), and
   * even then returns `delete-not-verified` because no delete-menu DOM contract
   * has been verified.
   *
   * Pure module: no DOM, no network, no storage, no clock. Callers pass `now`.
   */

  const OK = 'ok';
  const EMPTY = 'empty';
  const INVALID = 'invalid';
  const INVALID_LINE = 'invalid-line';
  const INVALID_PROOF = 'invalid-proof';
  const INVALID_INPUT = 'invalid-input';
  const INVALID_NOW = 'invalid-now';
  const INVALID_SURFACE = 'invalid-surface';
  const INVALID_ROWS = 'invalid-rows';
  const INVALID_RECORD = 'invalid-record';
  const MISSING = 'missing';
  const RUN_VERSION = 1;
  const RUN_LIMIT = 25;
  const PACE_MS = 1800;
  const MAX_ATTEMPTS = 2;
  const SURFACE_KIND = Object.freeze({ likes: 'unlike', bookmarks: 'unbookmark' });
  const AVAILABILITY = Object.freeze(['available', 'unavailable', 'unknown']);
  const CONTROL = /[\u0000-\u001f\u007f]/;
  const HANDLE = /^[a-z0-9_]{1,15}$/;
  const POST_ID = /^[0-9]{1,20}$/;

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

  function deepFreeze(value) {
    if (value === null || typeof value !== 'object') return value;
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    return value;
  }

  function normalizeHandle(handle) {
    if (typeof handle !== 'string') return null;
    const name = handle.trim().replace(/^@/, '').toLowerCase();
    return HANDLE.test(name) ? name : null;
  }

  function readId(value) {
    if (typeof value !== 'string') return null;
    const id = value.trim();
    if (id.length === 0 || id.length > 100 || CONTROL.test(id)) return null;
    return id;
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

  // ---------------------------------------------------------------------------
  // Tab scan (rebuild Stage B)
  // ---------------------------------------------------------------------------

  /**
   * scanItems(rows) -> { ok, items, reason, index }
   *
   * Validates and normalizes the rows the content script read from the open
   * Likes/Bookmarks tab: `{ id, text?, hasVideo?, hasPhoto?, at? }`. `id` is
   * required and unique; `at` is epoch milliseconds or null (unknown age); a
   * malformed row or duplicate id fails the whole scan rather than silently
   * dropping rows.
   */
  function scanItems(rows) {
    let length;
    try {
      if (!Array.isArray(rows)) {
        return { ok: false, items: [], reason: INVALID_ROWS, index: null };
      }
      length = rows.length;
    } catch (_) {
      return { ok: false, items: [], reason: INVALID_ROWS, index: null };
    }
    if (!cleanupRules || length > cleanupRules.MAX_ITEMS) {
      return { ok: false, items: [], reason: INVALID_ROWS, index: null };
    }

    const items = [];
    const seen = new Set();
    for (let index = 0; index < length; index += 1) {
      let raw;
      let id;
      let text;
      let at;
      let hasVideo;
      let hasPhoto;
      try {
        raw = rows[index];
        if (!isPlainObject(raw)) {
          return { ok: false, items: [], reason: 'invalid-item', index };
        }
        id = raw.id;
        text = raw.text;
        at = raw.at;
        hasVideo = raw.hasVideo;
        hasPhoto = raw.hasPhoto;
      } catch (_) {
        return { ok: false, items: [], reason: 'invalid-item', index };
      }

      const cleanId = readId(id);
      // Tab scans only accept real X status ids, the same shape the cleanup
      // rail plans; a stray string could never be actioned.
      if (cleanId === null || !POST_ID.test(cleanId)) {
        return { ok: false, items: [], reason: 'invalid-id', index };
      }
      if (seen.has(cleanId)) {
        return { ok: false, items: [], reason: 'duplicate-id', index };
      }
      seen.add(cleanId);

      let cleanAt = null;
      if (at !== undefined && at !== null) {
        if (!Number.isSafeInteger(at) || at < 0) {
          return { ok: false, items: [], reason: 'invalid-item', index };
        }
        cleanAt = at;
      }

      items.push(
        Object.freeze({
          id: cleanId,
          text: typeof text === 'string' ? text.slice(0, 2000) : '',
          at: cleanAt,
          hasVideo: hasVideo === true,
          hasPhoto: hasPhoto === true,
        })
      );
    }

    return { ok: true, items: Object.freeze(items), reason: OK, index: null };
  }

  /**
   * Normalizes the Library pool used for save-proof and availability. Accepts
   * parsed Library items (`{ statusId, availability }`) or bare id strings
   * (availability unknown). A missing pool is empty; malformed is refused.
   */
  function libraryIndex(library) {
    if (library === undefined || library === null) {
      return { ok: true, ids: [], availability: new Map() };
    }
    if (!Array.isArray(library) || library.length > 5000) {
      return { ok: false, reason: 'invalid-pools' };
    }
    const ids = [];
    const availability = new Map();
    for (const entry of library) {
      if (typeof entry === 'string') {
        const id = readId(entry);
        if (id !== null) ids.push(id);
        continue;
      }
      if (!isPlainObject(entry)) continue;
      let statusId;
      let avail;
      try {
        statusId = entry.statusId;
        avail = entry.availability;
      } catch (_) {
        continue;
      }
      const id = readId(statusId);
      if (id === null) continue;
      ids.push(id);
      availability.set(id, AVAILABILITY.includes(avail) ? avail : 'unknown');
    }
    return { ok: true, ids, availability };
  }

  function invalidScanState(reason) {
    return Object.freeze({
      ok: false,
      state: INVALID,
      reason,
      surface: null,
      kind: null,
      rule: null,
      at: null,
      candidates: [],
      skipped: [],
      actionable: [],
      blocked: [],
      counts: null,
      plan: null,
      ledger: null,
      next: null,
      audit: [],
    });
  }

  /**
   * buildScanState({ rows, surface, rule, count?, windowDays?, now, library?,
   *                  generalQueue?, harvested? })
   *
   * Applies one retention rule, proves each candidate's save against the three
   * pools, and builds the dry-run plan + fresh ledger. `surface` decides the
   * action kind (likes -> unlike, bookmarks -> unbookmark) and nothing else;
   * `now` (epoch ms) is required because it timestamps the save proofs and the
   * age rule. Every candidate is either `verified` (in `actionable`, part of
   * the plan actions) or blocked (`unverified-save`), never both.
   */
  function buildScanState(input) {
    if (!isPlainObject(input)) return invalidScanState(INVALID_INPUT);

    let rows;
    let surface;
    let rule;
    let count;
    let windowDays;
    let now;
    let library;
    let generalQueue;
    let harvested;
    try {
      rows = input.rows;
      surface = input.surface;
      rule = input.rule;
      count = input.count;
      windowDays = input.windowDays;
      now = input.now;
      library = input.library;
      generalQueue = input.generalQueue;
      harvested = input.harvested;
    } catch (_) {
      return invalidScanState(INVALID_INPUT);
    }

    if (!Number.isSafeInteger(now) || now < 0) return invalidScanState(INVALID_NOW);
    if (typeof surface !== 'string' || !Object.prototype.hasOwnProperty.call(SURFACE_KIND, surface)) {
      return invalidScanState(INVALID_SURFACE);
    }
    const kind = SURFACE_KIND[surface];

    const scanned = scanItems(rows);
    if (!scanned.ok) return invalidScanState(scanned.reason);
    const lib = libraryIndex(library);
    if (!lib.ok) return invalidScanState(lib.reason);

    // Map each scanned row to the rule engine's item shape. Availability only
    // comes from a Library record; a post that is not in the Library is
    // `unknown`, so `linkDeadEmbed` never treats it as confirmed dead.
    const ruleItems = scanned.items.map((item) => ({
      id: item.id,
      at: item.at,
      hasVideo: item.hasVideo,
      hasPhoto: item.hasPhoto,
      availability: lib.availability.get(item.id) || 'unknown',
    }));

    const ruleOptions = { rule, now };
    if (count !== undefined) ruleOptions.count = count;
    if (windowDays !== undefined) ruleOptions.windowDays = windowDays;
    const applied = cleanupRules.applyRules(ruleItems, ruleOptions);
    if (!applied.ok) return invalidScanState(applied.reason);

    const proofRead = saveProof.verifyBatch(
      applied.candidates.map((candidate) => candidate.id),
      { library: lib.ids, generalQueue: generalQueue, harvested: harvested },
      { at: now }
    );
    if (!proofRead.ok) return invalidScanState(proofRead.reason);

    const textById = new Map(scanned.items.map((item) => [item.id, item.text]));
    const candidates = applied.candidates.map((candidate, index) => {
      const proof = proofRead.proofs[index];
      const proven = proof.verified === true;
      return Object.freeze({
        id: candidate.id,
        rule: candidate.rule,
        at: candidate.at,
        hasVideo: candidate.hasVideo,
        hasPhoto: candidate.hasPhoto,
        availability: candidate.availability,
        text: textById.get(candidate.id) || '',
        kind,
        verified: proven,
        method: proven ? proof.method : null,
        proof: proven
          ? Object.freeze({ verified: true, method: proof.method, at: proof.at })
          : null,
        reason: proven ? OK : proof.reason,
      });
    });

    const created = cleanup.createCleanupPlan({
      items: candidates.map((candidate) => ({
        id: candidate.id,
        kind: candidate.kind,
        proof: candidate.proof,
      })),
      dryRun: true,
    });
    if (!created.ok) return invalidScanState(created.reason);
    const ledgerRead = cleanup.createCleanupLedger(created.plan);
    if (!ledgerRead.ok) return invalidScanState(ledgerRead.reason);
    const summary = cleanup.cleanupSummary(ledgerRead.ledger);
    if (!summary.ok) return invalidScanState(summary.reason);
    const nextRead = cleanup.nextCleanupAction(ledgerRead.ledger, {
      maxAttempts: MAX_ATTEMPTS,
    });
    const audit = cleanup.cleanupAuditEntries(ledgerRead.ledger);

    return deepFreeze({
      ok: true,
      state: OK,
      reason: OK,
      surface,
      kind,
      rule,
      at: now,
      candidates,
      skipped: applied.skipped,
      actionable: created.plan.actions.map((action) => action.id),
      blocked: created.plan.blocked,
      counts: {
        scanned: scanned.items.length,
        candidates: candidates.length,
        actionable: created.plan.actions.length,
        blocked: created.plan.blocked.length,
        skipped: applied.skipped.length,
        pending: summary.counts.pending,
      },
      plan: created.plan,
      ledger: ledgerRead.ledger,
      next: nextRead.ok ? nextRead.action : null,
      audit: audit.ok ? audit.entries : [],
    });
  }

  // ---------------------------------------------------------------------------
  // Resumable run record at cleanup:<handle>
  // ---------------------------------------------------------------------------

  /** Storage key for a profile's saved cleanup run; null for a bad handle. */
  function runKey(handle) {
    const name = normalizeHandle(handle);
    return name === null ? null : 'cleanup:' + name;
  }

  /**
   * Validates a ledger against a plan and rebuilds it through the core
   * functions. Fails closed on any mismatch: order must equal the plan's
   * actions in order, every entry's kind must match, settled entries need at
   * least one attempt, and replaying the entries through `recordCleanupResult`
   * must reproduce the same ledger.
   */
  function checkLedger(plan, ledger) {
    if (!isPlainObject(ledger)) return { ok: false, ledger: null, reason: 'invalid-ledger' };
    const summary = cleanup.cleanupSummary(ledger);
    if (!summary.ok) return { ok: false, ledger: null, reason: 'invalid-ledger' };

    let order;
    let entries;
    try {
      order = ledger.order;
      entries = ledger.entries;
    } catch (_) {
      return { ok: false, ledger: null, reason: 'invalid-ledger' };
    }
    if (!Array.isArray(order) || !isPlainObject(entries)) {
      return { ok: false, ledger: null, reason: 'invalid-ledger' };
    }

    const actionIds = plan.actions.map((action) => action.id);
    if (order.length !== actionIds.length) {
      return { ok: false, ledger: null, reason: INVALID_RECORD };
    }
    const target = [];
    for (let index = 0; index < order.length; index += 1) {
      const id = order[index];
      if (id !== actionIds[index]) {
        return { ok: false, ledger: null, reason: INVALID_RECORD };
      }
      let raw;
      try {
        raw = entries[id];
      } catch (_) {
        return { ok: false, ledger: null, reason: INVALID_RECORD };
      }
      if (!isPlainObject(raw)) return { ok: false, ledger: null, reason: INVALID_RECORD };

      const action = plan.actions[index];
      if (raw.id !== id || raw.kind !== action.kind) {
        return { ok: false, ledger: null, reason: INVALID_RECORD };
      }
      if (
        raw.status !== 'pending' &&
        raw.status !== 'done' &&
        raw.status !== 'failed' &&
        raw.status !== 'skipped'
      ) {
        return { ok: false, ledger: null, reason: INVALID_RECORD };
      }
      if (!Number.isSafeInteger(raw.attempts) || raw.attempts < 0 || raw.attempts > 10) {
        return { ok: false, ledger: null, reason: INVALID_RECORD };
      }
      if (raw.status === 'pending') {
        if (raw.attempts !== 0 || raw.at !== null || raw.error !== null) {
          return { ok: false, ledger: null, reason: INVALID_RECORD };
        }
      } else {
        if (raw.attempts < 1 || !Number.isSafeInteger(raw.at) || raw.at < 0) {
          return { ok: false, ledger: null, reason: INVALID_RECORD };
        }
        if (raw.error !== null && typeof raw.error !== 'string') {
          return { ok: false, ledger: null, reason: INVALID_RECORD };
        }
      }
      target.push({
        id,
        kind: action.kind,
        status: raw.status,
        attempts: raw.attempts,
        at: raw.at,
        error: raw.error,
      });
    }

    const created = cleanup.createCleanupLedger(plan);
    if (!created.ok) return { ok: false, ledger: null, reason: 'invalid-ledger' };
    let current = created.ledger;
    for (const entry of target) {
      if (entry.status === 'pending') continue;
      for (let attempt = 1; attempt <= entry.attempts; attempt += 1) {
        const final = attempt === entry.attempts;
        const recorded = cleanup.recordCleanupResult(current, {
          id: entry.id,
          status: final ? entry.status : 'failed',
          at: entry.at,
          error: final ? (entry.error === null ? undefined : entry.error) : 'retry',
        });
        if (!recorded.ok) return { ok: false, ledger: null, reason: INVALID_RECORD };
        current = recorded.ledger;
      }
    }

    if (current.order.length !== target.length) {
      return { ok: false, ledger: null, reason: INVALID_RECORD };
    }
    for (let index = 0; index < target.length; index += 1) {
      const want = target[index];
      const got = current.entries[current.order[index]];
      if (
        got.id !== want.id ||
        got.kind !== want.kind ||
        got.status !== want.status ||
        got.attempts !== want.attempts ||
        got.at !== want.at ||
        got.error !== want.error
      ) {
        return { ok: false, ledger: null, reason: INVALID_RECORD };
      }
    }

    return { ok: true, ledger: current, reason: OK };
  }

  /**
   * runRecordValue({ handle, surface, items, ledger, savedAt }) ->
   *   { ok, value, reason }
   *
   * Builds the value stored at `cleanup:<handle>`:
   * `{ version: 1, handle, surface, items, ledger, savedAt }`. `items` is the
   * scanned candidate list at run time (`{ id, kind, proof }`); the ledger is
   * validated and rebuilt through the core so a corrupt record is refused, not
   * written over.
   */
  function runRecordValue(input) {
    if (!isPlainObject(input)) return { ok: false, value: null, reason: INVALID_INPUT };
    let handle;
    let surface;
    let items;
    let ledger;
    let savedAt;
    try {
      handle = input.handle;
      surface = input.surface;
      items = input.items;
      ledger = input.ledger;
      savedAt = input.savedAt;
    } catch (_) {
      return { ok: false, value: null, reason: INVALID_INPUT };
    }

    const name = normalizeHandle(handle);
    if (name === null) return { ok: false, value: null, reason: 'invalid-handle' };
    if (typeof surface !== 'string' || !Object.prototype.hasOwnProperty.call(SURFACE_KIND, surface)) {
      return { ok: false, value: null, reason: INVALID_SURFACE };
    }
    if (!Number.isSafeInteger(savedAt) || savedAt < 0) {
      return { ok: false, value: null, reason: 'invalid-saved-at' };
    }

    const planRead = cleanup.createCleanupPlan({ items, dryRun: false });
    if (!planRead.ok) return { ok: false, value: null, reason: planRead.reason };
    const expectedKind = SURFACE_KIND[surface];
    for (const action of planRead.plan.actions) {
      if (action.kind !== expectedKind) return { ok: false, value: null, reason: 'kind-mismatch' };
    }
    for (const blocked of planRead.plan.blocked) {
      if (blocked.kind !== expectedKind) return { ok: false, value: null, reason: 'kind-mismatch' };
    }

    const checked = checkLedger(planRead.plan, ledger);
    if (!checked.ok) return { ok: false, value: null, reason: checked.reason };

    const canonical = [];
    for (const action of planRead.plan.actions) {
      canonical.push({ id: action.id, kind: action.kind, proof: action.proof });
    }
    for (const blocked of planRead.plan.blocked) {
      canonical.push({ id: blocked.id, kind: blocked.kind, proof: null });
    }

    return {
      ok: true,
      value: deepFreeze({
        version: RUN_VERSION,
        handle: name,
        surface,
        items: canonical,
        ledger: checked.ledger,
        savedAt,
      }),
      reason: OK,
    };
  }

  /**
   * readRunRecord(value, handle) -> { ok, reason, record, ledger, summary }
   *
   * Reads the stored `cleanup:<handle>` value. A missing value is `missing`; a
   * value for another handle is `handle-mismatch`; any structural or ledger
   * mismatch is `invalid-record` (or the core's reason). The returned record
   * and ledger are rebuilt by the core, never trusted as-is.
   */
  function readRunRecord(value, handle) {
    const name = normalizeHandle(handle);
    if (name === null) {
      return { ok: false, reason: 'invalid-handle', record: null, ledger: null, summary: null };
    }
    if (value === undefined || value === null) {
      return { ok: false, reason: MISSING, record: null, ledger: null, summary: null };
    }
    if (!isPlainObject(value)) {
      return { ok: false, reason: INVALID_RECORD, record: null, ledger: null, summary: null };
    }

    let version;
    let recHandle;
    let surface;
    let items;
    let ledger;
    let savedAt;
    try {
      version = value.version;
      recHandle = value.handle;
      surface = value.surface;
      items = value.items;
      ledger = value.ledger;
      savedAt = value.savedAt;
    } catch (_) {
      return { ok: false, reason: INVALID_RECORD, record: null, ledger: null, summary: null };
    }
    if (version !== RUN_VERSION) {
      return { ok: false, reason: INVALID_RECORD, record: null, ledger: null, summary: null };
    }
    const storedName = normalizeHandle(recHandle);
    if (storedName === null || storedName !== name) {
      return {
        ok: false,
        reason: storedName === null ? INVALID_RECORD : 'handle-mismatch',
        record: null,
        ledger: null,
        summary: null,
      };
    }

    const built = runRecordValue({
      handle: storedName,
      surface,
      items,
      ledger,
      savedAt,
    });
    if (!built.ok) {
      return { ok: false, reason: built.reason, record: null, ledger: null, summary: null };
    }
    const summary = cleanup.cleanupSummary(built.value.ledger);
    if (!summary.ok) {
      return { ok: false, reason: INVALID_RECORD, record: null, ledger: null, summary: null };
    }
    return {
      ok: true,
      reason: OK,
      record: built.value,
      ledger: built.value.ledger,
      summary: summary.counts,
    };
  }

  /**
   * recordRunResults(ledger, results, now) ->
   *   { ok, ledger, applied, reason, index }
   *
   * Applies the rail's per-id outcomes in order to the ledger. Outcome map:
   *   done    -> done
   *   already -> skipped (the post was already not liked/saved)
   *   missing -> failed / not-found (post was not on the page; retryable)
   *   failed  -> failed / unverified (the button readback disagreed)
   * Any unknown id, already settled id, malformed result or bad `now` fails the
   * whole call closed (`ledger: null`), so the caller keeps the stored ledger.
   */
  function recordRunResults(ledger, results, now) {
    if (!isPlainObject(ledger)) {
      return { ok: false, ledger: null, applied: 0, reason: 'invalid-ledger', index: null };
    }
    const summary = cleanup.cleanupSummary(ledger);
    if (!summary.ok) {
      return { ok: false, ledger: null, applied: 0, reason: 'invalid-ledger', index: null };
    }
    if (!Number.isSafeInteger(now) || now < 0) {
      return { ok: false, ledger: null, applied: 0, reason: INVALID_NOW, index: null };
    }
    let length;
    try {
      if (!Array.isArray(results)) {
        return { ok: false, ledger: null, applied: 0, reason: 'invalid-results', index: null };
      }
      length = results.length;
    } catch (_) {
      return { ok: false, ledger: null, applied: 0, reason: 'invalid-results', index: null };
    }
    if (length > cleanup.MAX_ITEMS) {
      return { ok: false, ledger: null, applied: 0, reason: 'invalid-results', index: null };
    }

    let current = ledger;
    for (let index = 0; index < length; index += 1) {
      let raw;
      let statusId;
      let outcome;
      try {
        raw = results[index];
        if (!isPlainObject(raw)) {
          return { ok: false, ledger: null, applied: 0, reason: 'invalid-result', index };
        }
        statusId = raw.statusId;
        outcome = raw.outcome;
      } catch (_) {
        return { ok: false, ledger: null, applied: 0, reason: 'invalid-result', index };
      }
      const id = readId(statusId);
      if (id === null) {
        return { ok: false, ledger: null, applied: 0, reason: 'invalid-id', index };
      }
      let mapped;
      if (outcome === 'done') mapped = { status: 'done', error: undefined };
      else if (outcome === 'already') mapped = { status: 'skipped', error: 'already' };
      else if (outcome === 'missing') mapped = { status: 'failed', error: 'not-found' };
      else if (outcome === 'failed') mapped = { status: 'failed', error: 'unverified' };
      else {
        return { ok: false, ledger: null, applied: 0, reason: 'invalid-outcome', index };
      }

      const recorded = cleanup.recordCleanupResult(current, {
        id,
        status: mapped.status,
        at: now,
        error: mapped.error,
      });
      if (!recorded.ok) {
        return { ok: false, ledger: null, applied: 0, reason: recorded.reason, index };
      }
      current = recorded.ledger;
    }

    return { ok: true, ledger: current, applied: length, reason: OK, index: null };
  }

  /**
   * nextBatch(ledger, limit?) -> { ok, ids, entries, reason }
   *
   * The next ids to send to the rail, in ledger order: pending items, plus
   * failed items that still have attempts left (matching core's
   * `nextCleanupAction`). Capped at 25 per run by default; an explicit limit
   * must be 1-25.
   */
  function nextBatch(ledger, limit) {
    const summary = isPlainObject(ledger) ? cleanup.cleanupSummary(ledger) : { ok: false };
    if (!summary.ok) return { ok: false, ids: [], entries: [], reason: 'invalid-ledger' };
    let max = RUN_LIMIT;
    if (limit !== undefined && limit !== null) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > RUN_LIMIT) {
        return { ok: false, ids: [], entries: [], reason: 'invalid-limit' };
      }
      max = limit;
    }
    const ids = [];
    const entries = [];
    for (const id of ledger.order) {
      const entry = ledger.entries[id];
      const eligible =
        entry.status === 'pending' ||
        (entry.status === 'failed' && entry.attempts < MAX_ATTEMPTS);
      if (!eligible) continue;
      ids.push(id);
      entries.push(
        Object.freeze({
          id,
          kind: entry.kind,
          status: entry.status,
          attempts: entry.attempts,
        })
      );
      if (ids.length >= max) break;
    }
    return deepFreeze({ ok: true, ids, entries, reason: OK });
  }

  // ---------------------------------------------------------------------------
  // Delete gate (model-level only; execution stays closed)
  // ---------------------------------------------------------------------------

  /**
   * prepareDeleteRun({ handle, confirmation, items }) ->
   *   { ok, executable, runnable, reason, ids, handle }
   *
   * The only delete path there is, and it never executes. Every gate must
   * pass: a valid handle, the exact typed confirmation `cleanup @handle`, and
   * every item `{ id, availability }` confirmed `unavailable` (an `unknown` or
   * `available` item is refused). Even when all gates pass the result is
   * `executable: false` with reason `delete-not-verified`: core/selectors.js
   * has no verified delete-menu contract, so nothing may click delete.
   */
  function prepareDeleteRun(input) {
    const refuse = (reason, handle) => ({
      ok: false,
      executable: false,
      runnable: false,
      reason,
      ids: [],
      handle: handle === undefined ? null : handle,
    });
    if (!isPlainObject(input)) return refuse(INVALID_INPUT, null);
    let handle;
    let confirmation;
    let items;
    try {
      handle = input.handle;
      confirmation = input.confirmation;
      items = input.items;
    } catch (_) {
      return refuse(INVALID_INPUT, null);
    }

    const name = normalizeHandle(handle);
    if (name === null) return refuse('invalid-handle', null);
    if (typeof confirmation !== 'string' || confirmation !== 'cleanup @' + name) {
      return refuse('confirmation-required', name);
    }
    let length;
    try {
      if (!Array.isArray(items)) return refuse(INVALID_ROWS, name);
      length = items.length;
    } catch (_) {
      return refuse(INVALID_ROWS, name);
    }
    if (length === 0) return refuse(EMPTY, name);
    if (length > cleanupRules.MAX_ITEMS) return refuse(INVALID_ROWS, name);

    const ids = [];
    const seen = new Set();
    for (let index = 0; index < length; index += 1) {
      let raw;
      let id;
      let availability;
      try {
        raw = items[index];
        if (!isPlainObject(raw)) return refuse(INVALID_ROWS, name);
        id = raw.id;
        availability = raw.availability;
      } catch (_) {
        return refuse(INVALID_ROWS, name);
      }
      const cleanId = readId(id);
      if (cleanId === null || !POST_ID.test(cleanId)) return refuse('invalid-id', name);
      if (seen.has(cleanId)) return refuse('duplicate-id', name);
      seen.add(cleanId);
      // Confirmed dead only. `unknown`, `available`, missing or anything else
      // refuses the whole delete run.
      if (availability !== 'unavailable') {
        return refuse('delete-not-confirmed', name);
      }
      ids.push(cleanId);
    }

    return {
      ok: true,
      executable: false,
      runnable: false,
      reason: 'delete-not-verified',
      ids: Object.freeze(ids),
      handle: name,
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
    scanItems,
    buildScanState,
    runKey,
    runRecordValue,
    readRunRecord,
    recordRunResults,
    nextBatch,
    prepareDeleteRun,
    OK,
    EMPTY,
    INVALID,
    INVALID_LINE,
    INVALID_PROOF,
    INVALID_INPUT,
    INVALID_NOW,
    INVALID_SURFACE,
    INVALID_ROWS,
    INVALID_RECORD,
    MISSING,
    RUN_VERSION,
    RUN_LIMIT,
    PACE_MS,
    MAX_ATTEMPTS,
  };
});
