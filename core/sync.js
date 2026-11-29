'use strict';

/*
 * Pure reconciliation of revisioned, account-scoped records.
 *
 * Inputs are plain object maps and a list of event objects. Keys are treated
 * literally: only the exact same base::account key can be reconciled. Other
 * keys and malformed candidates are retained or reported in conflicts, never
 * silently discarded. Values are opaque and are not mutated.
 *
 * A larger revision is preferred only as a model assumption. Revisions and
 * notifications alone do not provide atomic writes or prove that concurrent
 * updates were not lost. Equal-revision divergent values are conflicts.
 */
function plainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function own(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function put(object, key, value) {
  Object.defineProperty(object, key, {
    value, enumerable: true, writable: true, configurable: true,
  });
}

function scoped(key) {
  if (typeof key !== 'string') return false;
  const separator = key.indexOf('::');
  return separator > 0 && separator + 2 < key.length &&
    key.indexOf('::', separator + 2) === -1;
}

function envelope(value) {
  return plainObject(value) && own(value, 'value') && own(value, 'revision') &&
    Number.isSafeInteger(value.revision) && value.revision >= 0;
}

// Compare data without relying on object property order; unknown objects are
// equal only by identity. Exceptions are handled by reconcile's outer guard.
function equal(a, b, seen = []) {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (!Array.isArray(a) && (!plainObject(a) || !plainObject(b))) return false;
  if (seen.some((pair) => pair[0] === a && pair[1] === b)) return true;
  seen.push([a, b]);
  if (Array.isArray(a) && a.length !== b.length) return false;
  const keysA = Object.keys(a).sort();
  const keysB = Object.keys(b).sort();
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i += 1) {
    if (keysA[i] !== keysB[i] || !equal(a[keysA[i]], b[keysA[i]], seen)) return false;
  }
  return true;
}

function invalid() {
  return { ok: false, records: {}, changed: false, conflicts: [], reason: 'invalid-input' };
}

function reconcile(input) {
  try {
    if (!plainObject(input) || !plainObject(input.current) ||
        !plainObject(input.snapshot) || !Array.isArray(input.events)) return invalid();

    const records = {};
    const conflicts = [];
    let changed = false;
    for (const key of Object.keys(input.current)) {
      const record = input.current[key];
      put(records, key, record);
      if (!scoped(key)) conflicts.push({ key, reason: 'unknown-key', source: 'current', record });
      else if (!envelope(record)) conflicts.push({ key, reason: 'malformed-record', source: 'current', record });
    }

    function consider(key, candidate, source, original) {
      const present = own(records, key);
      const existing = present ? records[key] : undefined;
      if (!scoped(key)) {
        if (typeof key === 'string' && !present) {
          put(records, key, candidate);
          changed = true;
        }
        conflicts.push({ key, reason: 'unknown-key', source, record: original, current: existing });
        return;
      }
      if (!envelope(candidate)) {
        if (!present && source === 'snapshot') {
          put(records, key, candidate);
          changed = true;
        }
        conflicts.push({ key, reason: 'malformed-record', source, record: original, current: existing });
        return;
      }
      if (!present) {
        // A scoped key that current has not seen yet is a normal addition
        // (a first snapshot or a new account), not a conflict.
        put(records, key, candidate);
        changed = true;
        return;
      }
      if (!envelope(existing)) {
        conflicts.push({ key, reason: 'malformed-current', source, record: original, current: existing });
        return;
      }
      if (candidate.revision > existing.revision) {
        put(records, key, candidate);
        changed = true;
      } else if (candidate.revision === existing.revision && !equal(candidate, existing)) {
        conflicts.push({ key, reason: 'revision-conflict', source, record: original, current: existing });
      }
    }

    for (const key of Object.keys(input.snapshot)) {
      consider(key, input.snapshot[key], 'snapshot', input.snapshot[key]);
    }
    for (const event of input.events) {
      if (!plainObject(event) || !own(event, 'key') || !own(event, 'value') || !own(event, 'revision')) {
        conflicts.push({ reason: 'malformed-event', source: 'event', record: event });
        continue;
      }
      const candidate = {};
      for (const key of Object.keys(event)) {
        if (key !== 'key') put(candidate, key, event[key]);
      }
      consider(event.key, candidate, 'event', event);
    }
    return { ok: true, records, changed, conflicts, reason: 'ok' };
  } catch (_) {
    // Hostile getters, proxies and uninspectable input fail closed.
    return invalid();
  }
}

module.exports = { reconcile };
