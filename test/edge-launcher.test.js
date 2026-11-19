const test = require('node:test');
const assert = require('node:assert/strict');
const { createEdgeWakeup } = require('../desktop/edge-launcher');

test('closing Edge just after a heartbeat still causes the next sync to launch it', async () => {
  let launches = 0;
  const ensure = createEdgeWakeup({ probe: async () => false, launch: async () => { launches++; } });
  assert.equal((await ensure({ recentConnector: true })).opened, true);
  assert.equal(launches, 1);
});

test('an already connected and running Edge is left alone', async () => {
  const ensure = createEdgeWakeup({ probe: async () => true, launch: async () => { throw Error('must not launch'); } });
  assert.equal((await ensure({ recentConnector: true })).opened, false);
});

test('an unresponsive background Edge is woken and overlapping wake requests share one launch', async () => {
  let launches = 0;
  const ensure = createEdgeWakeup({ probe: async () => true, launch: async () => { launches++; } });
  const results = await Promise.all([ensure({ recentConnector: false }), ensure({ recentConnector: false })]);
  assert(results.every(result => result.opened));
  assert.equal(launches, 1);
});

test('a failed wake can be retried', async () => {
  let attempts = 0;
  const ensure = createEdgeWakeup({ probe: async () => false, launch: async () => { if (++attempts === 1) throw Error('failed'); } });
  await assert.rejects(ensure(), /failed/);
  assert.equal((await ensure()).opened, true);
});
