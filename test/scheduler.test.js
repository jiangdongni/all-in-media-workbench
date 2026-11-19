const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createScheduler } = require('../desktop/scheduler');
const { start } = require('../desktop/server');
const { createStartup } = require('../desktop/startup');

test('scheduler waits, skips active jobs, runs once after sleep, and serializes overlapping ticks', async () => {
  let time = 1000, runs = 0, busy = false, config = { enabled: true, intervalMinutes: 30, nextRunAt: 2000 };
  const tick = createScheduler({ now: () => time, read: () => config, busy: () => busy,
    save: async value => { config = value; }, run: async () => { runs++; } });
  await tick(); assert.equal(runs, 0);
  time = 2000; busy = true; await tick(); assert.equal(runs, 0);
  busy = false; time = 100000000;
  await Promise.all([tick(), tick(), tick()]); assert.equal(runs, 1);
  assert.equal(config.nextRunAt, time + 1800000);
  await tick(); assert.equal(runs, 1);
  config.enabled = false; time += 100000000; await tick(); assert.equal(runs, 1);
});

test('settings persist, validate intervals, invoke OS startup adapter and scheduled wake without duplicate jobs', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'all-in-scheduler-'));
  let wakes = 0, enabled = false;
  const options = { ensureConnectorBrowser: async () => { wakes++; return { opened: true }; },
    startup: { get: () => ({ supported: true, enabled }), set: value => { enabled = value; } } };
  let service = await start(directory, 0, options);
  async function post(input) {
    return fetch(service.url + 'api/settings', { method: 'POST', headers: { Origin: service.url.slice(0, -1), 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  }
  try {
    assert.equal((await (await fetch(service.url+'api/dashboard')).json()).schedule.enabled, false);
    for (const intervalMinutes of [30,60,120,180,240,1440]) {
      const response = await post({ enabled: true, intervalMinutes, openAtLogin: true });
      assert.equal(response.status, 200);
      const value = await response.json(); assert.equal(value.startup.enabled, true);
      assert(Math.abs(value.schedule.nextRunAt - Date.now() - intervalMinutes * 60000) < 2000);
    }
    assert.equal((await post({ enabled: true, intervalMinutes: 1 })).status, 400);
    assert.equal((await post({ enabled: 'true', intervalMinutes: 30 })).status, 400);
    assert.equal(wakes, 0);
    await new Promise(resolve => service.server.close(resolve));
    const filename = path.join(directory,'workbench.json');
    const saved = JSON.parse(await fs.readFile(filename)); saved.schedule.nextRunAt = Date.now()-1;
    await fs.writeFile(filename,JSON.stringify(saved));
    service = await start(directory,0,options);
    assert.equal(wakes,1);
    let dashboard = await (await fetch(service.url+'api/dashboard')).json();
    assert.equal(dashboard.sync.source, 'scheduled'); assert.equal(dashboard.sync.browserOpened,true);
    assert.equal(dashboard.schedule.intervalMinutes,1440);
    await Promise.all([service.tickSchedule(), service.tickSchedule()]); assert.equal(wakes,1);
    const response = await post({ enabled:false,intervalMinutes:60,openAtLogin:false });
    assert.equal(response.status,200); assert.equal(enabled,false);
    dashboard = await (await fetch(service.url+'api/dashboard')).json(); assert.equal(dashboard.schedule.nextRunAt,0);
  } finally { await new Promise(resolve => service.server.close(resolve)); await fs.rm(directory,{ recursive:true,force:true }); }
});

test('startup uses the portable executable and reflects OS errors', () => {
  let state = false, last;
  const app = { isPackaged:true, getLoginItemSettings: () => ({ openAtLogin:state }),
    setLoginItemSettings: value => { last = value; state = value.openAtLogin; } };
  const startup = createStartup(app, 'D:/ALL IN/ALL-IN.exe', { platform: 'win32' });
  startup.set(true); assert.equal(startup.get().enabled,true); assert.equal(last.path,'D:/ALL IN/ALL-IN.exe');
  startup.set(false); assert.equal(startup.get().enabled,false);
  app.setLoginItemSettings = () => {};
  assert.throws(() => startup.set(true), /未生效/);
});

test('connector no longer starts its own half-hour task with the old auto flag enabled', async () => {
  const event = { addListener() {} }; let runs=0;
  const chrome = { tabs:{onActivated:event,onRemoved:event},runtime:{onInstalled:event,onStartup:event,onMessage:event},
    alarms:{onAlarm:event},storage:{local:{get:async defaults=>({...defaults,token:'x',profile:'x',auto:true}),set:async()=>{}}} };
  const context=vm.createContext({chrome,URL,importScripts(){}});
  vm.runInContext(await fs.readFile(path.join(__dirname,'../edge/background.js'),'utf8'),context);
  context.mockRequest=async()=>({revision:0}); context.mockSync=async()=>{runs++;};
  vm.runInContext('request = mockRequest; reportedSync = mockSync;',context);
  await vm.runInContext('check()',context); assert.equal(runs,0);
  context.mockRequest=async()=>({revision:123}); vm.runInContext('request = mockRequest;',context);
  await vm.runInContext('check()',context); assert.equal(runs,1);
});
