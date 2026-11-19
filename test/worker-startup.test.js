const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

test('the real classic worker imports its dependencies and answers a popup ping after a cold start', async () => {
  const listeners = [];
  let alarmState;
  const event = { addListener() {} };
  const directory = path.join(__dirname, '../edge');
  const extensionId = 'a'.repeat(32);
  const chrome = {
    tabs: { onActivated: event, onRemoved: event },
    alarms: { onAlarm: event, get: async () => alarmState, create: async (_name, value) => { alarmState = value; } },
    runtime: { onInstalled: event, onStartup: event,
      onMessage: { addListener(callback) { listeners.push(callback); } },
      getURL: file => 'chrome-extension://' + extensionId + '/' + file,
      getManifest: () => ({ version: 'test' }) },
    storage: { local: { get: async defaults => ({ ...defaults, token: 'test', profile: 'test', auto: false }) } }
  };
  for (let run = 0; run < 2; run++) {
    listeners.length = 0;
    alarmState = undefined;
    const context = vm.createContext({ chrome, URL, AbortSignal,
      location: new URL('chrome-extension://' + extensionId + '/background.js'),
      fetch: async () => ({ ok: true, json: async () => ({ revision: 0 }) }),
      importScripts(...files) { for (const file of files) vm.runInContext(fs.readFileSync(path.join(directory, file), 'utf8'), context, { filename: file }); }
    });
    const entry = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'))).background.service_worker;
    vm.runInContext(fs.readFileSync(path.join(directory, entry), 'utf8'), context, { filename: entry });
    assert.equal(typeof context.WorkbenchManaged.run, 'function');
    assert.equal(typeof context.WorkbenchAdapters.extract, 'function');
    assert.equal(typeof context.WorkbenchPlatforms.wechat, 'object');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(alarmState.periodInMinutes, 1, 'cold starts restore the alarm without installation events');
    const health = await new Promise(resolve => listeners.forEach(listener => listener({ type: 'worker-health' }, { url: chrome.runtime.getURL('popup.html') }, resolve)));
    assert.equal(health.ready, true);
    const reply = await new Promise(resolve => listeners.forEach(listener => listener({ type: 'ping' }, { url: chrome.runtime.getURL('popup.html') }, resolve)));
    assert.equal(reply.ok, true);
  }
});

test('worker diagnostic receiver survives a failed dependency import', async () => {
  let listener;
  const context = vm.createContext({ chrome: { runtime: {
    onMessage: { addListener(callback) { listener = callback; } },
    getURL: file => 'chrome-extension://test/' + file, getManifest: () => ({ version: 'test' })
  } }, importScripts() { throw new Error('Dependency could not load'); }, console: { error() {} } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../edge/worker.js'), 'utf8'), context);
  const reply = await new Promise(resolve => listener({ type: 'worker-health' }, { url: 'chrome-extension://test/popup.html' }, resolve));
  assert.equal(reply.ready, false);
  assert.match(reply.error, /Dependency could not load/);
});

test('popup reports a worker startup failure before attempting a sync', async () => {
  const nodes = new Map();
  const selectors = ['#token', '#auto', '#status', 'h1', '#pair', '#sync'];
  for (const selector of selectors) nodes.set(selector, { addEventListener() {} });
  const calls = [];
  const context = vm.createContext({ document: { querySelector: selector => nodes.get(selector) },
    chrome: { runtime: { getManifest: () => ({ version: 'test' }), sendMessage: async message => {
      calls.push(message.type);
      return { type: 'worker-health', ready: false, error: 'Dependency could not load' };
    } }, storage: { local: { get: async () => ({ token: '', auto: false }) } } } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../edge/popup.js'), 'utf8'), context);
  await vm.runInContext("action('sync')", context);
  assert.deepEqual(calls, ['worker-health']);
  assert.match(nodes.get('#status').textContent, /后台启动失败/);
});
