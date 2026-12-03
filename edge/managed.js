(function () {
  const jobs = new Map();
  const key = id => 'managed-task:' + id;
  const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
  const isMetric = item => Object.values(item.metrics || {}).some(metric => Number.isFinite(metric?.value));
  const coreMetrics = {
    douyin: ['plays', 'likes', 'comments', 'shares', 'favorites'],
    xiaohongshu: ['noteViews', 'likes', 'comments', 'shares', 'favorites'],
    channels: ['plays', 'likes', 'comments', 'shares', 'favorites', 'forwards'],
    wechat: ['publishedViews', 'publishedShares', 'likes', 'wow']
  };
  const completeMetrics = job => [...job.ids].filter(id => coreMetrics[job.platform]
    .every(field => job.fields.get(id)?.has(field))).length;

  chrome.tabs.onActivated.addListener(({ tabId }) => {
    const job = jobs.get(tabId);
    if (job) job.takenOver = true;
  });
  chrome.tabs.onRemoved.addListener(tabId => {
    const job = jobs.get(tabId);
    if (job) job.removed = true;
  });

  function authorize(message, sender) {
    const job = jobs.get(sender.tab?.id);
    if (!job) return !message.taskId;
    if (message.taskId !== job.id || message.platform !== job.platform || job.error || job.removed) return false;
    if (message.account?.id) {
      if (job.accountId && job.accountId !== message.account.id) {
        job.error = '采集期间账号发生变化，已停止本轮采集';
        return false;
      }
      job.accountId = message.account.id;
    }
    return true;
  }
  function committed(message, sender) {
    const job = jobs.get(sender.tab?.id);
    if (!job || message.taskId !== job.id) return;
    job.state = message.state;
    for (const item of message.items || []) {
      job.ids.add(item.id);
      if (isMetric(item)) job.metrics.add(item.id);
      const fields = job.fields.get(item.id) || new Set();
      for (const [name, metric] of Object.entries(item.metrics || {})) if (Number.isFinite(metric?.value)) fields.add(name);
      job.fields.set(item.id, fields);
    }
    if (message.items?.length) job.lastWrite = Date.now();
  }
  async function run({ pages, createTab }) {
    let opened = 0, closed = 0;
    const sources = await chrome.tabs.query({});
    const reports = await Promise.all(Object.entries(pages).map(async ([platform, address]) => {
      const destination = new URL(address);
      const job = { id: crypto.randomUUID(), platform, accountId: '', ids: new Set(), metrics: new Set(), fields: new Map(), lastWrite: 0,
        startedAt: Date.now(), takenOver: false, removed: false, error: '', state: 'waiting' };
      let tab;
      const report = (state, error = '') => {job.resultState=state;job.resultError=error;return ({ platform, state, account: Boolean(job.accountId), count: job.ids.size,
        metricWorks: job.metrics.size, completeMetricWorks: completeMetrics(job),
        dataKind: job.ids.size && !job.metrics.size ? 'metadata-only' : completeMetrics(job) < job.ids.size ? 'partial-metrics' : 'metrics',
        error, mode: 'managed' });};
      async function ownTab() {
        if (job.removed) throw new Error('后台采集页已关闭');
        const current = await chrome.tabs.get(tab.id);
        if (!current) throw new Error('后台采集页已关闭');
        // Activation only transfers control of navigation/closing. Reading this
        // page and accepting its verified account data remain safe.
        if(current.active)job.takenOver=true;
        if (job.error) throw new Error(job.error);
        return current;
      }
      function taskUrl(url) {
        const target = new URL(url);
        target.searchParams.set('allin_task', job.id);
        return target.href;
      }
      try {
        if (chrome.permissions && !await chrome.permissions.contains({ origins: [destination.origin + '/*'] })) {
          return report('unreachable', '连接器尚无此平台的站点访问权限，请在数据接入中检查');
        }
        if (platform === 'wechat') {
          const source = sources.map(tab => { try { return new URL(tab.url || ''); } catch { return null; } })
            .find(url => url?.origin === destination.origin && /^\/cgi-bin\/(?:home|appmsgpublish)$/.test(url.pathname) && url.searchParams.get('token'));
          if (source) destination.searchParams.set('token', source.searchParams.get('token'));
        }
        const entry = platform === 'wechat' && !destination.searchParams.has('token') ? destination.origin + '/' : destination.href;
        tab = await createTab(taskUrl(entry));
        opened++;
        jobs.set(tab.id, job);
        await chrome.storage.session.set({ [key(tab.id)]: { id: job.id, platform } });

        if (platform === 'wechat' && !destination.searchParams.has('token')) {
          let loginStable=0;
          for (let attempt = 0; attempt < 30; attempt++) {
            await pause(500);
            const current = await ownTab();
            const url = new URL(current.url || current.pendingUrl || entry);
            if (url.origin !== destination.origin) return report('login', '公众号需要重新登录，请从数据接入打开后台处理');
            if (url.searchParams.get('token')) {
              if(job.takenOver || current.active)return report('waiting','公众号已登录，页面已保留；请进入发表记录后重新同步');
              destination.searchParams.set('token', url.searchParams.get('token'));
              destination.searchParams.set('lang', 'zh_CN');
              await chrome.tabs.update(tab.id, { url: taskUrl(destination.href), active: false });
              break;
            }
            loginStable=current.status==='complete'&&!current.pendingUrl&&url.pathname==='/'?loginStable+1:0;
            if(loginStable>=4)return report('login','公众号需要重新登录，已保留登录页面；完成登录后重新同步');
          }
        }

        let last, stable = 0, previous = '', metadataAt = 0;
        for (let attempt = 0; attempt < 100; attempt++) {
          await pause(650);
          const current = await ownTab();
          if (current.status === 'loading' || current.pendingUrl) continue;
          const url = new URL(current.url || entry);
          if (url.origin !== destination.origin || /\/login(?:[/?]|$)/i.test(url.pathname)) {
            return report('login', '需要登录平台后台，请从数据接入打开后台处理');
          }
          try { last = await chrome.tabs.sendMessage(tab.id, { type: 'flush' }, { frameId: 0 }); }
          catch { continue; }
          if (last?.state === 'login') return report('login', '需要登录平台后台，请从数据接入打开后台处理');
          if (last?.state === 'verification') return report('verification', '等待平台验证，请从数据接入打开后台处理');
          if (last?.ok === false) return report('unreachable', last.error || '后台数据保存失败');
          if (!job.accountId) continue;
          if (job.ids.size && !metadataAt) metadataAt = Date.now();
          const fingerprint = job.ids.size + ':' + job.metrics.size + ':' + job.lastWrite;
          stable = fingerprint === previous ? stable + 1 : 0;
          previous = fingerprint;
          const emptyComplete = last?.state === 'synced' && !job.ids.size;
          const metricsReady = (job.ids.size > 0 && completeMetrics(job) === job.ids.size) || emptyComplete;
          const metadataTimeout = metadataAt && Date.now() - metadataAt >= 25000;
          if (last?.drained && stable >= 4 && (metricsReady || metadataTimeout)) {
            return report(emptyComplete ? 'synced' : 'partial');
          }
        }
        return report('waiting', job.accountId ? '已识别账号，作品或指标尚未读全，请稍后重试' : '后台未完成账号识别，请从数据接入检查登录状态');
      } catch (error) {
        // Never put a session URL/token in a result or log.
        const text = String(error.message || error);
        return report('unreachable', /接管|已关闭|账号发生变化/.test(text) ? text : '后台采集未完成，请检查连接器及平台状态');
      } finally {
        if (tab?.id) {
          // Reclaim our inactive page on completion or failure. Never touch a
          // user tab or a page the user has activated or navigated away from.
          const successful=['partial','synced'].includes(job.resultState)&&!job.resultError&&Boolean(job.accountId)
            && (job.resultState==='synced'&&!job.ids.size || job.ids.size>0&&completeMetrics(job)===job.ids.size);
          if (successful && !job.takenOver && !job.removed) {
            try {
              const saved = await chrome.storage.session.get(key(tab.id));
              const current = await chrome.tabs.get(tab.id);
              const url = current?.url && new URL(current.url);
              if (saved[key(tab.id)]?.id === job.id && !job.takenOver && !current.active && !current.pendingUrl
                && url?.origin === destination.origin && (url.pathname === destination.pathname
                  || /^\/(?:login\/?|cgi-bin\/home)?$/.test(url.pathname))) {
                await chrome.tabs.remove(tab.id);
                closed++;
              }
            } catch {}
          }
          jobs.delete(tab.id);
          await chrome.storage.session.remove(key(tab.id)).catch(() => {});
        }
      }
    }));
    return { count: 0, opened, closed, reports, mode: 'managed' };
  }
  globalThis.WorkbenchManaged = { run, authorize, committed };
})();
