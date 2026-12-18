'use strict';

/**
 * Harvest-time unbookmark / unlike planning.
 *
 * Pure module: no DOM, no network, no storage, no clock.
 *
 * The owner asked that a harvest from the Likes page also unlike each post it
 * collects, and a harvest from the Bookmarks page also unbookmark each post,
 * immediately after a successful harvest. This module decides *which* posts
 * get which action, before the adapter touches the page.
 *
 * Safety:
 * - Nothing runs unless the owner ticks the matching checkbox.
 * - `dryRun: true` collects but never plans an action (the default escape
 *   hatch while testing).
 * - Only the surfaces where the action makes sense are planned: Likes →
 *   unlike, Bookmarks → unbookmark. Home, profiles, Search, Lists and
 *   Communities never get an action from this module.
 */

const INVALID_INPUT = 'invalid-input';
const UNSURFACE = 'unsupported-surface';

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStatusId(value) {
  return typeof value === 'string' && /^[0-9]{1,20}$/.test(value);
}

/**
 * planActions({ surface, unlike, unbookmark, dryRun, statusIds }) ->
 *   { ok, actions: [{ statusId, kind }], reason, skipped }
 *
 * - `surface` is the string returned by core/surface classify/shouldHarvest.
 * - `unlike` / `unbookmark` are the owner's explicit opt-ins.
 * - `dryRun` forces an empty plan (collect only).
 * - `statusIds` are the harvested post ids in page order.
 *
 * The returned `actions` keep the input order and never duplicate an id.
 * `skipped` counts ids that were dropped (bad shape) or de-duplicated.
 */
function planActions(input) {
  if (!isRecord(input)) return failure(INVALID_INPUT);

  const statusIds = input.statusIds;
  if (!Array.isArray(statusIds)) return failure(INVALID_INPUT);

  const unlike = input.unlike === true;
  const unbookmark = input.unbookmark === true;
  const dryRun = input.dryRun === true;
  const surface = typeof input.surface === 'string' ? input.surface : null;

  if (!unlike && !unbookmark) {
    return { ok: true, actions: [], reason: 'no-request', skipped: 0 };
  }
  if (dryRun) {
    return { ok: true, actions: [], reason: 'dry-run', skipped: 0 };
  }

  // Only the surfaces where the action is meaningful.
  let kind = null;
  if (surface === 'likes' && unlike) kind = 'like';
  else if (surface === 'bookmarks' && unbookmark) kind = 'bookmark';
  if (kind === null) {
    return { ok: true, actions: [], reason: UNSURFACE, skipped: 0 };
  }

  const actions = [];
  const seen = new Set();
  let skipped = 0;
  for (const id of statusIds) {
    if (!isStatusId(id)) {
      skipped += 1;
      continue;
    }
    if (seen.has(id)) {
      skipped += 1;
      continue;
    }
    seen.add(id);
    actions.push({ statusId: id, kind });
  }

  return { ok: true, actions, reason: 'ok', skipped };
}

function failure(reason) {
  return { ok: false, actions: [], reason, skipped: 0 };
}

module.exports = {
  planActions,
  INVALID_INPUT,
  UNSURFACE,
};
