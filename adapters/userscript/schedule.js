(function (root, factory) {
  const scheduleApi = factory();
  if (typeof module === 'object' && module.exports) module.exports = scheduleApi;
  root.QueuebirdUserScriptSchedule = scheduleApi;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Userscript schedule slot math.
   *
   * Pure: the queue items, preset, timing settings and the current time are all
   * injected. The caller filters what is schedulable and persists the returned
   * slots. This is the same arithmetic the panel always used, moved out of
   * `main.js` so the adapter keeps only wiring.
   *
   * Slots are stamped in the browser's local timezone (the panel has always
   * used local wall time); `scheduledAt` is an ISO string for storage.
   */

  function buildSlots(input) {
    const opts = input && typeof input === 'object' ? input : {};
    const items = Array.isArray(opts.items) ? opts.items : [];
    const preset = opts.preset && typeof opts.preset === 'object' ? opts.preset : {};
    const postsPerSession = Number(preset.postsPerSession);
    const sessions = Number(preset.sessions);
    const sessionHours = Number(preset.sessionHours);
    const gapSeconds = Number(preset.gapSeconds);
    const perDay = postsPerSession * sessions;

    if (!items.length || !Number.isFinite(perDay) || perDay <= 0) {
      return { ok: false, reason: 'empty', slots: [], cap: 0, perDay, spacing: null };
    }

    const start = String(opts.startTime || '').split(':').map(Number);
    const startHour = start[0];
    const startMinute = start[1];
    const gapMinutes = Math.max(0, Math.floor(Number(opts.gapMinutes) || 0));
    const daysAhead = Number(opts.daysAhead);
    const dailyCap = Number(opts.dailyCap);
    const now = opts.now instanceof Date ? new Date(opts.now.getTime()) : new Date();

    const dayLimit = Number.isFinite(daysAhead) ? daysAhead * perDay : items.length;
    const capLimit = Number.isFinite(dailyCap) ? dailyCap * daysAhead : items.length;
    const cap = Math.max(0, Math.min(items.length, dayLimit, capLimit));

    const slots = [];
    for (let n = 0; n < cap; n++) {
      const day = Math.floor(n / perDay);
      const within = n % perDay;
      const session = Math.floor(within / postsPerSession);
      const slot = within % postsPerSession;

      const at = new Date(now.getTime());
      at.setDate(at.getDate() + day);
      at.setHours(startHour, startMinute, 0, 0);
      if (gapMinutes > 0) {
        // Steady drip: every post gapMinutes apart from startTime.
        at.setMinutes(at.getMinutes() + within * gapMinutes);
      } else {
        // Preset bursts: sessionHours between sessions, gapSeconds within.
        at.setHours(at.getHours() + session * sessionHours);
        at.setSeconds(at.getSeconds() + slot * gapSeconds);
      }

      slots.push({
        item: items[n],
        day,
        session,
        slot,
        scheduledAt: at.toISOString(),
      });
    }

    return {
      ok: true,
      reason: 'ok',
      slots,
      cap,
      perDay,
      spacing: gapMinutes > 0
        ? `${gapMinutes} min apart (drip)`
        : `${String(opts.active || 'preset')} bursts`,
    };
  }

  return { buildSlots };
});
