const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const pages = {
  douyin: 'https://creator.douyin.com/creator-micro/content/manage',
  xiaohongshu: 'https://creator.xiaohongshu.com/new/note-manager',
  channels: 'https://channels.weixin.qq.com/platform/post/list',
  wechat: 'https://mp.weixin.qq.com/cgi-bin/appmsgpublish?sub=list'
};

function harness(options = {}) {
  const tabs = new Map(Object.entries(pages).map(([platform, url], index) => [index + 1,
    { id: index + 1, url: platform === 'wechat' && options.wechatToken !== false ? url + '&token=existing-session' : url,
      active: index === 0, status: 'complete' }]));
  const session = {}, created = [], removed = [], captured = [], updated = [];
  const counts = {};
  let nextId = 5, taskId = 0, now = 100000, activated, onRemoved;
  const chrome = {
    tabs: {
      onActivated: { addListener(callback) { activated = callback; } },
      onRemoved: { addListener(callback) { onRemoved = callback; } },
      query: async () => [...tabs.values()],
      get: async id => {
        const tab = tabs.get(id);
        if (tab && options.wechatToken === false && !options.wechatLogin && new URL(tab.url).hostname === 'mp.weixin.qq.com' && new URL(tab.url).pathname === '/') {
          tab.url = 'https://mp.weixin.qq.com/cgi-bin/home?token=fresh-session';
        }
        return tab;
      },
      reload() { throw new Error('must not reload user tabs'); },
      update: async (id, changes) => {
        assert(id >= 5, 'only agent-created pages may be navigated');
        updated.push(id);
        Object.assign(tabs.get(id), changes);
        return tabs.get(id);
      },
      remove: async id => {
        assert(id >= 5, 'never close user pages');
        removed.push(id);
        tabs.delete(id);
        onRemoved(id);
      },
      sendMessage: async id => {
        assert(id >= 5, 'never collect by mutating an existing user tab');
        const tab = tabs.get(id), url = new URL(tab.url);
        const platform = Object.keys(pages).find(key => new URL(pages[key]).origin === url.origin);
        const count = counts[id] = (counts[id] || 0) + 1;
        if (platform === options.takeover && count === 1) { tab.active = true; activated({ tabId: id }); }
        const state = platform === options.login ? 'login' : platform===options.verification?'verification':'partial';
        const account = state === 'login' ? null : { id: platform + (platform === options.switchAccount && count > 1 ? '-different' : '-own') };
        const names = { douyin: ['plays', 'likes', 'comments', 'shares', 'favorites'],
          xiaohongshu: ['noteViews', 'likes', 'comments', 'shares', 'favorites'],
          channels: ['plays', 'likes', 'comments', 'shares', 'favorites', 'forwards'],
          wechat: ['publishedViews', 'publishedShares', 'likes', 'wow'] }[platform];
        const metrics = platform === options.metadata ? {} : Object.fromEntries(names.map(name => [name, { value: 0 }]));
        if (platform === options.delayed && count === 1) delete metrics.plays;
        const capture = { type: 'capture', platform, taskId: url.searchParams.get('allin_task'), state, account,
          items: (count === 1 || (platform === options.delayed && count === 6)) && account ? [{ id: platform + '-work', title: '作品', metrics }] : [] };
        const sender = { tab: { id } };
        if (context.WorkbenchManaged.authorize(capture, sender)) {
          captured.push(capture);
          context.WorkbenchManaged.committed(capture, sender);
        }
        return { ok: true, state, drained: true };
      }
    },
    storage: { session: {
      get: async key => ({ [key]: session[key] }), set: async values => Object.assign(session, values),
      remove: async key => { delete session[key]; }
    } }
  };
  const context = vm.createContext({ chrome, URL, crypto: { randomUUID: () => 'task-' + ++taskId },
    Date: { now: () => now }, setTimeout: (callback, delay) => { now += delay; callback(); } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../edge/managed.js'), 'utf8'), context);
  return { context, tabs, captured, created, removed, updated,
    run: () => context.WorkbenchManaged.run({ pages, createTab: async url => {
      const platform=Object.keys(pages).find(key=>new URL(pages[key]).origin===new URL(url).origin);
      const tab = { id: nextId++, url, active: platform===options.frontmost, status: 'complete' };
      tabs.set(tab.id, tab); created.push(tab); return tab;
    } }) };
}

test('managed collection creates fresh background pages, confirms identity and metrics, and reclaims only its own pages', async () => {
  const h = harness();
  const result = await h.run();
  assert.equal(result.mode, 'managed');
  assert.equal(result.opened, 4);
  assert.equal(result.closed, 4);
  assert.equal(result.count, 0);
  assert.equal(h.tabs.size, 4);
  assert(result.reports.every(report => report.count === 1 && report.metricWorks === 1));
  assert(result.reports.every(report => report.completeMetricWorks === 1 && report.dataKind === 'metrics'));
  assert(h.captured.every(capture => capture.taskId && capture.account.id.endsWith('-own')));
  assert(h.created.every(tab => tab.active === false));
  assert(!JSON.stringify(result).includes('existing-session'));
  assert(h.captured.some(capture => capture.items[0]?.metrics.likes.value === 0));
});

test('collection waits for delayed play counts rather than stopping after the first interaction response', async () => {
  const h = harness({ delayed: 'channels' });
  const result = await h.run();
  const channel = result.reports.find(report => report.platform === 'channels');
  assert.equal(channel.completeMetricWorks, 1);
  assert.equal(channel.dataKind, 'metrics');
  assert.equal(h.captured.filter(capture => capture.platform === 'channels' && capture.items.length).length, 2);
  assert.equal(result.closed, 4);
});

test('opening a managed page keeps reading logged-in data and preserves the page without reporting a connection error', async () => {
  const h = harness({ takeover: 'channels' });
  const result = await h.run();
  const report = result.reports.find(report => report.platform === 'channels');
  assert.equal(report.error, '');
  assert.equal(report.state,'partial');assert.equal(report.count,1);assert.equal(report.completeMetricWorks,1);
  const page = h.created.find(tab => new URL(tab.url).hostname === 'channels.weixin.qq.com');
  assert(h.tabs.has(page.id));
  assert(!h.removed.includes(page.id));
  assert.equal(result.closed, 3);
});
test('an initially active logged-in page is not mistaken for a disconnected platform',async()=>{
 const h=harness({frontmost:'douyin'});const result=await h.run(),report=result.reports.find(r=>r.platform==='douyin');
 assert.equal(report.state,'partial');assert.equal(report.error,'');assert.equal(report.count,1);
 const page=h.created.find(t=>new URL(t.url).hostname==='creator.douyin.com');assert(h.tabs.has(page.id));
});
test('login, verification and incomplete-metric pages survive automatic cleanup',async()=>{
 const h=harness({wechatToken:false,wechatLogin:true,login:'xiaohongshu',verification:'douyin',metadata:'channels'});const result=await h.run();
 assert.equal(result.reports.find(r=>r.platform==='wechat').state,'login');assert.equal(result.reports.find(r=>r.platform==='douyin').state,'verification');
 assert.equal(result.closed,0);assert(h.created.every(t=>h.tabs.has(t.id)));assert.equal(h.updated.length,0);
});
test('an activated WeChat home page is retained without navigating it or declaring a login failure',async()=>{
 const h=harness({wechatToken:false,frontmost:'wechat'});const result=await h.run();const report=result.reports.find(r=>r.platform==='wechat');
 assert.equal(report.state,'waiting');assert.match(report.error,/已登录/);assert.equal(h.updated.length,0);
 const page=h.created.find(t=>new URL(t.url).hostname==='mp.weixin.qq.com');assert(h.tabs.has(page.id));
});

test('account changes are rejected and metadata-only updates remain explicit', async () => {
  const h = harness({ switchAccount: 'douyin', metadata: 'wechat' });
  const result = await h.run();
  assert.match(result.reports.find(report => report.platform === 'douyin').error, /账号发生变化/);
  assert(!h.captured.some(capture => capture.account?.id.endsWith('-different')));
  const wechat = result.reports.find(report => report.platform === 'wechat');
  assert.equal(wechat.dataKind, 'metadata-only');
  assert.equal(wechat.metricWorks, 0);
});

test('WeChat enters through its own home page when no authenticated source page exists', async () => {
  const h = harness({ wechatToken: false });
  const result = await h.run();
  assert.equal(result.reports.find(report => report.platform === 'wechat').count, 1);
  const wechat = h.created.find(tab => new URL(tab.url).hostname === 'mp.weixin.qq.com');
  assert(h.updated.includes(wechat.id));
  assert.equal(new URL(wechat.url).searchParams.get('token'), 'fresh-session');
  assert(!JSON.stringify(result).includes('fresh-session'));
});

test('login failures are reported and late captures cannot be written into a completed job', async () => {
  const h = harness({ login: 'xiaohongshu' });
  const result = await h.run();
  assert.equal(result.reports.find(report => report.platform === 'xiaohongshu').state, 'login');
  const old = h.captured.find(capture => capture.platform === 'channels');
  const tab = h.created.find(tab => new URL(tab.url).hostname === 'channels.weixin.qq.com');
  assert.equal(h.context.WorkbenchManaged.authorize(old, { tab: { id: tab.id } }), false);
  assert.equal(h.context.WorkbenchManaged.authorize({ platform: 'channels', taskId: '' }, { tab: { id: 3 } }), true);
});

test('content forwards the task ID and only reports a visible verification dialog', async () => {
  for (const visible of [false, true]) {
    let listener, capture;
    const context = vm.createContext({ URLSearchParams,
      location: new URL('https://creator.douyin.com/creator-micro/content/manage?allin_task=task-check'),
      document: { querySelectorAll: () => [{ getBoundingClientRect: () => ({ width: 300, height: 200 }) }] },
      getComputedStyle: () => ({ display: 'block', visibility: visible ? 'visible' : 'hidden', opacity: '1' }),
      window: { addEventListener() {}, postMessage() {} }, setTimeout() {},
      chrome: { runtime: {
        onMessage: { addListener(callback) { listener = callback; } },
        sendMessage: async message => { capture = message; return { ok: true }; }
      } }
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../edge/generated/content.js'), 'utf8'), context);
    const result = await new Promise(resolve => listener({ type: 'flush' }, {}, resolve));
    assert.equal(capture.taskId, 'task-check');
    assert.equal(result.state, visible ? 'verification' : 'waiting');
  }
});
