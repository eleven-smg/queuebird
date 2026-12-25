(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.QueuebirdDashboardModel = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Pure view model for the dashboard status strip.
   *
   * The dashboard page owns the DOM; this module decides what the strip says so
   * the mapping can be tested without a browser.
   */

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  /**
   * The shared General Queue (`general::shared`) is the only queue this build
   * persists, so the status strip's Queued count reads its items. The record is
   * `{ version, items, savedAt }`; anything else counts as empty. Queue items
   * carry no scheduled time, so the Next-slot read below stays "not planned".
   */
  function queueItems(entries) {
    const record = entries['general::shared'];
    if (!isRecord(record) || !isRecord(record.value)) return [];
    return Array.isArray(record.value.items) ? record.value.items : [];
  }

  function nextSlot(items) {
    const times = [];
    for (const item of items) {
      if (!isRecord(item)) continue;
      const at = item.scheduledAt;
      if (typeof at !== 'string' || at.length === 0) continue;
      times.push(at);
    }
    if (times.length === 0) return 'not planned';
    times.sort();
    return times[0];
  }

  function buildDashboardState(input) {
    const source = isRecord(input) ? input : {};
    const ping = isRecord(source.ping) ? source.ping : null;
    const entries = isRecord(source.entries) ? source.entries : {};

    const connected = !!(ping && ping.ok === true);
    const hydrated = !!(ping && ping.hydrated === true);
    const keyCount = Object.keys(entries).length;
    const items = queueItems(entries);
    const queued = items.length;

    let label;
    if (!connected) {
      label = 'Worker unavailable';
    } else if (!hydrated) {
      label = 'Loading storage';
    } else {
      label = `${keyCount} stored key${keyCount === 1 ? '' : 's'}`;
    }

    return {
      connected,
      hydrated,
      keyCount,
      queued,
      nextSlot: nextSlot(items),
      label,
    };
  }

  return { buildDashboardState };
});
