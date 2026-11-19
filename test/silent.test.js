const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const adapters = require('../edge/adapters');
const { validate } = require('../edge/silent');

function harness(responder) {
  const store = {};
  const calls = [], captures = [];
  const chrome = { storage: { session: {
    get: async key => ({ [key]: store[key] }), set: async data => Object.assign(store, data),
    remove: async key => { delete store[key]; }
  } } };
  const context = vm.createContext({ chrome, URL, Date, AbortSignal, WorkbenchAdapters: adapters,
    fetch: async (url, options) => {
      calls.push({ url, options });
      const result = await responder(url, options, calls.length);
      return { ok: true, status: 200, url, text: async () => JSON.stringify(result), ...result.response };
    } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../edge/silent.js'), 'utf8'), context);
  return { api: context.WorkbenchSilent, calls, captures, store, ingest: async data => { captures.push(data); } };
}

test('silent request learning accepts only platform read endpoints and strips unrelated headers', () => {
  const identity = 'https://creator.douyin.com/aweme/v1/creator/user/info/';
  const safe = validate('douyin', { url: identity, headers: { Cookie: 'secret', Authorization: 'secret', 'X-S': 'signature', Accept: 'application/json', 'X-WECHAT-KEY': 'session-key' } });
  assert.deepEqual(safe.headers, { 'x-s': 'signature', accept: 'application/json', 'x-wechat-key': 'session-key' });
  for (const url of ['http://creator.douyin.com/aweme/v1/creator/user/info/',
    'https://evil.example/aweme/v1/creator/user/info/', 'https://creator.douyin.com/aweme/v1/creator/item/delete/',
    identity + '?action=delete', 'https://creator.douyin.com@evil.example/aweme/v1/creator/user/info/']) {
    assert.equal(validate('douyin', { url }), null);
  }
  assert.equal(validate('douyin', { url: identity, method: 'DELETE' }), null);
  assert.equal(validate('channels', { url: 'https://channels.weixin.qq.com/micro/content/cgi-bin/mmfinderassistant-bin/post/post_list', method: 'POST', body: '{"action":"delete"}' }), null);
  assert.equal(validate('xiaohongshu', { url: 'https://creator.xiaohongshu.com/api/galaxy/v2/creator/note/user/posted' }).kind, 'works');
  assert.equal(validate('channels', { url: 'https://channels.weixin.qq.com/cgi-bin/mmfinderassistant-bin/auth/auth_data', method: 'POST', body: '{}' }).kind, 'identity');
});

test('silent collection verifies fresh identity before and after work reads and preserves real zero values', async () => {
  const identity = 'https://creator.douyin.com/aweme/v1/creator/user/info/';
  const works = 'https://creator.douyin.com/janus/douyin/creator/pc/work_list?count=12';
  const h = harness(url => url === identity ? { data: { sec_uid: 'own', nickname: '我的账号' } }
    : { list: [{ aweme_id: '123', desc: '零值作品', statistics: { play_count: 0, digg_count: 4 } }] });
  await h.api.remember('douyin', { url: works }, null);
  await h.api.remember('douyin', { url: identity }, { id: 'own' });
  const result = await h.api.collect('douyin', h.ingest);
  assert.equal(result.count, 1);
  assert.equal(h.calls.length, 3);
  assert(h.calls.every(call => call.options.credentials === 'include' && call.options.redirect === 'manual'));
  assert.equal(h.captures[0].account.id, 'own');
  assert.equal(h.captures[0].items[0].metrics.plays.value, 0);
  assert.equal(h.captures[0].items[0].metrics.comments, undefined);
  assert.equal(result.mode, 'silent');
});

test('WeChat article IDs can be read from the verified public article link without mixing missing counters with zero', () => {
  const result = adapters.extract('wechat', '/cgi-bin/appmsgpublish', { publish_list: [{
    title: '公众号文章', content_url: 'https://mp.weixin.qq.com/s?__biz=test&mid=123456&idx=2&sn=example', read_count: 0
  }] });
  assert.equal(result.items[0].id, '123456:2');
  assert.equal(result.items[0].metrics.publishedViews.value, 0);
  assert.equal(result.items[0].metrics.readUsers, undefined);
});

test('unknown WeChat routes are recorded only as names and are never replayed with their request data', async () => {
  const h = harness(() => { throw new Error('must not replay an unapproved route'); });
  assert.equal(await h.api.remember('wechat', { url: 'https://mp.weixin.qq.com/cgi-bin/unknown_stats?token=secret',
    method: 'POST', body: 'private-body', responseFields: ['stats.read_count', 'value=secret'] }, null), false);
  const observed = h.store['silent-observed:wechat'];
  assert.equal(observed[0].path, '/cgi-bin/unknown_stats');
  assert.deepEqual(Array.from(observed[0].fields), ['stats.read_count']);
  assert(!JSON.stringify(observed).includes('secret'));
  assert(!JSON.stringify(observed).includes('private-body'));
  assert.equal(h.store['silent-session:wechat'], undefined);
  await h.api.collect('wechat', h.ingest);
  assert.equal(h.calls.length, 0);
});

test('a metadata-only work list is not reported as an updated metrics collection', async () => {
  const h = harness(url => url.includes('/user/info') ? { sec_uid: 'own', nickname: '账号' }
    : { list: [{ aweme_id: '123', desc: '只有标题' }] });
  await h.api.remember('douyin', { url: 'https://creator.douyin.com/aweme/v1/creator/user/info/' }, { id: 'own' });
  await h.api.remember('douyin', { url: 'https://creator.douyin.com/janus/douyin/creator/pc/work_list' }, { id: 'own' });
  const result = await h.api.collect('douyin', h.ingest);
  assert.equal(result.count, 1);
  assert.equal(result.metricWorks, 0);
  assert.equal(result.dataKind, 'metadata-only');
  assert.equal(h.captures[0].dataKind, 'metadata-only');
});

test('silent collection saves nothing under a cached account when the current account changes', async () => {
  const h = harness(() => ({ data: { sec_uid: 'new-account', nickname: '新账号' } }));
  await h.api.remember('douyin', { url: 'https://creator.douyin.com/aweme/v1/creator/user/info/' }, { id: 'old-account' });
  const report = await h.api.collect('douyin', h.ingest);
  assert.equal(report.count, 0);
  assert.match(report.error, /账号切换/);
  assert(h.captures.every(capture => capture.account === null && !capture.items.length));
  assert.equal(h.store['silent-session:douyin'], undefined);
});

test('account changes during reads discard every unsaved work', async () => {
  let identityReads = 0;
  const h = harness(url => url.includes('/user/info') ? { data: { sec_uid: ++identityReads === 1 ? 'one' : 'two', nickname: '账号' } }
    : { list: [{ aweme_id: '123', desc: '不得串号', play_count: 1 }] });
  await h.api.remember('douyin', { url: 'https://creator.douyin.com/aweme/v1/creator/user/info/' }, { id: 'one' });
  await h.api.remember('douyin', { url: 'https://creator.douyin.com/janus/douyin/creator/pc/work_list' }, { id: 'one' });
  const report = await h.api.collect('douyin', h.ingest);
  assert.equal(report.count, 0);
  assert.match(report.error, /采集期间账号/);
  assert(h.captures.every(capture => !capture.items.length));
});

test('WeChat silent collector requests the JSON list and decodes both nested JSON strings', async () => {
  const payload = { base_resp: { ret: 0 }, publish_page: JSON.stringify({ publish_list: [{ publish_info: JSON.stringify({
    appmsgex: [{ appmsgid: '123456', itemidx: 1, title: '双层列表作品', read_count: 0, share_count: 3 }]
  }) }] }) };
  const h = harness(url => new URL(url).searchParams.get('f') === 'json' ? payload
    : { response: { text: async () => '<html>account bootstrap</html>' } });
  await h.api.remember('wechat', { url: 'https://mp.weixin.qq.com/cgi-bin/appmsgpublish?sub=list&token=session', format: 'html' }, { id: 'own' });
  const report = await h.api.collect('wechat', h.ingest, async () => ({ account: { id: 'own', name: '我的公众号' }, items: [] }));
  assert.equal(report.count, 1);
  assert.equal(h.calls.length, 3);
  assert.equal(new URL(h.calls[1].url).searchParams.get('f'), 'json');
  assert.equal(h.captures[0].items[0].id, '123456:1');
  assert.equal(h.captures[0].items[0].metrics.publishedViews.value, 0);
  assert.equal(h.captures[0].items[0].metrics.publishedShares.value, 3);
  assert.equal(h.captures[0].items[0].metrics.readCount, undefined);
});

test('video collector can read in an existing page without opening one when the background request is rejected', async () => {
  const identity = 'https://channels.weixin.qq.com/cgi-bin/mmfinderassistant-bin/auth/get_auth_info';
  const h = harness(url => url === identity ? { response: { ok: false, status: 401 } }
    : { objects: [{ objectId: '123456', desc: { description: '视频作品' }, stat: { view_count: 9 } }] });
  await h.api.remember('channels', { url: identity, method: 'POST', body: '{}' }, { id: 'own@finder' });
  await h.api.remember('channels', { url: 'https://channels.weixin.qq.com/micro/content/cgi-bin/mmfinderassistant-bin/post/post_list', method: 'POST', body: '{}' }, { id: 'own@finder' });
  let pageReads = 0;
  const report = await h.api.collect('channels', h.ingest, undefined, async () => {
    pageReads++;
    return { status: 200, ok: true, url: identity, text: JSON.stringify({ finderUserName: 'own@finder', nickname: '我的视频号' }) };
  });
  assert.equal(report.count, 1);
  assert.equal(pageReads, 2);
  assert.equal(report.diagnostics.transport, 'existing-page');
  assert.equal(h.captures[0].items[0].metrics.plays.value, 9);
});

test('one unavailable identity endpoint does not prevent a different verified identity endpoint from being used', async () => {
  const h = harness(url => url.includes('/get_auth_info') ? { response: { ok: false, status: 401 } }
    : url.includes('/auth_data') ? { finderUserName: 'own@finder', nickname: '账号' }
      : { objects: [{ objectId: '123', desc: { description: '作品' }, view_count: 0 }] });
  for (const route of ['auth/get_auth_info', 'auth/auth_data', 'post/post_list']) {
    await h.api.remember('channels', { url: 'https://channels.weixin.qq.com/cgi-bin/mmfinderassistant-bin/' + route, method: 'POST', body: '{}' }, { id: 'own@finder' });
  }
  assert.equal((await h.api.collect('channels', h.ingest)).count, 1);
  assert.equal(new URL(h.calls.at(-1).url).pathname.split('/').at(-1), 'auth_data');
});

test('unlearned sessions, expired login and platform verification give explicit results', async () => {
  for (const [response, expected] of [[{ status: 401, ok: false }, 'login'], [{ status: 403, ok: false }, 'verification'],
    [{ status: 302, ok: false }, 'login'], [{ type: 'opaqueredirect', status: 0 }, 'login']]) {
    const h = harness(() => ({ response }));
    await h.api.remember('douyin', { url: 'https://creator.douyin.com/aweme/v1/creator/user/info/' }, { id: 'one' });
    assert.equal((await h.api.collect('douyin', h.ingest)).state, expected);
    assert(h.captures.every(capture => !capture.items.length));
  }
  const h = harness(() => { throw new Error('must not call network before learning'); });
  assert.equal((await h.api.collect('wechat', h.ingest)).state, 'setup');
  assert.equal(h.calls.length, 0);
  assert.equal(h.captures[0].state, 'setup');
});

test('default sync uses managed native-page collection instead of replaying cached API requests', async () => {
  const event = { addListener() {} }, calls = [];
  const context = vm.createContext({ URL, importScripts() {},
    chrome: { tabs: { onActivated: event, onRemoved: event },
      runtime: { onMessage: event, onInstalled: event, onStartup: event }, alarms: { onAlarm: event },
      storage: { local: { get: async () => ({ token: 'test', profile: 'test' }) } } },
    WorkbenchManaged: { run: async ({ pages }) => { calls.push(...Object.keys(pages)); return { count: 0, opened: 4, mode: 'managed' }; } }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../edge/background.js'), 'utf8'), context);
  const result = await vm.runInContext('sync()', context);
  assert.equal(result.opened, 4);
  assert.equal(result.count, 0);
  assert.equal(result.mode, 'managed');
  assert.equal(calls.length, 4);
});

test('WeChat silent HTML parser reads inert bootstrap data and JSON without executing page scripts', () => {
  const scripts = [{ type: '', textContent: `window.wx = { commonData: {uin: "123", nick_name: "测试公众号"} }; window.shouldNeverRun(); var publish_page = '{"appmsgid":"456","appmsg_info":[{"idx":1,"title":"文章","read_count":0}]}';` }];
  const context = vm.createContext({ module: { exports: {} }, URL, WorkbenchAdapters: adapters });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../edge/parser.js'), 'utf8'), context);
  const html = () => '<html><body onload="shouldNeverRun()"><img src="https://example.invalid/not-loaded" onerror="shouldNeverRun()">'
    + scripts.map(script => '<script>' + script.textContent + '</script>').join('') + '</body></html>';
  const result = context.module.exports.parse(html(), 'https://mp.weixin.qq.com/cgi-bin/appmsgpublish?token=secret');
  assert.equal(result.account.id, '123');
  assert.equal(result.account.name, '测试公众号');
  assert.equal(result.items[0].id, '456:1');
  assert.equal(result.items[0].metrics.publishedViews.value, 0);
  assert.equal(result.address, '/cgi-bin/appmsgpublish');
  scripts[0].textContent = scripts[0].textContent.replace("var publish_page = '", "var publish_page = JSON.parse('").replace(/';$/, "');");
  assert.equal(context.module.exports.parse(html(), 'https://mp.weixin.qq.com/cgi-bin/appmsgpublish').items[0].id, '456:1');
});
