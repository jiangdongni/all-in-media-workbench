const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { extract, wechatPublished, visibleCovers } = require('../edge/adapters');
const { start } = require('../desktop/server');

test('Douyin can continue scrolling even when publication dates are split or unavailable', async () => {
  let handleMessage, emitPage;
  const captured = [];
  const root = { scrollTop: 0, clientHeight: 400, scrollHeight: 2000 };
  const location = new URL('https://creator.douyin.com/creator-micro/content/manage');
  const window = { addEventListener: (_name, handler) => { emitPage = handler; }, postMessage() {} };
  const context = vm.createContext({
    window, location, URLSearchParams, setTimeout() {}, clearTimeout() {},
    document: { body: {}, scrollingElement: root, querySelector: () => null, querySelectorAll: () => [] },
    chrome: { runtime: {
      onMessage: { addListener: handler => { handleMessage = handler; } },
      sendMessage: async message => { captured.push(...message.items); return { ok: true }; }
    } }
  });
  const content = path.join(__dirname, '../edge/generated/content.js');
  vm.runInContext(fs.readFileSync(content, 'utf8'), context);
  emitPage({ origin: location.origin, source: window, data: { source: 'creator-workbench', result: {
    account: { id: 'creator' }, items: [{ id: 'new', publishedAt: '2026-01-01T00:00:00Z' },
      { id: 'old', publishedAt: '2025-01-01T00:00:00Z' }]
  } } });
  const response = await new Promise(resolve =>
    handleMessage({ type: 'history-page', move: true, year: 2026, accountId: 'creator' }, {}, resolve));
  assert.equal(response.moved, true);
  assert.ok(root.scrollTop > 0);
  assert.deepEqual(captured.map(item => item.id), ['new']);
});

test('history collection deduplicates pages and only confirms a matching end count', async () => {
  const url = 'https://channels.weixin.qq.com/platform/post/list';
  async function run(total) {
    let index = 0, closed = 0;
    const tab = { id: 1, url, status: 'complete', active: false };
    const event = { addListener() {} };
    const context = vm.createContext({
      URL, importScripts() {}, setTimeout: callback => callback(),
      chrome: {
        tabs: {
          onActivated: event, onRemoved: event,
          create: async () => tab, get: async () => tab,
          remove: async () => { closed++; },
          sendMessage: async (_id, message) => {
            if (message.move) { index++; return { moved: true }; }
            return { ok: true, saved: true, drained: true, accountId: 'test', total,
              ids: index ? ['b', 'c'] : ['a', 'b'], hasNext: !index, ended: Boolean(index) };
          }
        },
        runtime: { onInstalled: event, onStartup: event, onMessage: event },
        alarms: { onAlarm: event }
      },
      address: url, total, progress: async () => {}
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../edge/background.js'), 'utf8'), context);
    const report = await vm.runInContext('collectHistory("channels", address, progress)', context);
    return { report, closed };
  }
  const match = await run(3);
  assert.equal(match.report.collected, 3);
  assert.equal(match.report.pages, 2);
  assert.equal(match.report.state, 'complete');
  assert.equal(match.closed, 1);
  const mismatch = await run(4);
  assert.equal(mismatch.report.collected, 3);
  assert.equal(mismatch.report.state, 'partial');
  assert.equal(mismatch.closed, 0);
});

test('visible video covers match an unambiguous work and skip avatar-sized images', () => {
  const cover = { currentSrc: 'https://mmbiz.qpic.cn/video-cover', style: {},
    getBoundingClientRect: () => ({ width: 100, height: 70 }) };
  const avatar = { currentSrc: 'https://mmbiz.qpic.cn/profile', style: {},
    getBoundingClientRect: () => ({ width: 20, height: 20 }) };
  const card = {
    querySelector: () => ({ textContent: '测试视频' }),
    querySelectorAll: () => [cover, avatar]
  };
  const doc = { querySelectorAll: selector => selector === '.post-feed-item' ? [card] : [] };
  const work = { id: 'video-a', title: '测试视频' };
  assert.deepEqual(visibleCovers('channels', doc, [work]), [{ id: work.id, coverUrl: cover.currentSrc }]);
  assert.deepEqual(visibleCovers('channels', doc, [work, { ...work, id: 'video-b' }]), []);
});

test('video works keep a nested play count separate from forwarding', () => {
  const item = extract('channels', '/micro/content/cgi-bin/mmfinderassistant-bin/post/post_list', {
    objectId: 'sample', title: '测试作品', stat: { view_count: 13000, forwardCount: 573 }
  }).items[0];
  assert.equal(item.metrics.plays.value, 13000);
  assert.equal(item.metrics.plays.sourceField, 'view_count');
  assert.equal(item.metrics.forwards.value, 573);
  assert.equal(item.metrics.shares, undefined);
  const withShare = extract('channels', '/micro/content/cgi-bin/mmfinderassistant-bin/post/post_list', {
    objectId: 'sample', title: '测试作品', stat: { forwardCount: 573, forwardAggregationCount: 620 }
  }).items[0];
  assert.equal(withShare.metrics.shares.value, 620);
  assert.equal(withShare.metrics.forwards.value, 573);
});

test('Xiaohongshu posted-note records use id and display_title', () => {
  const note = { id: 'abc123def456abc123def456', display_title: '测试笔记', likes: 0, comments_count: 3,
    cover: { url_list: ['http://example.com/insecure.png', 'https://example.com/note.png'] },
    view_count: 13, time: '2026-11-12 16:57' };
  const result = extract('xiaohongshu', '/api/galaxy/v2/creator/note/user/posted', { data: { notes: [note] } });
  assert.equal(result.items[0].id, note.id);
  assert.equal(result.items[0].title, note.display_title);
  assert.equal(result.items[0].coverUrl, 'https://example.com/note.png');
  assert.equal(result.items[0].metrics.likes.value, 0);
  assert.equal(result.items[0].metrics.comments.value, 3);
  assert.equal(result.items[0].metrics.noteViews.value, 13);
  assert.equal(result.items[0].metrics.reads, undefined);
  assert.equal(result.items[0].publishedAt, '2026-11-12T08:57:00.000Z');
  assert.equal(extract('xiaohongshu', '/api/galaxy/creator/datacenter/note/base', note), null);
});

test('Douyin reads creator IDs from its verified account endpoint', () => {
  const route = '/aweme/v1/creator/user/info/';
  assert.deepEqual(extract('douyin', route, { data: { secret_id: 'creator-123', user_name: '测试创作者' } }).account,
    { id: 'creator-123', name: '测试创作者' });
  assert.deepEqual(extract('douyin', route, { data: { sec_uid: 'invalid id', creatorId: 'creator-456' } }).account,
    { id: 'creator-456', name: 'creator-456' });
});

test('video identity keeps the platform finder suffix', () => {
  const route = '/cgi-bin/mmfinderassistant-bin/auth/get_auth_info';
  const finder = 'v2_' + 'a'.repeat(76) + '@finder';
  const result = extract('channels', route, {
    data: { finderUserId: '123', finder: { username: finder, nickname: '测试视频号' } }
  });
  assert.deepEqual(result.account, { id: finder, name: '测试视频号' });
  assert.deepEqual(extract('channels', route, {
    auth: { finderUserName: finder, userName: finder },
    profile: { finderUserName: finder, userName: finder, finderNickName: '真实昵称' }
  }).account, { id: finder, name: '真实昵称' });
  assert.equal(extract('channels', route, { username: 'external@example.com' }), null);
});

test('the video list bridge relays nested work data from a same-origin frame', async () => {
  const events = [];
  const location = new URL('https://channels.weixin.qq.com/platform/post/list');
  const window = {
    top: { postMessage: (message, origin) => events.push({ message, origin }) },
    addEventListener() {},
    fetch: async () => ({
      url: location.origin + '/cgi-bin/mmfinderassistant-bin/post/post_list',
      ok: true, headers: { get: () => 'application/json' },
      clone: () => ({ json: async () => ({ id: 'export/abcdefghijklmnopqrst', desc: { description: '测试作品' } }) })
    })
  };
  const context = vm.createContext({ URL, location, window, XMLHttpRequest: class {} });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../edge/generated/bridge.js'), 'utf8'), context);
  await window.fetch();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(events[0].origin, location.origin);
  assert.equal(events[0].message.result.items[0].title, '测试作品');
  assert.equal(events[0].message.result.items[0].id, 'export/abcdefghijklmnopqrst');
});

test('page modules load with a CommonJS shim and recognize WeChat commonData', () => {
  const messages = [];
  const location = new URL('https://mp.weixin.qq.com/cgi-bin/appmsgpublish');
  const window = {
    wx: { commonData: { data: { uin: '1234567890', nick_name: '测试公众号' } } },
    addEventListener() {},
    postMessage: message => messages.push(message)
  };
  const context = vm.createContext({
    location, window, module: { exports: {} },
    document: { addEventListener() {} },
    XMLHttpRequest: class {}
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../edge/generated/bridge.js'), 'utf8'), context);
  assert.equal(messages[0].result.account.id, '1234567890');
  assert.equal(messages[0].result.account.name, '测试公众号');
});

test('packaged isolated script registers without any globals from other files', () => {
  let listener;
  const context = vm.createContext({
    location: new URL('https://mp.weixin.qq.com/cgi-bin/appmsgpublish'), URLSearchParams,
    window: { addEventListener() {}, postMessage() {} },
    document: { addEventListener() {} },
    chrome: { runtime: { onMessage: { addListener: callback => { listener = callback; } } } },
    setTimeout() {}
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../edge/generated/content.js'), 'utf8'), context);
  assert.equal(typeof listener, 'function');
  assert.equal(context.WorkbenchPlatforms, undefined);
});

test('four adapters keep platform metrics and distinguish missing fields from zero', () => {
  const examples = [
    ['douyin', '/janus/douyin/creator/pc/work_list', { aweme_id: '123', desc: '作品', stats: { digg_count: 0, collect_count: 9 } }, 'likes', 'favorites'],
    ['xiaohongshu', '/api/galaxy/v2/creator/note/user/posted', { note_id: '123', title: '笔记', exposure_count: 0, read_count: 9 }, 'impressions', 'reads'],
    ['channels', '/cgi-bin/mmfinderassistant-bin/post/post_list', { objectId: '123', title: '视频', recommendCount: 0, forwardCount: 9 }, 'recommendations', 'forwards'],
    ['wechat', '/misc/appmsganalysis', { appmsgid: '123', idx: 2, int_page_read_count: 0, int_page_read_user: 9 }, 'readCount', 'readUsers']
  ];
  for (const [platform, route, row, zero, nine] of examples) {
    const result = extract(platform, route, { data: { items: [row] } }).items[0];
    assert.equal(result.metrics[zero].value, 0);
    assert.equal(result.metrics[nine].value, 9);
    assert.equal(result.metrics.shares, undefined);
    assert.equal(result.id, platform === 'wechat' ? '123:2' : '123');
  }
  const daily = extract('wechat', '/misc/appmsganalysis', {
    msgid: '123', idx: 2, ref_date: '20261115', like_count: 2, wow_count: 3, comment_num: 0
  }).items[0].metrics;
  assert.equal(daily.wow.scope, 'daily');
  assert.equal(daily.wow.date, '2026-11-15');
  assert.equal(daily.likes.value, 2);
  assert.equal(daily.messages.value, 0);
  assert.equal(extract('wechat', '/cgi-bin/appmsg', { msgid: '123', read_count: 5 }), null);
});

test('WeChat published rows separate the six visible counters and omit disabled messages', () => {
  const fields = {
    'a.weui-desktop-mass-appmsg__title': { href: 'https://mp.weixin.qq.com/s/example', textContent: '示例' },
    'a.appmsg-underline[href]': { href: 'https://mp.weixin.qq.com/cgi-bin/mpunderline?appmsg_id=123&item_idx=2&send_time=1794450618' }
  };
  const values = { view: '1,250', like: '10', share: '5', haokan: '3', comment: '开启留言', underline: '0' };
  for (const [name, textContent] of Object.entries(values)) {
    fields['.appmsg-' + name + ' .weui-desktop-mass-media__data__inner'] = { textContent };
  }
  const [item] = wechatPublished({ querySelectorAll: () => [{ querySelector: key => fields[key] }] });
  assert.equal(item.id, '123:2');
  assert.equal(item.metrics.publishedViews.value, 1250);
  assert.equal(item.metrics.publishedShares.value, 5);
  assert.equal(item.metrics.wow.value, 3);
  assert.equal(item.metrics.underlines.value, 0);
  assert.equal(item.metrics.messages, undefined);
  assert.equal(item.metrics.readUsers, undefined);
});

test('loopback ingestion, account isolation, partial updates, daily observations and restart', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-workbench-test-'));
  let { server, url } = await start(directory, 0);
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const token = (await (await fetch(url + 'api/pairing')).json()).token;
  const origin = new URL(url).origin;
  const requested = await fetch(url + 'api/sync', { method: 'POST', headers: { Origin: origin } });
  assert.equal(requested.status, 202);
  const auth = { Authorization: 'Bearer ' + token };
  assert.equal((await fetch(url + 'api/connector')).status, 401);
  assert.equal((await fetch(url + 'api/pairing', { headers: { Origin: 'https://example.com' } })).status, 403);
  assert.equal((await (await fetch(url + 'api/connector', { headers: auth })).json()).revision, (await requested.json()).revision);
  async function send(platform, id, items, state = 'partial') {
    const response = await fetch(url + 'api/ingest', {
      method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform, profile: 'edge-a', account: id ? { id } : null, state, items })
    });
    assert.equal(response.status, 200);
  }
  const metric = value => ({ value, scope: 'cumulative' });
  const rename = fs.promises.rename.bind(fs.promises);
  let retries = 0;
  t.mock.method(fs.promises, 'rename', async (...args) => {
    if (retries++ < 2) throw Object.assign(new Error('test Windows file lock'), { code: 'EPERM' });
    return rename(...args);
  });
  await send('wechat', 'a', [{ id: 'one', coverUrl: 'https://example.com/cover.png',
    metrics: { readCount: metric(8), readUsers: metric(0) } }, { id: 'two' }]);
  assert.equal(retries, 3);
  await send('wechat', 'a', [{ id: 'one', metrics: { readCount: metric(6) } }]);
  await send('wechat', 'a', [{ id: 'one', metrics: { readCount: { value: 3, scope: 'daily', date: '2026-11-15' } } }]);
  await Promise.all([
    send('wechat', 'b', [{ id: 'one', metrics: { readCount: metric(12) } }]),
    send('channels', 'a', [{ id: 'one', metrics: { plays: metric(17) } }])
  ]);
  await send('wechat', null, [], 'login');
  await new Promise(resolve => server.close(resolve));
  ({ server, url } = await start(directory, 0));
  const info = await (await fetch(url + 'api/dashboard')).json();
  assert.equal(info.accounts.length, 3);
  const account = info.accounts.find(account => account.key === 'wechat:a');
  assert.equal(Object.keys(account.items).length, 2);
  const first = account.items['id:one'];
  assert.equal(first.metrics.readCount.value, 6);
  assert.equal(first.coverUrl, 'https://example.com/cover.png');
  assert.equal(first.metrics.readUsers.value, 0);
  assert.equal(first.metrics.likes, undefined);
  assert.equal(first.daily['2026-11-15'].readCount.value, 3);
  assert.equal(Object.values(first.snapshots)[0].readCount.value, 6);
  assert.equal(info.status.find(status => status.platform === 'wechat').state, 'login');
});
