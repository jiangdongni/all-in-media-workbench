const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const platforms = require('../edge/metrics');
const { handleMcp } = require('./mcp');
const { createReviewService } = require('./ai-review');
const { createCompetitorService } = require('./competitors');
const { createShareService } = require('./share');
const { intervals, settings: scheduleSettings, createScheduler } = require('./scheduler');

const host = '127.0.0.1';
const assets = {
  '/': ['index.html', 'text/html'], '/style.css': ['style.css', 'text/css'],
  '/app.js': ['app.js', 'text/javascript'], '/theme.js': ['theme.js', 'text/javascript'], '/ai.js': ['ai.js', 'text/javascript'],
  '/ai-report-text.js': ['ai-report-text.js', 'text/javascript'], '/competitors.js':['competitors.js','text/javascript']
};
for (const [platform, extension] of Object.entries({ douyin: 'ico', xiaohongshu: 'ico', channels: 'png', wechat: 'png' })) {
  const filename = 'logos/' + platform + '.' + extension;
  assets['/' + filename] = [filename, extension === 'png' ? 'image/png' : 'image/x-icon'];
}
const day = value => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(new Date(value));
const safeId = value => typeof value === 'string' && value.length > 0 && value.length <= 200;
const text = (value, max) => typeof value === 'string' ? value.slice(0, max) : '';
const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : '';
const safeLink = value => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
};

function merge(store, data, now) {
  const platform = Object.hasOwn(platforms, data.platform) && platforms[data.platform];
  if (!platform || !safeId(data.profile)) throw new Error('采集来源无效');
  const states = ['waiting', 'login', 'verification', 'partial', 'synced', 'setup'];
  if (!states.includes(data.state)) throw new Error('同步状态无效');
  if (!Array.isArray(data.items) || data.items.length > 5000) throw new Error('作品批次无效');
  const identity = data.account;
  if (identity && !safeId(identity.id)) throw new Error('账号标识无效');
  if (data.items.length && !identity) throw new Error('作品缺少已识别账号');
  const key = identity ? data.platform + ':' + identity.id : '';
  const status = { state: data.state, at: now, accountKey: key, profile: data.profile, platform: data.platform,
    error: text(data.error, 200), requiresPage: data.requiresPage === true,
    dataKind: ['metadata-only', 'partial-metrics'].includes(data.dataKind) ? data.dataKind : '' };
  store.status[data.platform + ':' + data.profile] = status;
  if (!key) return;
  const account = store.accounts[key] ??= {
    key, platform: data.platform, id: identity.id, name: '', lastSync: '', items: {}
  };
  const name = text(identity.name, 200).trim();
  if (name && name !== identity.id) account.name = name;
  account.name ||= identity.id;
  for (const row of data.items) {
    if (!row || !safeId(row.id)) continue;
    const item = account.items['id:' + row.id] ??= { id: row.id, metrics: {}, snapshots: {}, daily: {} };
    item.title = text(row.title, 600) || item.title || row.id;
    item.url = safeLink(row.url) || item.url || '';
    const coverUrl = safeLink(text(row.coverUrl, 4096));
    if (coverUrl) item.coverUrl = coverUrl;
    item.publishedAt = timestamp(row.publishedAt) || item.publishedAt || '';
    item.capturedAt = now;
    for (const [metric, entry] of Object.entries(row.metrics || {})) {
      if (!Object.hasOwn(platform.metrics, metric) || !entry || !Number.isSafeInteger(entry.value) || entry.value < 0) continue;
      const label = text(entry.label, 100) || platform.metrics[metric];
      const sourceField = text(entry.sourceField, 100);
      if (entry.scope === 'daily') {
        if (typeof entry.date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(entry.date) || !timestamp(entry.date)) continue;
        (item.daily[entry.date] ??= {})[metric] = { value: entry.value, label, sourceField, capturedAt: now };
      } else if (entry.scope === 'cumulative') {
        const observation = { value: entry.value, label, sourceField, capturedAt: now };
        item.metrics[metric] = observation;
        (item.snapshots[day(now)] ??= {})[metric] = observation;
      }
    }
  }
  if (data.items.length || data.state === 'synced') account.lastSync = now;
}

async function start(directory, port = 18765, options = {}) {
  fs.mkdirSync(directory, { recursive: true });
  const filename = path.join(directory, 'workbench.json');
  let store = { token: randomBytes(18).toString('hex'), accounts: {}, status: {} };
  if (fs.existsSync(filename)) store = JSON.parse(fs.readFileSync(filename, 'utf8'));
  async function save(updated) {
    const temporary = filename + '.tmp';
    await fs.promises.writeFile(temporary, JSON.stringify(updated));
    for (let attempt = 0; ; attempt++) {
      try {
        await fs.promises.rename(temporary, filename);
        return;
      } catch (error) {
        if (attempt === 6 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
        await delay(40 * (attempt + 1));
      }
    }
  }
  if (!store.mcpToken) {
    store.mcpToken = randomBytes(24).toString('hex');
    await save(store);
  }
  let pendingWrite = Promise.resolve();
  function updateStore(update) {
    const write = pendingWrite.then(async () => {
      const updated = structuredClone(store);
      update(updated);
      await save(updated);
      store = updated;
    });
    pendingWrite = write.catch(() => {});
    return write;
  }
  const ai = createReviewService(directory, { getStore: () => store, secrets: options.aiSecrets, request: options.aiRequest });
  const competitors = createCompetitorService(directory,{secrets:options.aiSecrets,request:options.competitorRequest});
  const share = createShareService(directory,{getStore:()=>store,getCompetitors:()=>competitors.dashboard(),secrets:options.aiSecrets,request:options.shareRequest});
  let revision = 0;
  let connectorSeenAt = 0;
  let connectorVersion = '', connectorMode = '';
  const syncSavedIds = new Map();
  let syncJob = null;
  async function wakeBrowser(job) {
    if (!options.ensureConnectorBrowser || job.browserCheckPending || Date.now() - (job.browserCheckedAt || 0) < 5000) return;
    job.browserCheckPending = true;
    try {
      const result = await options.ensureConnectorBrowser({ recentConnector: Date.now() - connectorSeenAt < 75000 });
      job.browserOpened ||= result?.opened === true;
      job.launchError = '';
    } catch {
      job.launchError = '未能自动打开 Edge，请手动启动 Edge 并确认 ALL IN 连接器已启用。';
    } finally {
      job.browserCheckedAt = Date.now();
      job.browserCheckPending = false;
    }
  }
  const jobActive = () => syncJob && !syncJob.completedAt && Date.now() - (syncJob.receivedAt || syncJob.requestedAt) < 180000;
  async function requestSync(source = 'manual') {
    if (jobActive()) { if (source === 'manual') await wakeBrowser(syncJob); return syncJob; }
    revision = Math.max(Date.now(), revision + 1);
    syncSavedIds.clear();
    syncJob = { requestedAt: revision, receivedAt: 0, reports: {}, source, browserOpened: false, launchError: '' };
    await wakeBrowser(syncJob);
    return syncJob;
  }
  const startupState = () => options.startup ? options.startup.get() : { supported: false, enabled: false };
  let settingsBusy = false;
  const tickSchedule = createScheduler({
    read: () => settingsBusy ? { enabled: false } : store.schedule,
    save: schedule => updateStore(updated => { updated.schedule = schedule; }),
    run: () => requestSync('scheduled'), busy: () => settingsBusy || jobActive()
  });
  let authority;
  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const extension = /^chrome-extension:\/\/[a-p]{32}$/.test(origin || '');
    const connector = ['/api/connector', '/api/ingest', '/api/history-report', '/api/sync-report'].includes(req.url);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' https:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    function send(code, payload, type = 'application/json') {
      res.writeHead(code, { 'Content-Type': type + '; charset=utf-8' });
      res.end(type === 'application/json' ? JSON.stringify(payload) : payload);
    }
    if (req.headers.host !== authority || (origin && origin !== 'http://' + authority && !(extension && connector))
      || (!connector && req.headers['sec-fetch-site'] === 'cross-site')) {
      return send(403, { error: '来源无效' });
    }
    if (extension && connector) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Workbench-Scoped-History, X-Workbench-Version, X-Workbench-Sync-Mode');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Vary', 'Origin');
      if (req.method === 'OPTIONS') return send(204, {});
    }
    if (connector && req.headers.authorization !== 'Bearer ' + store.token) {
      return send(401, { error: '请在扩展中输入工作台连接码' });
    }
    try {
      if(req.url==='/api/share' && req.method==='GET')return send(200,share.publicConfig());
      if(req.url.startsWith('/api/share/') && req.method==='POST' && origin==='http://'+authority){
        const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>16000)return send(413,{error:'请求过大'});chunks.push(chunk);}
        const input=JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}');
        if(req.url==='/api/share/config')return send(200,await share.save(input));
        if(req.url==='/api/share/publish')return send(200,await share.publish(true));
      }
      if(req.url==='/api/competitors' && req.method==='GET')return send(200,competitors.dashboard());
      if(req.url.startsWith('/api/competitors/') && req.method==='POST' && origin==='http://'+authority){
        const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>20000)return send(413,{error:'请求过大'});chunks.push(chunk);}
        const input=JSON.parse(Buffer.concat(chunks).toString('utf8')),action=req.url.slice('/api/competitors/'.length);
        if(action==='config')return send(200,await competitors.saveKeys(input));
        if(action==='import-legacy')return send(200,await competitors.importLegacy());
        if(action==='account')return send(200,await competitors.add(input));
        if(action==='toggle')return send(200,await competitors.toggle(input.key,input.enabled));
        if(action==='collect')return send(202,await competitors.collect(input.key,input.consent,input.includeArticleMetrics));
      }
      if (req.url.startsWith('/api/ai/')) {
        const address = new URL(req.url, 'http://' + authority);
        const route = address.pathname.slice('/api/ai/'.length);
        if (req.method === 'GET') {
          if (route === 'config') return send(200, await ai.publicConfig());
          if (route === 'reports') return send(200, { reports: ai.list(address.searchParams.get('accountKey')) });
          if (route === 'report') return send(200, ai.readReport(address.searchParams.get('id'), address.searchParams.get('accountKey')));
          if (route === 'job') return send(200, ai.job(address.searchParams.get('id')));
        }
        if (req.method === 'POST' && origin === 'http://' + authority) {
          const chunks = []; let bytes = 0;
          for await (const chunk of req) { bytes += chunk.length; if (bytes > 16000) return send(413, { error: '复盘请求内容过大' }); chunks.push(chunk); }
          const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (route === 'config') return send(200, await ai.saveConfig(input));
          if (route === 'preview') return send(200, await ai.preview(input));
          if (route === 'generate') return send(202, await ai.generate(input.previewId, input.consent));
        }
        return send(400, { error: '复盘请求无效，请从工作台操作' });
      }
      if (req.url === '/mcp') {
        if (req.headers.authorization !== 'Bearer ' + store.mcpToken) {
          return send(401, { error: 'MCP 连接凭证无效，请从工作台数据接入页获取配置' });
        }
        return await handleMcp(req, res, store);
      }
      if (req.method === 'GET' && req.url === '/api/mcp-config') {
        return send(200, { mcpServers: { 'creator-workbench': {
          type: 'streamableHttp', url: 'http://' + authority + '/mcp',
          headers: { Authorization: 'Bearer ' + store.mcpToken }
        } } });
      }
      if (req.method === 'GET' && req.url === '/api/connector') {
        connectorSeenAt = Date.now();
        connectorVersion = text(req.headers['x-workbench-version'], 30);
        connectorMode = ['silent', 'pages', 'managed'].includes(req.headers['x-workbench-sync-mode']) ? req.headers['x-workbench-sync-mode'] : '';
        if (syncJob && !syncJob.receivedAt) syncJob.receivedAt = connectorSeenAt;
        const historyOptions = store.history?.options;
        const supported = !historyOptions || req.headers['x-workbench-scoped-history'] === '1';
        const targets = historyOptions?.platform ? [historyOptions.platform] : Object.keys(platforms);
        const finished = targets.every(key => store.history?.reports?.[key]
          && store.history.reports[key].state !== 'running');
        return send(200, { revision, historyRevision: supported && !finished ? store.history?.revision || 0 : 0, historyOptions });
      }
      if (req.method === 'GET' && req.url === '/api/dashboard') {
        return send(200, { accounts: Object.values(store.accounts), status: Object.values(store.status), platforms, history: store.history,
          connectorSeenAt, connectorVersion, connectorMode, sync: syncJob, schedule: scheduleSettings(store.schedule), startup: startupState() });
      }
      if (req.method === 'GET' && req.url === '/api/pairing') return send(200, { token: store.token });
      if (req.method === 'POST' && req.url === '/api/sync' && origin === 'http://' + authority) {
        await requestSync();
        return send(202, { revision, sync: syncJob });
      }
      if (req.method === 'POST' && req.url === '/api/settings' && origin === 'http://' + authority) {
        let body = '';
        for await (const chunk of req) { body += chunk; if (body.length > 2048) return send(413, { error: '设置内容过大' }); }
        const input = JSON.parse(body);
        if (!input || typeof input !== 'object' || typeof input.enabled !== 'boolean' || !intervals.includes(input.intervalMinutes)
          || (input.openAtLogin !== undefined && typeof input.openAtLogin !== 'boolean')) throw new Error('设置无效');
        if (settingsBusy || tickSchedule.active) return send(409, { error: '正在处理定时设置，请稍后再试' });
        settingsBusy = true;
        try {
          if (input.openAtLogin !== undefined) {
            if (!startupState().supported) throw new Error('请在支持开机启动的桌面版中设置此选项');
            await options.startup.set(input.openAtLogin);
          }
          const previous = scheduleSettings(store.schedule);
          await updateStore(updated => { updated.schedule = { enabled: input.enabled, intervalMinutes: input.intervalMinutes,
            nextRunAt: input.enabled ? previous.enabled && previous.intervalMinutes === input.intervalMinutes && previous.nextRunAt
              ? previous.nextRunAt : Date.now() + input.intervalMinutes * 60000 : 0 }; });
          return send(200, { schedule: scheduleSettings(store.schedule), startup: startupState() });
        } finally { settingsBusy = false; }
      }
      if (req.method === 'POST' && ['/api/history', '/api/history-douyin-2026'].includes(req.url)
        && origin === 'http://' + authority) {
        const revision = Date.now();
        const options = req.url === '/api/history-douyin-2026' ? { year: 2026, platform: 'douyin' } : undefined;
        await updateStore(updated => { updated.history = { revision, options, reports: {} }; });
        return send(202, { revision });
      }
      if (req.method === 'POST' && ['/api/ingest', '/api/history-report', '/api/sync-report'].includes(req.url)) {
        let size = 0;
        const buffers = [];
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 4 * 1024 * 1024) return send(413, { error: '采集批次过大' });
          buffers.push(chunk);
        }
        const capture = JSON.parse(Buffer.concat(buffers));
        if (req.url === '/api/sync-report') {
          if (!syncJob || capture.revision !== syncJob.requestedAt) return send(200, { ok: true });
          if (!Array.isArray(capture.reports) || capture.reports.length > 20) throw new Error('同步结果无效');
          const reports = {};
          for (const report of capture.reports) {
            if (!Object.hasOwn(platforms, report.platform)) throw new Error('平台无效');
            reports[report.platform] = { state: text(report.state, 30), account: report.account === true,
              savedCount: Number.isSafeInteger(report.count) && report.count >= 0 ? report.count : 0,
              error: text(report.error, 200), at: Date.now() };
            if (['metadata-only', 'partial-metrics'].includes(report.dataKind)) reports[report.platform].dataKind = report.dataKind;
            if (Number.isSafeInteger(report.metricWorks) && report.metricWorks >= 0) reports[report.platform].metricWorks = report.metricWorks;
            if (Number.isSafeInteger(report.completeMetricWorks) && report.completeMetricWorks >= 0) reports[report.platform].completeMetricWorks = report.completeMetricWorks;
            if (report.diagnostics && typeof report.diagnostics === 'object') {
              const input = report.diagnostics, diagnostic = {};
              for (const field of ['paths', 'fields', 'headerNames']) {
                if (Array.isArray(input[field])) diagnostic[field] = input[field].filter(value => typeof value === 'string'
                  && /^[a-z\d_/.[\]$-]{1,180}$/i.test(value)).slice(0, 60);
              }
              if (typeof input.lastPath === 'string' && /^\/[a-z\d_/-]{1,180}$/i.test(input.lastPath)) diagnostic.lastPath = input.lastPath;
              if (input.transport === 'existing-page') diagnostic.transport = input.transport;
              for (const field of ['httpStatus', 'platformCode']) if (Number.isSafeInteger(input[field])) diagnostic[field] = input[field];
              if (input.html && typeof input.html === 'object') {
                diagnostic.html = { declarations: Array.isArray(input.html.declarations) ? input.html.declarations
                  .filter(value => typeof value === 'string' && /^[a-z_$][\w$]{0,45}$/i.test(value)).slice(0, 60) : [] };
                for (const field of ['scripts', 'embedded', 'items']) if (Number.isSafeInteger(input.html[field])) diagnostic.html[field] = input.html[field];
              }
              if (Array.isArray(input.observed)) diagnostic.observed = input.observed.slice(0, 30).flatMap(item => {
                if (!item || typeof item.path !== 'string' || !/^\/[a-z\d_/-]{1,180}$/i.test(item.path)) return [];
                return [{ path: item.path, method: ['GET', 'POST'].includes(item.method) ? item.method : '',
                  fields: Array.isArray(item.fields) ? item.fields.filter(field => typeof field === 'string'
                    && /^[a-z\d_.[\]]{1,180}$/i.test(field)).slice(0, 100) : [] }];
              });
              reports[report.platform].diagnostics = diagnostic;
            }
          }
          syncJob.receivedAt ||= Date.now();
          syncJob.error = text(capture.error, 200);
          if (['silent', 'pages', 'managed'].includes(capture.mode)) syncJob.mode = capture.mode;
          for (const field of ['opened', 'refreshed', 'closed']) {
            if (Number.isSafeInteger(capture[field]) && capture[field] >= 0) syncJob[field] = capture[field];
          }
          Object.assign(syncJob.reports, reports);
          if (capture.error || Object.keys(reports).length === Object.keys(platforms).length) {
            syncJob.completedAt = Date.now();
          }
          return send(200, { ok: true });
        }
        await updateStore(updated => {
          if (req.url === '/api/ingest') {
            merge(updated, capture, new Date().toISOString());
            return;
          }
          const { platform, state, collected, pages, total, revision, error } = capture;
          if (updated.history?.revision !== revision) throw new Error('历史采集任务已更新');
          if (!Object.hasOwn(platforms, platform) || !['running', 'complete', 'partial', 'unverified'].includes(state)
            || ![collected, pages, ...(total === null ? [] : [total])].every(value => Number.isSafeInteger(value) && value >= 0)
            || (state === 'complete' && total !== collected)) throw new Error('采集对账数据无效');
          updated.history.reports[platform] = { state, collected, pages, total, error: text(error, 200) };
        });
        if (req.url === '/api/ingest' && syncJob && !syncJob.completedAt
          && Date.now() - (syncJob.receivedAt || syncJob.requestedAt) < 180000
          && (connectorMode !== 'managed' || capture.taskId)) {
          const seen = syncSavedIds.get(capture.platform) || new Set();
          for (const item of capture.items) if (safeId(item.id)) seen.add(item.id);
          syncSavedIds.set(capture.platform, seen);
          syncJob.reports[capture.platform] = { state: capture.state, account: Boolean(capture.account),
            savedCount: seen.size, at: Date.now() };
        }
        return send(200, { ok: true });
      }
      if (req.method === 'GET' && Object.hasOwn(assets, req.url)) {
        const [filename, type] = assets[req.url];
        return send(200, fs.readFileSync(path.join(__dirname, '../ui', filename)), type);
      }
      return send(404, { error: '页面不存在' });
    } catch (error) {
      if (res.headersSent) return res.end();
      return send(400, { error: error.message });
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  authority = host + ':' + server.address().port;
  server.once('close', () => ai.close());
  server.once('close', () => competitors.close());
  server.once('close', () => share.close());
  const scheduleTimer = setInterval(() => tickSchedule().catch(() => {}), 15000);
  scheduleTimer.unref();
  server.once('close', () => clearInterval(scheduleTimer));
  await tickSchedule();
  return { server, url: 'http://' + authority + '/', tickSchedule };
}

module.exports = { start };
