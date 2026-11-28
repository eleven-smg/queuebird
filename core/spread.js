'use strict';

/**
 * spread(items, { groupSize, seed }) -> { ok, items, adjacentSameGroup, reason }
 *
 * Groups are consecutive batches in the supplied harvest order, not inferred
 * authors or topics. Each batch and each deal round are shuffled by a local,
 * seeded generator. Every input occurrence (including duplicate references) is
 * retained, and neither the input array nor its records are modified.
 *
 * When only one nonempty group remains, adjacent group members are unavoidable.
 * adjacentSameGroup reports those boundaries in the resulting order. This pure
 * function does not save queues or invalidate generated plan proof: callers
 * must do that safely if they apply a changed order.
 */
function spread(items, options) {
  if (!Array.isArray(items)) {
    return { ok: false, items: [], adjacentSameGroup: null, reason: 'invalid-items' };
  }
  const original = items.slice();
  if (!options || !Number.isSafeInteger(options.groupSize) || options.groupSize < 2) {
    return { ok: false, items: original, adjacentSameGroup: null, reason: 'invalid-group-size' };
  }
  if (!Number.isInteger(options.seed) || options.seed < 0 || options.seed > 0xffffffff) {
    return { ok: false, items: original, adjacentSameGroup: null, reason: 'invalid-seed' };
  }

  let state = options.seed >>> 0;
  function random() {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  }
  function shuffle(array) {
    for (let index = array.length - 1; index > 0; index -= 1) {
      const other = Math.floor(random() * (index + 1));
      [array[index], array[other]] = [array[other], array[index]];
    }
  }

  const groups = [];
  for (let start = 0; start < original.length; start += options.groupSize) {
    const records = original.slice(start, start + options.groupSize);
    shuffle(records);
    groups.push({ id: groups.length, records });
  }

  const output = [];
  let adjacentSameGroup = 0;
  let previous = null;
  let active = groups;
  while (active.length > 0) {
    shuffle(active);
    // Avoid a repeated group across deal-round boundaries when possible.
    if (active.length > 1 && active[0].id === previous) {
      [active[0], active[1]] = [active[1], active[0]];
    }
    for (const group of active) {
      if (group.id === previous) adjacentSameGroup += 1;
      output.push(group.records.pop());
      previous = group.id;
    }
    active = active.filter((group) => group.records.length > 0);
  }

  return { ok: true, items: output, adjacentSameGroup, reason: 'ok' };
}

module.exports = { spread };
