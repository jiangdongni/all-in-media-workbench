(function () {
  const origins = { douyin: 'https://creator.douyin.com', xiaohongshu: 'https://creator.xiaohongshu.com',
    channels: 'https://channels.weixin.qq.com', wechat: 'https://mp.weixin.qq.com' };
  const routes = {
    douyin: { identity: /^\/aweme\/v1\/creator\/user\/info\/?$/, works: /^\/(?:janus\/douyin\/creator\/(?:pc\/work_list|data\/item)|web\/api\/creator\/item\/[^/]+|aweme\/v1\/creator\/(?:data|stat|analysis)\/[^/]+)\/?$/ },
    xiaohongshu: { identity: /^\/(?:api\/galaxy\/user\/info|creator\/home\/personal_info)\/?$/, works: /^\/(?:api\/galaxy\/(?:v\d+\/)?)?creator\/(?:note\/user\/posted|datacenter\/(?:note|content)(?:\/[^/]+)?|data\/note(?:\/[^/]+)?)\/?$/ },
    channels: { identity: /^\/(?:micro\/content\/)?(?:cgi-bin\/)?mmfinderassistant-bin\/(?:auth\/(?:get_auth_info|auth_data)|account\/get_info|user\/get_info)\/?$/, works: /^\/(?:micro\/content\/)?(?:cgi-bin\/)?mmfinderassistant-bin\/(?:post\/post_list|statistic\/(?:get_statistic|post_statistic|post_statistic_list|get_post_statistic|get_data))\/?$/ },
    wechat: { identity: /^\/cgi-bin\/(?:home|settingpage|accountinfo)\/?$/, works: /^\/(?:cgi-bin\/(?:appmsgpublish|appmsg|publish)|misc\/(?:appmsganalysis|appmsgstat|appmsgstat_batch))\/?$/ }
  };
  const blocked = /(?:^|[\/_-])(?:delete|remove|create|publish|update|edit|send|report|upload|logout|login|set)(?:[\/_-]|$)/i;
  const headerNames = new Set(['accept', 'content-type', 'x-s', 'x-t', 'x-s-common', 'x-csrf-token', 'x-secsdk-csrf-token']);
  function validate(platform, raw) {
    try {
      if (!origins[platform] || !raw || typeof raw.url !== 'string' || raw.url.length > 16000) return null;
      const url = new URL(raw.url);
      if (url.origin !== origins[platform] || url.username || url.password || url.hash) return null;
      const kind = raw.format === 'html' && platform === 'wechat' && /^\/cgi-bin\/(?:home|appmsgpublish)\/?$/.test(url.pathname)
        ? 'document' : routes[platform].identity.test(url.pathname) ? 'identity' : routes[platform].works.test(url.pathname) ? 'works' : '';
      if (!kind || (kind !== 'document' && blocked.test(url.pathname))) return null;
      const method = String(raw.method || 'GET').toUpperCase();
      if (!['GET', 'POST'].includes(method) || (kind === 'document' && method !== 'GET')) return null;
      for (const key of ['action', 'act', 'sub']) {
        const action = url.searchParams.get(key);
        if (action && !/^(?:list|get|info|detail|all|select|index|stat|statistic|statistic_data|get_data|get_stat|get_appmsgstat|batch_get_appmsgstat|appmsgstat|userstat|list_card|list_ex|list_publish)$/.test(action)) return null;
      }
      const body = method === 'POST' ? raw.body : undefined;
      if (method === 'POST' && (typeof body !== 'string' || body.length > 128000)) return null;
      if (body && /(?:^|["&\s])(?:action|act|operation)["\s]*[:=]["\s]*(?:delete|remove|create|publish|send|update|set)/i.test(body)) return null;
      const headers = {};
      for (const [name, value] of Object.entries(raw.headers || {})) {
        if ((headerNames.has(name.toLowerCase()) || /^x-(?:wechat|wx|finder)-[a-z\d-]+$/i.test(name))
          && typeof value === 'string' && value.length < 16000 && !/[\r\n]/.test(value)) headers[name.toLowerCase()] = value;
      }
      return { url: url.href, method, body, headers, kind, format: kind === 'document' ? 'html' : 'json' };
    } catch { return null; }
  }
  const sessionKey = platform => 'silent-session:' + platform;
  let saving = Promise.resolve();
  function remember(platform, raw, account) {
    const record = validate(platform, raw);
    const update = saving.then(async () => {
      // Unknown endpoints are observed passively as names/schema only; they are never replayed.
      if (platform === 'wechat' && raw && typeof raw.url === 'string') {
        try {
          const url = new URL(raw.url);
          if (url.origin === origins.wechat && /^\/(?:cgi-bin|misc)\/[a-z\d_/-]+$/i.test(url.pathname)
            && ['GET', 'POST'].includes(String(raw.method || 'GET').toUpperCase())) {
            const key = 'silent-observed:wechat';
            const previous = (await chrome.storage.session.get(key))[key] || [];
            const observation = { path: url.pathname, method: String(raw.method || 'GET').toUpperCase(),
              fields: Array.isArray(raw.responseFields) ? raw.responseFields.filter(field => typeof field === 'string'
                && /^[a-z\d_.[\]]{1,180}$/i.test(field)).slice(0, 100) : [] };
            await chrome.storage.session.set({ [key]: [observation, ...previous.filter(item => item.path !== url.pathname)].slice(0, 30) });
          }
        } catch {}
      }
      if (!record) return false;
      const key = sessionKey(platform);
      const stored = (await chrome.storage.session.get(key))[key] || { requests: [] };
      if (account?.id && stored.accountId && stored.accountId !== account.id) stored.requests = [];
      if (account?.id) stored.accountId = account.id;
      // Keep just the most recently seen request for each endpoint; don't replay old pages or accounts.
      const endpoint = request => new URL(request.url).pathname + ':' + request.kind;
      stored.requests = [record, ...stored.requests.filter(request => endpoint(request) !== endpoint(record))].slice(0, 16);
      stored.learnedAt = Date.now();
      await chrome.storage.session.set({ [key]: stored });
      return true;
    });
    saving = update.catch(() => {});
    return update;
  }
  class ReadError extends Error {
    constructor(state, message) { super(message); this.state = state; }
  }
  function shape(payload, depth = 0, prefix = '', output = []) {
    if (!payload || typeof payload !== 'object' || depth > 8 || output.length >= 60) return output;
    for (const [key, value] of Object.entries(payload).slice(0, 40)) {
      if (output.length >= 60) break;
      if (!/^[a-z_][a-z\d_]{0,55}$/i.test(key)) continue;
      const field = prefix + key;
      output.push(field);
      if (Array.isArray(value)) { if (value.length) shape(value[0], depth + 1, field + '[].', output); }
      else if (value && typeof value === 'object') shape(value, depth + 1, field + '.', output);
      else if (typeof value === 'string' && ['publish_page', 'publish_info', 'appmsg_info'].includes(key) && value.length < 2000000) {
        try { shape(JSON.parse(value), depth + 1, field + '.', output); } catch {}
      }
    }
    return output;
  }
  async function read(platform, record, parseHtml, diagnostics, readInPage) {
    let response = await fetch(record.url, { method: record.method, body: record.body, headers: record.headers,
      credentials: 'include', cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(15000) });
    if (platform === 'channels' && [401, 403].includes(response.status) && readInPage) {
      const page = await readInPage(platform, record);
      if (page) { response = { ...page, text: async () => page.text }; diagnostics.transport = 'existing-page'; }
    }
    diagnostics.lastPath = new URL(record.url).pathname;
    diagnostics.httpStatus = response.status;
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) throw new ReadError('login', '后台已跳转到登录或会话确认页，请打开后台检查');
    if (response.url && new URL(response.url).origin !== origins[platform]) throw new ReadError('login', '登录会话已失效，请重新登录');
    if (response.status === 401 || /\/login(?:[/?]|$)/i.test(response.url || '')) throw new ReadError('login', '需要重新登录平台后台');
    if ([403, 412, 429].includes(response.status)) throw new ReadError('verification', '平台要求验证或暂时限制请求，请打开后台检查');
    if (!response.ok) throw new ReadError('waiting', '平台接口返回 HTTP ' + response.status);
    const text = await response.text();
    if (text.length > 8 * 1024 * 1024) throw new ReadError('waiting', '平台返回的数据过大，本轮未保存');
    if (record.format === 'html') {
      const parsed = await parseHtml(text, record.url);
      diagnostics.html = parsed.diagnostics;
      return parsed;
    }
    let payload;
    try { payload = JSON.parse(text); } catch { throw new ReadError('waiting', '接口未返回有效数据，请打开后台重新确认连接'); }
    const code = payload?.base_resp?.ret ?? payload?.status_code ?? payload?.code ?? payload?.errcode;
    const message = String(payload?.base_resp?.err_msg || payload?.status_msg || payload?.msg || payload?.message || payload?.errmsg || '');
    diagnostics.fields = shape(payload);
    if (Number.isSafeInteger(Number(code))) diagnostics.platformCode = Number(code);
    if ([401, -100, -101, 200003, -200003, 10001, 300012].includes(Number(code)) || /未登录|重新登录|登录过期|not.?login|session.?expired/i.test(message)) {
      throw new ReadError('login', '登录会话已失效，请重新登录');
    }
    if (/验证|captcha|verify|risk|签名|signature/i.test(message)) throw new ReadError('verification', '平台要求验证或请求凭据已过期，请打开后台检查');
    return WorkbenchAdapters.extract(platform, new URL(record.url).pathname, payload);
  }
  async function collect(platform, ingest, parseHtml, readInPage) {
    await saving;
    const stored = (await chrome.storage.session.get(sessionKey(platform)))[sessionKey(platform)];
    const requests = (stored?.requests || []).map(raw => validate(platform, raw)).filter(Boolean);
    const diagnostics = { paths: requests.map(record => new URL(record.url).pathname),
      headerNames: [...new Set(requests.flatMap(record => Object.keys(record.headers)))] };
    if (platform === 'wechat') diagnostics.observed = (await chrome.storage.session.get('silent-observed:wechat'))['silent-observed:wechat'] || [];
    const identities = requests.filter(record => ['identity', 'document'].includes(record.kind))
      .sort((a, b) => Number(/get_auth_info/.test(b.url)) - Number(/get_auth_info/.test(a.url)));
    if (!identities.length) {
      const error = '尚未建立静默连接，请打开此平台已登录的作品管理页并刷新一次';
      await ingest({ platform, state: 'setup', account: null, items: [], error }).catch(() => {});
      return { platform, state: 'setup', account: false, count: 0, error };
    }
    let account, identityUsed, count = 0, complete = false;
    const deadline = Date.now() + 80000;
    const checkDeadline = () => { if (Date.now() >= deadline) throw new ReadError('waiting', '静默采集等待超时，已有历史数据保留，请稍后重试'); };
    const items = new Map();
    try {
      // Resolve the current identity again on every run. A cached account ID is never used for ingestion.
      let identityError;
      for (const identity of identities) {
        checkDeadline();
        let result;
        try { result = await read(platform, identity, parseHtml, diagnostics, readInPage); }
        catch (error) { identityError = error; continue; }
        if (!result?.account) continue;
        account = result.account;
        identityUsed = identity;
        for (const item of result.items || []) items.set(item.id, item);
        break;
      }
      if (!account) throw identityError || new ReadError('waiting', '未取得当前账号身份，请打开后台确认登录');
      if (stored.accountId && stored.accountId !== account.id) {
        await chrome.storage.session.remove(sessionKey(platform));
        throw new ReadError('waiting', '检测到账号切换，请打开当前账号作品管理页重新连接');
      }
      const workRequests = requests.filter(record => record.kind === 'works');
      if (platform === 'wechat' && !workRequests.some(record => new URL(record.url).pathname === '/cgi-bin/appmsgpublish')) {
        const document = requests.find(record => record.kind === 'document' && new URL(record.url).pathname === '/cgi-bin/appmsgpublish');
        if (document) {
          const url = new URL(document.url);
          for (const [key, value] of Object.entries({ sub: 'list', begin: '0', count: '10', f: 'json' })) url.searchParams.set(key, value);
          const record = validate(platform, { url: url.href, method: 'GET', headers: { accept: 'application/json' } });
          if (record) workRequests.unshift(record);
        }
      }
      for (const record of workRequests) {
        checkDeadline();
        const result = await read(platform, record, parseHtml, diagnostics, readInPage);
        if (!result) continue;
        complete ||= result.complete === true;
        for (const item of result.items || []) {
          const previous = items.get(item.id);
          items.set(item.id, previous ? { ...previous, ...item, metrics: { ...previous.metrics, ...item.metrics } } : item);
        }
      }
      if (!items.size && !complete) throw new ReadError('waiting', '已识别账号，但静默接口未返回作品，请打开作品管理页确认连接');
      // Check again after the reads so an account switch during collection cannot mix data.
      checkDeadline();
      const checked = await read(platform, identityUsed, parseHtml, diagnostics, readInPage);
      if (!checked?.account || checked.account.id !== account.id) throw new ReadError('waiting', '采集期间账号发生变化，本轮数据未保存');
      const values = [...items.values()];
      const metricWorks = values.filter(item => Object.values(item.metrics || {}).some(metric => Number.isFinite(metric.value))).length;
      const dataKind = values.length && !metricWorks ? 'metadata-only' : 'metrics';
      for (let index = 0; index < values.length; index += 400) {
        const chunk = values.slice(index, index + 400);
        await ingest({ platform, account, state: complete ? 'synced' : 'partial', items: chunk, dataKind, requiresPage: diagnostics.transport === 'existing-page' });
        count += chunk.length;
      }
      if (!values.length) await ingest({ platform, account, state: 'synced', items: [], requiresPage: diagnostics.transport === 'existing-page' });
      return { platform, state: complete ? 'synced' : 'partial', account: true, count, saved: true, drained: true, mode: 'silent', diagnostics, dataKind, metricWorks };
    } catch (error) {
      const state = error.state || 'waiting';
      const message = error instanceof ReadError ? error.message : '静默读取失败，请检查网络或打开平台后台重新连接';
      await ingest({ platform, account: null, items: [], state: ['login', 'verification'].includes(state) ? state : 'waiting', error: message }).catch(() => {});
      return { platform, state, account: false, count, error: message, mode: 'silent', diagnostics };
    }
  }
  const api = { validate, remember, collect };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.WorkbenchSilent = api;
})();
