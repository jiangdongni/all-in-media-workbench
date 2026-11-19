const intervals = [30, 60, 120, 180, 240, 1440];
function settings(value = {}) {
  return { enabled: value.enabled === true, intervalMinutes: intervals.includes(value.intervalMinutes) ? value.intervalMinutes : 60,
    nextRunAt: Number.isSafeInteger(value.nextRunAt) && value.nextRunAt > 0 ? value.nextRunAt : 0 };
}
// Persist the next deadline before launching. After sleep or a restart, run once rather than replaying missed intervals.
function createScheduler({ read, save, run, busy, now = Date.now }) {
  let running = false;
  async function tick() {
    if (running) return;
    running = true;
    try {
      const config = settings(read());
      if (!config.enabled || config.nextRunAt > now() || busy()) return;
      await save({ ...config, nextRunAt: now() + config.intervalMinutes * 60000 });
      await run();
    } finally { running = false; }
  }
  Object.defineProperty(tick, 'active', { get: () => running });
  return tick;
}
module.exports = { intervals, settings, createScheduler };
