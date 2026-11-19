importScripts('metrics.js');
importScripts('adapters.js', 'managed.js');

const root = 'http://127.0.0.1:18765';
const managementPages = {
  douyin: 'https://creator.douyin.com/creator-micro/content/manage',
  xiaohongshu: 'https://creator.xiaohongshu.com/new/note-manager',
  channels: 'https://channels.weixin.qq.com/platform/post/list',
  wechat: 'https://mp.weixin.qq.com/cgi-bin/appmsgpublish?sub=list&begin=0&count=10'
};
const temporaryTabs = new Map();
const ownershipKey = tabId => 'temporary-management-tab:' + tabId;
chrome.tabs.onActivated.addListener(({ tabId }) => {
  if (temporaryTabs.has(tabId)) temporaryTabs.get(tabId).activated = true;
  chrome.storage.session.remove(ownershipKey(tabId)).catch(() => {});
});
chrome.tabs.onRemoved.addListener(tabId => {
  chrome.storage.session.remove(ownershipKey(tabId)).catch(() => {});
});
async function settings() {
  const data = await chrome.storage.local.get({ token: '', profile: '' });
  if (!data.profile) {
    data.profile = crypto.randomUUID();
    await chrome.storage.local.set({ profile: data.profile });
  }
  return data;
}
async function request(path, token, data) {
  if (!token) throw new Error('尚未输入工作台连接码');
  const response = await fetch(root + path, {
    method: data ? 'POST' : 'GET',
    ...(typeof AbortSignal !== 'undefined' ? { signal: AbortSignal.timeout(12000) } : {}),
    headers: { Authorization: 'Bearer ' + token, ...(data ? { 'Content-Type': 'application/json' } : {}),
      ...(path === '/api/connector' ? { 'X-Workbench-Scoped-History': '1',
        'X-Workbench-Version': chrome.runtime.getManifest?.()?.version || '', 'X-Workbench-Sync-Mode': 'managed' } : {}) },
    body: data ? JSON.stringify(data) : undefined
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '连接失败');
  return result;
}
function syncError(error) {
  return /no current window|no window with id|window.*closed/i.test(error.message || '')
    ? 'Edge 没有可用窗口，自动创建窗口未成功，请打开 Edge 后重试。' : error.message;
}
let syncWindow;
async function createManagementTab(url) {
  // A service worker may stay alive after the last Edge window closes.
  // Never rely on tabs.create's implicit "current window" in that state.
  async function windowId() {
    if (!chrome.windows) return undefined;
    syncWindow ??= (async () => {
      const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
      const existing = windows.filter(window => !window.incognito)
        .sort((a, b) => Number(b.focused) - Number(a.focused))[0];
      const target = existing || await chrome.windows.create({ url: 'about:blank', type: 'normal', focused: false, state: 'minimized' });
      if (!Number.isInteger(target?.id)) throw new Error('Edge 未能创建同步窗口，请打开 Edge 后重试。');
      return target.id;
    })().catch(error => { syncWindow = undefined; throw error; });
    return syncWindow;
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const id = await windowId();
      return await chrome.tabs.create({ url, active: false, ...(id === undefined ? {} : { windowId: id }) });
    } catch (error) {
      syncWindow = undefined;
      if (attempt || !/no current window|no window with id|window.*closed/i.test(error.message || '')) throw error;
    }
  }
}
let activeSync;
function sync() {
  if (activeHistory) return Promise.resolve({ historyRunning: true, count: 0, opened: 0, closed: 0, reports: [] });
  activeSync ??= WorkbenchManaged.run({ pages: managementPages, createTab: createManagementTab }).finally(() => { activeSync = undefined; });
  return activeSync;
}
let activeHistory;
async function collectHistory(platform, address, reportProgress, year) {
  const seen = new Set();
  let total = null, accountId = '', pages = 0, tab;
  const inYear = new Set();
  let pastYearPages = 0;
  const report = (state, error = '') => ({ platform, accountId, pages, total: year ? null : total,
    collected: year ? inYear.size : seen.size, state, error });
  const ownership = { activated: false };
  const expectedPage = new URL(address);
  const ownPage = url => url?.origin === expectedPage.origin && url.pathname === expectedPage.pathname;
  async function readPage() {
    let latest;
    const tries = platform === 'douyin' ? 48 : 24;
    for (let attempt = 0; attempt < tries; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 650));
      const current = await chrome.tabs.get(tab.id);
      if (ownership.activated || current.active) throw new Error('管理页已由用户接管');
      const url = current.url && new URL(current.url);
      if (url && !ownPage(url)) {
        if (current.status === 'loading') continue;
        throw new Error('管理页已跳转，请检查平台登录状态');
      }
      try { latest = await chrome.tabs.sendMessage(tab.id, { type: 'history-page', year }, { frameId: 0 }); }
      catch { continue; }
      if (latest && (!latest.ok || ['login', 'verification'].includes(latest.state))) return latest;
      if (latest?.saved && latest.drained && (latest.ids.some(id => !seen.has(id))
        || (pages === 0 && latest.total === 0))) return latest;
      if (platform === 'douyin' && pages && latest?.accountId === accountId && !latest.ended) {
        const scroll = await chrome.tabs.sendMessage(tab.id, { type: 'history-page', move: true, accountId, year }, { frameId: 0 }).catch(() => null);
        if (scroll?.ok === false) return scroll;
      }
    }
    throw new Error(pages ? (platform === 'douyin' ? '持续滚动后未取得新作品' : '翻页后没有取得新作品') : '未读到账号或首批作品');
  }
  try {
    if (platform === 'wechat') {
      const open = await chrome.tabs.query({});
      const source = open.map(entry => {
        try { return new URL(entry.url); } catch { return null; }
      }).find(url => url?.origin === expectedPage.origin && url.searchParams.has('token')
        && /^\/(?:cgi-bin|misc)\//.test(url.pathname));
      if (source) {
        expectedPage.searchParams.set('token', source.searchParams.get('token'));
        if (source.searchParams.has('lang')) expectedPage.searchParams.set('lang', source.searchParams.get('lang'));
      }
    }
    tab = await createManagementTab(expectedPage.href);
    temporaryTabs.set(tab.id, ownership);
    for (let step = 0; step < 1000; step++) {
      const page = await readPage();
      if (!page.ok || ['login', 'verification'].includes(page.state)) {
        return report('partial', page.error || (page.state === 'login' ? '需要登录' : '等待平台验证'));
      }
      if (accountId && accountId !== page.accountId) return report('partial', '翻页期间账号发生变化');
      accountId = page.accountId;
      if (Number.isSafeInteger(page.total) && page.total >= 0) total = page.total;
      const fresh = page.ids.filter(id => !seen.has(id));
      for (const id of fresh) {
        seen.add(id);
        const date = page.dates?.[id];
        if (year && date && new Date(new Date(date).getTime() + 28800000).getUTCFullYear() === year) inYear.add(id);
      }
      pages++;
      if (year) {
        const allOlder = fresh.length && fresh.every(id => {
          const date = page.dates?.[id];
          return date && new Date(new Date(date).getTime() + 28800000).getUTCFullYear() < year;
        });
        pastYearPages = allOlder ? pastYearPages + 1 : 0;
        if (pastYearPages >= 2 || page.ended) {
          return report('unverified', '已到年度边界或列表末页，后台未提供年度总数');
        }
      }
      if (!year && total !== null && seen.size === total && (page.ended || !page.hasNext)) {
        const current = await chrome.tabs.get(tab.id).catch(() => null);
        if (current?.url && !current.active && !ownership.activated && !current.pendingUrl && ownPage(new URL(current.url))) {
          await chrome.tabs.remove(tab.id).catch(() => {});
        }
        return report('complete');
      }
      if (page.ended) return report(total === null ? 'unverified' : 'partial', total === null ? '后台未提供可核对的总数' : '已到末页，数量与后台不一致');
      await reportProgress(report('running'));
      let next;
      for (let attempt = 0; attempt < 4; attempt++) {
        const current = await chrome.tabs.get(tab.id);
        if (ownership.activated || current.active || !current.url || !ownPage(new URL(current.url))) {
          return report('partial', '管理页已切换');
        }
        next = await chrome.tabs.sendMessage(tab.id, { type: 'history-page', move: true, accountId, year }, { frameId: 0 });
        if (next?.moved || next?.scrolling || next?.ok === false) break;
        await new Promise(resolve => setTimeout(resolve, 450));
      }
      if (!next?.moved && !next?.scrolling) return report('partial',
        next?.error || (platform === 'douyin' ? '没有找到可滚动的作品列表' : '找不到可用的下一页或加载更多入口'));
    }
    return report('partial', '达到本次翻页上限');
  } catch (error) {
    const message = String(error.message).replace(/([?&](?:token|lang)=)[^&\s]+/gi, '$1…');
    return report('partial', message);
  } finally {
    if (tab?.id) temporaryTabs.delete(tab.id);
  }
}
function syncHistory(token, revision, options) {
  activeHistory ??= (async () => {
    if (activeSync) await activeSync.catch(() => {});
    const report = result => request('/api/history-report', token, { ...result, revision });
    const sources = options?.year ? [['douyin', managementPages.douyin]] : Object.entries(managementPages);
    await Promise.all(sources.map(async ([platform, address]) => {
      await report({ platform, state: 'running', collected: 0, pages: 0, total: null });
      await report(await collectHistory(platform, address, report, options?.year));
    }));
  })().finally(() => { activeHistory = undefined; });
  return activeHistory;
}
let inProgress = false;
async function reportedSync(token, revision) {
  const report = data => request('/api/sync-report', token, { revision, reports: [], ...data }).catch(() => {});
  await report({});
  try {
    const result = await sync();
    await report({ reports: result.reports || [], mode: result.mode || '', opened: result.opened || 0,
      closed: result.closed || 0, refreshed: result.count || 0 });
    return result;
  } catch (error) {
    await report({ error: syncError(error) });
    throw error;
  }
}
async function check() {
  if (inProgress) return;
  inProgress = true;
  try {
    const { token } = await settings();
    const { revision } = await request('/api/connector', token);
    const { seen } = await chrome.storage.local.get({ seen: 0 });
    if (revision && revision !== seen) {
      await reportedSync(token, revision);
      await chrome.storage.local.set({ seen: revision });
    }
  } catch {} finally { inProgress = false; }
}
async function alarm() {
  if (!await chrome.alarms.get('workbench')) await chrome.alarms.create('workbench', { periodInMinutes: 1 });
  await check();
}
chrome.runtime.onInstalled.addListener(alarm);
chrome.runtime.onStartup.addListener(alarm);
chrome.alarms.onAlarm.addListener(event => { if (event.name === 'workbench') check(); });

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type === 'worker-health') return false;
  if (message.target === 'silent-parser') return false;
  (async () => {
    const { token, profile } = await settings();
    if (message.type === 'capture' || message.type === 'learn-read-request') {
      const host = WorkbenchPlatforms[message.platform]?.host;
      const source = 'https://' + host;
      if (!host || sender.frameId !== 0 || !sender.url?.startsWith(source + '/')
        || (sender.origin && sender.origin !== source)) throw new Error('采集来源无效');
      if (message.type === 'learn-read-request') return { learned: false };
      if (!WorkbenchManaged.authorize(message, sender)) return { ignored: true };
      const result = await request('/api/ingest', token, {
        platform: message.platform, profile, account: message.account, items: message.items, state: message.state,
        dataKind: message.dataKind, taskId: message.taskId
      });
      WorkbenchManaged.committed(message, sender);
      return result;
    }
    if (sender.url !== chrome.runtime.getURL('popup.html')) throw new Error('操作来源无效');
    if (message.type === 'ping' || message.type === 'sync') {
      const connection = await request('/api/connector', token);
      return message.type === 'sync' ? reportedSync(token, connection.revision) : connection;
    }
    throw new Error('未知操作');
  })().then(result => respond({ ok: true, ...result }), error => respond({ ok: false, error: error.message }));
  return true;
});

// Chrome may recreate the worker without firing onInstalled or onStartup.
// Restore the alarm and check pending requests whenever this script starts.
alarm().catch(() => {});
