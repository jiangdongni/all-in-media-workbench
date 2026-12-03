const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { start } = require('../desktop/server');
const vm = require('node:vm');

test('background sync creates one normal window without a current window and reopens it if closed', async () => {
  const windows = new Map();
  const opened = [];
  let nextId = 1, creates = 0;
  const event = { addListener() {} };
  const chrome = {
    windows: {
      getAll: async () => [...windows.values()],
      create: async options => {
        assert.equal(options.type, 'normal');
        assert.equal(options.focused, false);
        const window = { id: nextId++, incognito: false };
        windows.set(window.id, window);
        creates++;
        return window;
      }
    },
    tabs: {
      onActivated: event, onRemoved: event,
      create: async options => {
        if (!windows.has(options.windowId)) throw new Error('No current window');
        opened.push(options);
        return { id: opened.length, ...options };
      }
    },
    runtime: { onInstalled: event, onStartup: event, onMessage: event },
    alarms: { onAlarm: event }
  };
  const context = vm.createContext({ chrome, URL, importScripts() {} });
  vm.runInContext(await fs.readFile(path.join(__dirname, '../edge/background.js'), 'utf8'), context);
  await vm.runInContext("Promise.all([createManagementTab('https://creator.douyin.com/'), createManagementTab('https://channels.weixin.qq.com/')])", context);
  assert.equal(creates, 1, 'parallel platform jobs share the new window');
  assert(opened.every(tab => tab.windowId === 1 && tab.active === false));
  windows.clear();
  await vm.runInContext("createManagementTab('https://creator.xiaohongshu.com/')", context);
  assert.equal(creates, 2, 'closing the chosen window causes one fresh lookup and recovery');
  assert.equal(opened.at(-1).windowId, 2);
  windows.set(3, { id: 3, focused: true, incognito: true });
  await vm.runInContext("syncWindow = undefined; createManagementTab('https://mp.weixin.qq.com/')", context);
  assert.equal(creates, 2);
  assert.equal(opened.at(-1).windowId, 2, 'sync does not switch into an incognito window');
  chrome.tabs.create = async () => { throw new Error('No current window'); };
  await assert.rejects(vm.runInContext("createManagementTab('https://mp.weixin.qq.com/')", context), /No current window/);
  assert.match(vm.runInContext("syncError(new Error('No current window'))", context), /请打开 Edge 后重试/);
});

test('sync checks Edge once and exposes connector acknowledgement and saved results', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'all-in-sync-'));
  let opened = 0;
  const { server, url } = await start(directory, 0, { ensureConnectorBrowser: async () => { opened++; return { opened: false }; } });
  try {
    const root = url.slice(0, -1);
    const get = async route => (await fetch(url + route)).json();
    const token = (await get('api/pairing')).token;
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    const requestSync = async () => (await fetch(url + 'api/sync', { method: 'POST', headers: { Origin: root } })).json();
    const first = await requestSync();
    assert.equal(first.sync.browserOpened, false);
    assert.equal(first.sync.receivedAt, 0);
    assert.equal(opened, 1);
    assert.equal((await requestSync()).revision, first.revision);
    assert.equal(opened, 1);
    const connection = await (await fetch(url + 'api/connector', { headers })).json();
    assert.equal(connection.revision, first.revision);
    assert((await get('api/dashboard')).sync.receivedAt >= first.revision);
    for (const [platform, state] of [['douyin', 'partial'], ['wechat', 'login'], ['channels', 'waiting'], ['xiaohongshu', 'waiting']]) {
      const response = await fetch(url + 'api/ingest', { method: 'POST', headers, body: JSON.stringify({
        platform, profile: 'sync-test', state, account: platform === 'douyin' ? { id: 'one', name: '测试账号' } : null,
        items: platform === 'douyin' ? [{ id: 'one', title: '零值作品', metrics: { plays: { scope: 'cumulative', value: 0 } } }] : []
      }) });
      assert.equal(response.status, 200);
    }
    const dashboard = await get('api/dashboard');
    assert.equal(Object.keys(dashboard.sync.reports).length, 4);
    assert.equal(dashboard.sync.reports.douyin.savedCount, 1);
    assert.equal(dashboard.sync.reports.wechat.state, 'login');
    assert.equal(dashboard.sync.reports.channels.account, false);
    assert.equal(dashboard.sync.completedAt, undefined);
    assert.equal((await requestSync()).revision, first.revision, 'early ingestion reports must not release the active request');
    await fetch(url + 'api/sync-report', { method: 'POST', headers, body: JSON.stringify({
      revision: first.revision, reports: Object.entries(dashboard.sync.reports).map(([platform, report]) => ({ platform, ...report }))
    }) });
    assert((await get('api/dashboard')).sync.completedAt >= first.revision);
    const feedback = await fetch(url + 'api/sync-report', { method: 'POST', headers, body: JSON.stringify({
      revision: first.revision, reports: [{ platform: 'douyin', state: 'unreachable', error: 'Edge 拒绝访问后台页面',
        diagnostics: { paths: ['/api/own', '/api/own?token=secret'], headerNames: ['x-wechat-key', 'cookie: secret'],
          httpStatus: 401, html: { declarations: ['cgiData', 'not an identifier'], scripts: 2 } } }]
    }) });
    assert.equal(feedback.status, 200);
    const observed = (await get('api/dashboard')).sync.reports.douyin;
    assert.equal(observed.error, 'Edge 拒绝访问后台页面');
    assert.deepEqual(observed.diagnostics.paths, ['/api/own']);
    assert.deepEqual(observed.diagnostics.headerNames, ['x-wechat-key']);
    assert.deepEqual(observed.diagnostics.html.declarations, ['cgiData']);
    await fetch(url + 'api/history-douyin-2026', { method: 'POST', headers: { Origin: root } });
    const history = (await get('api/dashboard')).history;
    await fetch(url + 'api/history-report', { method: 'POST', headers, body: JSON.stringify({
      revision: history.revision, platform: 'douyin', state: 'complete', collected: 0, total: 0, pages: 1
    }) });
    const terminal = await (await fetch(url + 'api/connector', { headers: { ...headers, 'X-Workbench-Scoped-History': '1' } })).json();
    assert.equal(terminal.historyRevision, 0);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('managed sync separates user-page captures, deduplicates progress and records page cleanup', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'all-in-managed-'));
  const { server, url } = await start(directory, 0);
  try {
    const get = async () => (await fetch(url + 'api/dashboard')).json();
    const token = (await (await fetch(url + 'api/pairing')).json()).token;
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    const post = async (route, data) => fetch(url + route, { method: 'POST', headers, body: JSON.stringify(data) });
    await fetch(url + 'api/connector', { headers: { ...headers, 'X-Workbench-Version': '0.1.37', 'X-Workbench-Sync-Mode': 'managed' } });
    const queued = await (await fetch(url + 'api/sync', { method: 'POST', headers: { Origin: url.slice(0, -1) } })).json();
    const capture = { platform: 'douyin', profile: 'test', account: { id: 'own', name: '账号' }, state: 'partial',
      taskId: 'task-one', items: [{ id: 'one', title: '作品', metrics: { plays: { scope: 'cumulative', value: 0 } } }] };
    assert.equal((await post('api/ingest', capture)).status, 200);
    assert.equal((await post('api/ingest', capture)).status, 200);
    await post('api/ingest', { ...capture, platform: 'xiaohongshu', taskId: '' });
    const progress = await get();
    assert.equal(progress.connectorMode, 'managed');
    assert.equal(progress.sync.reports.douyin.savedCount, 1);
    assert.equal(progress.sync.reports.xiaohongshu, undefined);
    await post('api/sync-report', { revision: queued.revision, mode: 'managed', opened: 4, closed: 4, refreshed: 0,
      reports: ['douyin', 'xiaohongshu', 'channels', 'wechat'].map(platform => ({ platform, state: 'partial', count: 1, account: true })) });
    const finished = (await get()).sync;
    assert.equal(finished.mode, 'managed');
    assert.equal(finished.opened, 4);
    assert.equal(finished.closed, 4);
    assert.equal(finished.refreshed, 0);
    assert(finished.completedAt);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('manual sync wakes a closed browser despite a recent heartbeat and exposes launch failures', async () => {
  for (const fail of [false, true]) {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'all-in-wake-'));
    let calls = 0;
    const { server, url } = await start(directory, 0, { ensureConnectorBrowser: async ({ recentConnector }) => {
      calls++;
      assert.equal(recentConnector, true);
      if (fail) throw Error('Edge launch failed');
      return { opened: true };
    } });
    try {
      const token = (await (await fetch(url + 'api/pairing')).json()).token;
      await fetch(url + 'api/connector', { headers: { Authorization: 'Bearer ' + token } });
      const sync = async () => (await (await fetch(url + 'api/sync', { method: 'POST', headers: { Origin: url.slice(0, -1) } })).json()).sync;
      const first = await sync();
      assert.equal(first.browserOpened, !fail);
      assert.equal(first.browserCheckPending, false);
      assert.equal(Boolean(first.launchError), fail);
      assert.equal((await sync()).requestedAt, first.requestedAt);
      assert.equal(calls, 1);
    } finally {
      await new Promise(resolve => server.close(resolve));
      await fs.rm(directory, { recursive: true, force: true });
    }
  }
});

test('sync panel advances through stages and stays hidden after its result expires', async () => {
  const source = await fs.readFile(path.join(__dirname, '../ui/app.js'), 'utf8');
  const nodes = Object.fromEntries(['sync-progress', 'sync', 'sync-heading', 'sync-results', 'sync-steps']
    .map(id => [id, { hidden: false, replaceChildren() {} }]));
  nodes['sync-steps'].children = Array.from({ length: 3 }, () => ({ setAttribute() {} }));
  let now = 1000, timer;
  const context = vm.createContext({
    data: { platforms: { douyin: { name: '抖音' } }, sync: { requestedAt: 1000, receivedAt: 0, reports: {} } },
    $: id => nodes[id], Date: { now: () => now }, element: () => ({}), syncHideTimer: undefined, renderPlatformConnections() {},
    clearTimeout() { timer = undefined; }, setTimeout(callback, delay) { timer = { callback, delay }; return 1; }
  });
  vm.runInContext(source.slice(source.indexOf('function renderSync()'), source.indexOf('\nfunction render()')), context);
  vm.runInContext('renderSync()', context);
  assert.equal(nodes['sync-progress'].hidden, false);
  assert.equal(nodes.sync.disabled, true);
  assert.equal(nodes['sync-steps'].children[0].className, 'current');
  context.data.sync.receivedAt = 1100;
  vm.runInContext('renderSync()', context);
  assert.equal(nodes['sync-steps'].children[1].className, 'current');
  context.data.sync.reports.douyin = { savedCount: 12, at: 1200 };
  vm.runInContext('renderSync()', context);
  assert.equal(nodes.sync.disabled, true, 'ingestion alone is not the final result');
  context.data.sync.completedAt = 1300;
  now = 1300;
  vm.runInContext('renderSync()', context);
  assert.equal(nodes['sync-steps'].children[2].className, 'current');
  assert.equal(nodes.sync.disabled, false);
  assert.equal(timer.delay, 8000);
  now = 9300;
  timer.callback();
  assert.equal(nodes['sync-progress'].hidden, true);
  vm.runInContext('renderSync()', context);
  assert.equal(nodes['sync-progress'].hidden, true);
  context.data.sync = { requestedAt: now, receivedAt: 0, reports: {} };
  vm.runInContext('renderSync()', context);
  assert.equal(nodes['sync-progress'].hidden, false);
});

test('sidebar keeps platform login failures visible after the transient sync panel and avoids claiming live connectivity', async () => {
  const source = await fs.readFile(path.join(__dirname, '../ui/app.js'), 'utf8');
  const now = Date.now();
  const context = vm.createContext({ data: { status: [{ platform: 'xiaohongshu', state: 'partial', at: new Date(now - 10000).toISOString() }],
    sync: { requestedAt: now - 20000, completedAt: now - 9000, reports: {
      xiaohongshu: { state: 'login', at: now - 9000, account: false }
    } } } });
  vm.runInContext(source.slice(source.indexOf('function platformConnection('), source.indexOf('function renderPlatformConnections(')), context);
  assert.equal(vm.runInContext("platformConnection('xiaohongshu').label", context), '需要登录');
  context.data.status.push({ platform: 'xiaohongshu', state: 'partial', at: new Date(now).toISOString() });
  assert.equal(vm.runInContext("platformConnection('xiaohongshu').label", context), '最近采集成功');
  assert.equal(vm.runInContext("platformConnection('douyin').label", context), '尚未连接');
  context.now = now + 36 * 60000;
  assert.equal(vm.runInContext("platformConnection('xiaohongshu', now).label", context), '待重新检查');
  context.data.sync = { requestedAt: now, receivedAt: now, reports: {} };
  assert.equal(vm.runInContext("platformConnection('douyin').label", context), '正在采集');
});
test('a legacy page-activation interruption is distinct from login and connection failures in the sidebar',async()=>{
 const source=await fs.readFile(path.join(__dirname,'../ui/app.js'),'utf8'),now=Date.now();
 const context=vm.createContext({data:{status:[],sync:{requestedAt:now,completedAt:now,reports:{channels:{state:'unreachable',account:true,savedCount:20,error:'采集页已由你接管，已停止自动操作并保留页面',at:now}}}}});
 vm.runInContext(source.slice(source.indexOf('function platformConnection('),source.indexOf('function renderPlatformConnections(')),context);
 assert.equal(vm.runInContext("platformConnection('channels').label",context),'数据已保存，页面已保留');
 assert.equal(vm.runInContext("platformConnection('channels').kind",context),'warning');
});

