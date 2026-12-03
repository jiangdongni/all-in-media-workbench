const $ = id => document.getElementById(id);
const number = new Intl.NumberFormat('zh-CN');
const local = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short' });
const calendar = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });
const statusLabels = { setup: '需要连接平台账号', login: '需要登录', verification: '等待平台验证', waiting: '等待识别账号或数据',
  partial: '已读取部分数据，完整性待确认', synced: '同步完成' };
let data = { platforms: {}, accounts: [], status: [] };
let platform = 'douyin';
let selected = {};
let workId = '';
let sort = { field: 'publishedAt', descending: true };
let view = 'overview';
let platformOrder = [];
try {
  const saved = JSON.parse(localStorage.getItem('workbench-platform-order'));
  if (Array.isArray(saved)) platformOrder = saved.filter(key => typeof key === 'string');
} catch {}
let cardDrag = null;
let syncSubmitting = false;
let syncHideTimer;
function orderedPlatforms() {
  return [...new Set([...platformOrder, ...Object.keys(data.platforms)])]
    .filter(key => Object.hasOwn(data.platforms, key));
}
function savePlatformOrder(order) {
  platformOrder = order;
  try { localStorage.setItem('workbench-platform-order', JSON.stringify(order)); }
  catch { $('notice').textContent = '排列已调整，当前浏览器无法保存偏好。'; }
}
function finishCardDrag(event) {
  if (!cardDrag || event.pointerId !== cardDrag.pointerId) return;
  const changed = cardDrag.started && event.type !== 'pointercancel' && event.type !== 'lostpointercapture';
  const order = cardDrag.order;
  cardDrag = null;
  document.body.classList.remove('reordering');
  if (changed) {
    savePlatformOrder(order);
    $('reorder-status').textContent = '平台排列已保存。';
  }
  render();
}
function cardSortHandle(key, name, position) {
  const handle = element('button', '⠿');
  handle.className = 'card-sort-handle';
  handle.type = 'button';
  handle.setAttribute('aria-label', '调整' + name + '位置，当前第' + (position + 1) + '位');
  handle.setAttribute('aria-describedby', 'reorder-help');
  handle.title = '拖动调整排列，或使用方向键移动';
  handle.onkeydown = event => {
    const directions = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
    if (!Object.hasOwn(directions, event.key)) return;
    event.preventDefault();
    const order = orderedPlatforms();
    const index = order.indexOf(key);
    const target = index + directions[event.key];
    if (target < 0 || target >= order.length) return;
    order.splice(target, 0, order.splice(index, 1)[0]);
    savePlatformOrder(order);
    render();
    $('overview-platforms').querySelector('[data-platform="' + key + '"] .card-sort-handle').focus();
    $('reorder-status').textContent = name + '已移到第' + (target + 1) + '位。';
  };
  handle.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    cardDrag = { key, pointerId: event.pointerId, x: event.clientX, y: event.clientY, started: false, order: orderedPlatforms() };
    handle.setPointerCapture(event.pointerId);
  };
  handle.onpointermove = event => {
    if (!cardDrag || event.pointerId !== cardDrag.pointerId) return;
    if (!cardDrag.started && Math.hypot(event.clientX - cardDrag.x, event.clientY - cardDrag.y) < 6) return;
    cardDrag.started = true;
    document.body.classList.add('reordering');
    const card = handle.closest('.overview-platform');
    card.classList.add('card-dragging');
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('.overview-platform');
    if (!target || target === card || target.parentElement !== card.parentElement) return;
    const order = cardDrag.order;
    order.splice(order.indexOf(target.dataset.platform), 0, order.splice(order.indexOf(key), 1)[0]);
    for (const sibling of card.parentElement.children) sibling.style.order = order.indexOf(sibling.dataset.platform);
  };
  handle.onpointerup = finishCardDrag;
  handle.onpointercancel = finishCardDrag;
  handle.onlostpointercapture = finishCardDrag;
  return handle;
}
const display = value => value === undefined ? '未获取' : number.format(value);
const when = date => date ? local.format(new Date(date)) : '未获取';
function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}
async function api(route, options) {
  const response = await fetch('/api/' + route, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}
function showView(next) {
  view = next;
  render();
}
function showPlatform(key) {
  if (platform !== key) {
    workId = '';
    sort = { field: 'publishedAt', descending: true };
    $('search').value = '';
  }
  platform = key;
  showView('content');
}
const current = () => data.accounts.find(account => account.key === selected[platform]);
const accountName = account => {
  const name = account.name?.trim();
  return name && name !== account.id ? name : '账号名未获取';
};
const schema = () => Object.entries(data.platforms[platform]?.metrics || {});
const hasValue = observation => Number.isFinite(observation?.value);
const accountItems = () => Object.values(current()?.items || {});
function observedMetrics(observations, definition = schema()) {
  const available = new Set();
  for (const metrics of observations) {
    for (const [field, observation] of Object.entries(metrics || {})) {
      if (hasValue(observation)) available.add(field);
    }
  }
  return definition.filter(([field]) => available.has(field));
}
function metricTotals(items, metrics) {
  return metrics.map(([field, label]) => {
    const values = items.flatMap(item => hasValue(item.metrics[field]) ? [item.metrics[field].value] : []);
    return { label, total: values.reduce((a, b) => a + b, 0), count: values.length };
  });
}
function renderOverview(range) {
  if (cardDrag) return;
  const accounts = data.accounts;
  let workCount = 0;
  $('overview-platforms').replaceChildren(...orderedPlatforms().map((key, position) => {
    const definition = data.platforms[key];
    const linked = accounts.filter(account => account.platform === key);
    const items = publishedInRange(linked.flatMap(account => Object.values(account.items)), range);
    workCount += items.length;
    const lastSync = linked.map(account => account.lastSync).filter(Boolean).sort().at(-1);
    const card = element('article');
    card.className = 'card overview-platform';
    card.dataset.platform = key;
    const header = element('div');
    header.className = 'overview-platform-header';
    const open = element('button', '查看作品');
    open.setAttribute('aria-label', '查看' + definition.name + '作品');
    open.onclick = () => showPlatform(key);
    const title = element('h2', definition.name);
    const logo = element('img');
    logo.className = 'platform-logo';
    logo.src = '/logos/' + key + (['douyin', 'xiaohongshu'].includes(key) ? '.ico' : '.png');
    logo.alt = '';
    logo.width = 30;
    logo.height = 30;
    title.prepend(logo);
    header.append(cardSortHandle(key, definition.name, position), title, open);
    const info = linked.length
      ? linked.map(accountName).join('、') + ' · ' + number.format(items.length) + ' 条作品'
      : '尚未接入账号';
    card.append(header, element('p', info));
    const metrics = observedMetrics(items.map(item => item.metrics), Object.entries(definition.metrics));
    if (metrics.length) {
      const list = element('dl');
      list.className = 'overview-metrics';
      for (const { label, total, count } of metricTotals(items, metrics)) {
        const entry = element('div');
        const value = element('dd', display(total));
        if (count < items.length) value.append(element('small', '已获取 ' + count + ' / ' + items.length + ' 条'));
        entry.append(element('dt', label), value);
        list.append(entry);
      }
      card.append(list);
    }
    if (lastSync) {
      const updated = element('p', '最近采集 ' + when(lastSync));
      updated.className = 'card-updated';
      card.append(updated);
    }
    return card;
  }));
  $('summary').textContent = number.format(accounts.length) + ' 个已接入账号 · '
    + number.format(workCount) + (range.active ? ' 条符合日期的作品' : ' 条已收录作品');
}
function publicationRange() {
  const from = $('export-from').value;
  const to = $('export-to').value;
  return { from, to, active: Boolean(from || to), invalid: Boolean(from && to && from > to) };
}
function publishedInRange(items, { from, to, invalid }) {
  if (invalid) return [];
  if (!from && !to) return items;
  return items.filter(item => {
    const timestamp = Date.parse(item.publishedAt);
    if (!Number.isFinite(timestamp)) return false;
    const date = calendar.format(timestamp);
    return (!from || date >= from) && (!to || date <= to);
  });
}
function rows(works) {
  const search = $('search').value.trim().toLowerCase();
  const items = works.filter(item => item.title.toLowerCase().includes(search));
  function key(item) {
    return sort.field === 'title' || sort.field === 'publishedAt' ? item[sort.field] || undefined : item.metrics[sort.field]?.value;
  }
  return items.sort((a, b) => {
    const first = key(a), second = key(b);
    if (first === undefined || second === undefined) return (first === undefined) - (second === undefined);
    const result = typeof first === 'number' ? first - second : first.localeCompare(second, 'zh-CN');
    return sort.descending ? -result : result;
  });
}
function platformConnection(key, now = Date.now()) {
  const latest = data.status.filter(entry => entry.platform === key)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  const job = data.sync;
  const report = job?.reports[key];
  const recent = report && (report.at || job.requestedAt) >= (Date.parse(latest?.at) || 0);
  const source = recent ? report : latest;
  const at = recent ? report.at || job.requestedAt : Date.parse(latest?.at) || 0;
  const pending = job && !job.completedAt && !job.error && now - (job.receivedAt || job.requestedAt) < 180000;
  if (pending && (!report || ['waiting', 'busy'].includes(report.state))) {
    return { kind: 'working', label: job.receivedAt ? '正在采集' : '等待连接器', at, detail: '本轮同步进行中' };
  }
  if (source?.state === 'setup') return { kind: 'warning', label: '需要建立连接', at, detail: source.error };
  if (source?.state === 'login') return { kind: 'error', label: '需要登录', at, detail: source.error || '请重新登录平台后台' };
  if (source?.state === 'verification') return { kind: 'warning', label: '等待验证', at, detail: source.error || '请打开平台后台完成验证' };
  if (/接管/.test(source?.error || '')) return {kind:'warning',label:source.account&&source.savedCount>0?'数据已保存，页面已保留':'页面已保留，待继续采集',at,detail:source.account&&source.savedCount>0?'本轮已保存 '+source.savedCount+' 条作品；打开页面不代表登录失效，请重新同步继续采集。':'旧连接器因页面被打开而停止本轮采集；请重载新版连接器后重新同步。'};
  if (source?.state==='waiting' && source?.error) return {kind:'warning',label:'等待采集完成',at,detail:source.error};
  if (source?.error) return { kind: 'error', label: '连接异常', at, detail: source.error };
  if (source?.dataKind === 'metadata-only') return { kind: 'warning', label: '仅列表已更新', at, detail: '本轮只更新作品列表，统计指标尚未更新，已有指标保留原采集时间' };
  if (source?.dataKind === 'partial-metrics') return { kind: 'warning', label: '部分指标待更新', at, detail: '本轮只更新已读取的指标，缺少的指标保留原采集时间' };
  const issue = { login: '需要登录', verification: '等待验证', unreachable: '连接异常', waiting: '未读到数据' }[source?.state];
  if (issue) return { kind: source.state === 'verification' ? 'warning' : 'error', label: issue, at, detail: issue };
  if (['partial', 'synced'].includes(source?.state)) {
    const requiresPage = source.requiresPage || source.diagnostics?.transport === 'existing-page';
    return now - at > 35 * 60 * 1000
      ? { kind: 'neutral', label: '待重新检查', at, detail: '上次采集成功，当前登录状态尚未重新检查' }
      : { kind: 'success', label: requiresPage ? '已连接（需留后台页）' : '最近采集成功', at,
        detail: requiresPage ? '本轮通过已打开的后台页静默读取，请保留该页；工作台不会自动打开、切换或刷新页面' : '上次采集成功，不代表平台持续在线' };
  }
  return { kind: 'neutral', label: '尚未连接', at: 0, detail: '点击查看数据接入说明' };
}
function renderPlatformConnections() {
  let problems = 0;
  $('platform-status-list').replaceChildren(...orderedPlatforms().map(key => {
    const state = platformConnection(key);
    if (['error', 'warning'].includes(state.kind)) problems++;
    const row = element('li');
    const button = element('button');
    button.type = 'button';
    button.className = 'sidebar-platform ' + state.kind;
    button.title = state.detail + (state.at ? ' · 最近检查 ' + when(state.at) : '');
    button.setAttribute('aria-label', data.platforms[key].name + '，' + state.label + '，查看数据接入');
    button.onclick = () => showView('connections');
    const logo = element('img');
    logo.src = '/logos/' + key + (['douyin', 'xiaohongshu'].includes(key) ? '.ico' : '.png');
    logo.alt = '';
    const text = element('span');
    text.className = 'sidebar-platform-text';
    const label = element('span', state.label);
    label.className = 'sidebar-platform-state';
    text.append(element('strong', data.platforms[key].name), label);
    const dot = element('span');
    dot.className = 'connection-dot';
    dot.setAttribute('aria-hidden', 'true');
    button.append(logo, text, dot);
    row.append(button);
    return row;
  }));
  $('platform-status-count').textContent = problems ? problems + ' 项待处理' : '';
  const seen = data.connectorSeenAt;
  $('connector-status').textContent = seen && Date.now() - seen < 75000 ? '连接器已响应' : '连接器待响应';
  $('connector-status').title = seen ? '连接器 ' + (data.connectorVersion || '版本未报告')
    + ' · ' + (data.connectorMode === 'managed' ? '后台自动采集' : data.connectorMode === 'silent' ? '接口采集模式' : data.connectorMode === 'pages' ? '旧版页面采集模式' : '模式未报告') + ' · 最近响应 ' + when(seen)
    : '打开 Edge 并启用连接器后可接收同步任务';
  const links = {
    douyin: 'https://creator.douyin.com/creator-micro/content/manage',
    xiaohongshu: 'https://creator.xiaohongshu.com/new/note-manager',
    channels: 'https://channels.weixin.qq.com/platform/post/list', wechat: 'https://mp.weixin.qq.com/'
  };
  $('platform-login-links').replaceChildren(...Object.entries(data.platforms).map(([key, definition]) => {
    const link = element('a', '登录' + definition.name);
    link.href = links[key]; link.target = '_blank'; link.rel = 'noopener noreferrer';
    return link;
  }));
}
function renderAutomation() {
  if (!data.schedule || automationDirty) return;
  $('schedule-enabled').checked = data.schedule.enabled;
  $('schedule-interval').value = String(data.schedule.intervalMinutes);
  $('open-at-login').checked = data.startup?.enabled === true;
  $('open-at-login').disabled = !data.startup?.supported;
  $('startup-hint').textContent = data.startup?.note || (data.startup?.supported
    ? '登录电脑后自动启动，不用每次手动打开。'
    : '请在桌面版中设置开机启动，当前调试服务不支持此选项。');
  $('schedule-next').textContent = !data.schedule.enabled ? '自动采集已关闭；你仍可随时点「同步数据」。'
    : '下次自动采集：' + when(data.schedule.nextRunAt) + '。保存或更改频次后开始计时。';
}
let automationDirty = false;
$('automation-form').onchange = () => { automationDirty = true; $('automation-result').textContent = '设置已修改，点击「保存设置」后生效。'; };
$('automation-form').onsubmit = async event => {
  event.preventDefault();
  $('automation-save').disabled = true;
  try {
    const input = { enabled: $('schedule-enabled').checked, intervalMinutes: Number($('schedule-interval').value) };
    if (data.startup?.supported) input.openAtLogin = $('open-at-login').checked;
    const result = await api('settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    data.schedule = result.schedule; data.startup = result.startup;
    automationDirty = false; renderAutomation();
    $('automation-result').textContent = '设置已保存。' + (input.enabled ? '到时间会自动采集，不用手动打开 Edge。' : '自动采集已关闭。');
  } catch (error) { $('automation-result').textContent = '保存失败：' + error.message; }
  finally { $('automation-save').disabled = false; }
};
function renderSync() {
  renderPlatformConnections();
  const job = data.sync;
  clearTimeout(syncHideTimer);
  $('sync-progress').hidden = !job;
  if (!job) { $('sync').disabled = false; $('sync').textContent = '同步数据'; return; }
  const elapsed = Date.now() - job.requestedAt;
  const received = Object.keys(job.reports).length;
  const total = Object.keys(data.platforms).length;
  const finished = Boolean(job.completedAt);
  const timeoutAt = (job.receivedAt || job.requestedAt) + 180000;
  const timeout = Date.now() >= timeoutAt && !finished;
  const busy = !finished && !timeout && !job.error;
  $('sync').disabled = busy;
  $('sync').textContent = busy ? '同步中…' : '同步数据';
  const completedAt = job.completedAt || (finished ? Math.max(...Object.values(job.reports).map(report => report.at || job.requestedAt))
    : timeout ? timeoutAt : 0);
  if (completedAt) {
    const remaining = completedAt + 8000 - Date.now();
    $('sync-progress').hidden = remaining <= 0;
    if (remaining > 0) syncHideTimer = setTimeout(renderSync, remaining);
  }
  const stage = finished || timeout || job.error ? 2 : job.receivedAt ? 1 : 0;
  [...$('sync-steps').children].forEach((step, index) => {
    step.className = index < stage ? 'done' : index === stage ? 'current' : '';
    step.setAttribute('aria-current', index === stage ? 'step' : 'false');
  });
  $('sync-heading').textContent = job.error || (finished ? '本轮同步已结束，结果将在 8 秒后收起'
    : timeout ? (job.browserOpened ? 'Edge 已唤起，但采集未完成。请确认当前 Edge 配置文件中的 ALL IN 连接器已启用并已连接工作台。'
      : '同步等待超时，请检查 Edge 是否运行、连接器是否启用并已配对。')
    : job.receivedAt ? '连接器已响应，正在后台采集各平台数据…'
    : (job.launchError || (job.browserOpened ? '正在打开 Edge，等待连接器响应…' : '等待 Edge 连接器响应，通常在 1 分钟内开始。')));
  $('sync-results').replaceChildren(...Object.entries(data.platforms).map(([key, definition]) => {
    const report = job.reports[key];
    let state = timeout ? '未收到本轮结果' : '等待采集';
    if (report) state = report.error || (report.savedCount ? '已保存 ' + report.savedCount + ' 条作品' + (report.dataKind === 'metadata-only' ? '（仅列表，指标未更新）' : report.dataKind === 'partial-metrics' ? '（部分指标待更新）' : '')
      : report.state === 'login' ? '需要登录平台后台'
      : report.state === 'verification' ? '等待平台验证'
      : report.account ? '已识别账号，本轮暂未读到作品' : '尚未识别账号，请检查平台登录状态');
    return element('li', definition.name + ' · ' + state);
  }));
}
function render() {
  renderAutomation();
  $('ai-open').hidden = view !== 'content';
  $('sync').hidden=view==='competitors';
  renderSync();
  const range = publicationRange();
  for (const key of ['overview', 'content', 'review', 'connections', 'competitors']) {
    $(key).setAttribute('aria-current', key === view ? 'page' : 'false');
  }
  $('overview-panel').hidden = view !== 'overview';
  $('dashboard').hidden = view !== 'content';
  $('export-form').hidden = view==='connections';
  $('export').hidden = view !== 'content';
  $('clear-dates').hidden = !range.active;
  $('export-from').setAttribute('aria-invalid', String(range.invalid));
  $('export-to').setAttribute('aria-invalid', String(range.invalid));
  $('date-error').hidden = view === 'connections' || !range.invalid;
  $('connections-panel').hidden = view !== 'connections';
  $('review-panel').hidden = view !== 'review';
  $('competitors-panel').hidden=view!=='competitors';
  if(view==='competitors'){$('heading').textContent='同行观察';$('summary').textContent='第三方数据与自有后台数据分别存档';window.WorkbenchCompetitors?.open();return;}
  if (view === 'review') {
    $('heading').textContent = '数据复盘';
    $('summary').textContent = '用图表发现重点，用有依据的建议安排下一批内容';
    window.WorkbenchReviewPage?.open();
    return;
  }
  if (view === 'overview') {
    $('heading').textContent = '数据总览';
    renderOverview(range);
    return;
  }
  if (view === 'connections') {
    loadShare();
    $('heading').textContent = '数据接入';
    $('summary').textContent = '同步在本机完成';
    $('statuses').replaceChildren(...Object.entries(data.platforms).flatMap(([key, value]) => {
      const entries = data.status.filter(status => status.platform === key);
      if (!entries.length) return [element('li', value.name + ' · 尚未连接')];
      return entries.map(status => {
        const account = data.accounts.find(account => account.key === status.accountKey);
        const report = entries.length === 1 ? data.sync?.reports[key] : null;
        const latest = report && report.at >= Date.parse(status.at) ? report : status;
        const row = element('li');
        const identity = element('div');
        identity.append(element('strong', value.name), element('span', account ? accountName(account) : '等待账号'));
        const state = element('span', latest.error || (latest.dataKind === 'metadata-only' ? '仅作品列表已更新，统计指标未更新'
          : latest.dataKind === 'partial-metrics' ? '部分指标待更新' : statusLabels[latest.state] || '等待识别账号或数据'));
        state.className = 'connection-state';
        row.append(identity, state, element('small', (account ? Object.keys(account.items).length + ' 条作品 · ' : '')
          + '最近检查 ' + when(report && latest === report ? report.at : account?.lastSync || status.at)));
        if (status.requiresPage && latest === status) row.append(element('small', '静默采集需保留已登录的后台页，不会自动打开页面。'));
        return row;
      });
    }));
    return;
  }
  $('heading').textContent = '各平台数据';
  $('platforms').replaceChildren(...Object.entries(data.platforms).map(([key, definition]) => {
    const button = element('button', definition.name);
    button.setAttribute('aria-pressed', String(key === platform));
    button.onclick = () => showPlatform(key);
    return button;
  }));
  const accounts = data.accounts.filter(account => account.platform === platform);
  if (!accounts.some(account => account.key === selected[platform])) selected[platform] = accounts[0]?.key || '';
  const account = current();
  const options = accounts.map(entry => new Option(accountName(entry), entry.key));
  $('accounts').replaceChildren(...(options.length ? options : [new Option('尚未识别账号', '')]));
  $('accounts').value = selected[platform];
  $('accounts').disabled = !options.length;
  const all = accountItems();
  const works = publishedInRange(all, range);
  const metrics = observedMetrics(all.map(item => item.metrics));
  const hasPublishedAt = all.some(item => item.publishedAt);
  const columns = [['title', '作品标题']];
  if (hasPublishedAt) columns.push(['publishedAt', '发布时间']);
  columns.push(...metrics);
  if (!columns.some(([field]) => field === sort.field)) {
    sort = { field: hasPublishedAt ? 'publishedAt' : 'title', descending: hasPublishedAt };
  }
  $('summary').textContent = account ? works.length + (range.active ? ' 条符合日期的作品' : ' 条已收录作品')
    + ' · 最近采集 ' + when(account.lastSync) : '等待连接账号';
  $('metrics').replaceChildren(...metricTotals(works, works.length ? metrics : []).map(({ label, total, count }) => {
    const card = element('div');
    card.className = 'card';
    card.append(element('span', label), element('strong', display(count ? total : undefined)));
    if (count < works.length) card.append(element('small', '已获取 ' + count + ' / ' + works.length + ' 条作品'));
    return card;
  }));
  const table = $('works');
  const head = element('tr');
  for (const [field, label] of columns) {
    const th = element('th');
    th.scope = 'col';
    const active = sort.field === field;
    th.setAttribute('aria-sort', active ? (sort.descending ? 'descending' : 'ascending') : 'none');
    const button = element('button', label + (active ? sort.descending ? ' ↓' : ' ↑' : ''));
    button.onclick = () => { sort = { field, descending: !active || !sort.descending }; render(); };
    th.append(button);
    head.append(th);
  }
  table.tHead.replaceChildren(head);
  const filtered = rows(works);
  $('works-count').textContent = number.format(filtered.length) + ' 条作品';
  $('export').disabled = !filtered.length;
  $('ai-open').disabled = !filtered.length || range.invalid;
  $('empty').hidden = range.invalid || !!filtered.length;
  $('empty').textContent = all.length ? '没有匹配的作品。' : '当前账号暂无作品。请在「数据接入」检查连接状态。';
  table.hidden = !filtered.length;
  table.tBodies[0].replaceChildren(...filtered.map(item => {
    const row = element('tr');
    const title = element('td');
    const button = element('button', item.title);
    button.onclick = () => { workId = item.id; detail(); $('detail').scrollIntoView({ block: 'start' }); };
    const entry = element('div');
    entry.className = 'work-entry';
    if (item.coverUrl) {
      const cover = element('img');
      cover.className = 'work-cover';
      cover.alt = '';
      cover.loading = 'lazy';
      cover.referrerPolicy = 'no-referrer';
      cover.addEventListener('error', () => cover.remove(), { once: true });
      cover.src = item.coverUrl;
      entry.append(cover);
    }
    entry.append(button);
    title.append(entry);
    row.append(title);
    if (hasPublishedAt) row.append(element('td', when(item.publishedAt)));
    row.append(...metrics.map(([field]) => element('td', display(item.metrics[field]?.value))));
    return row;
  }));
  if (workId && !works.some(item => item.id === workId)) workId = '';
  detail();
}
function detail() {
  const item = current()?.items['id:' + workId];
  $('detail').hidden = !item;
  if (!item) return;
  $('work-title').textContent = item.title;
  $('work-meta').textContent = [item.publishedAt && '发布 ' + when(item.publishedAt),
    '最近采集 ' + when(item.capturedAt)].filter(Boolean).join(' · ');
  if (item.url) $('work-meta').append(' · ' + item.url);
  const options = [['snapshots', '累计快照'], ['daily', '平台每日数据']].flatMap(([key, label]) => {
    const series = item[key] || {};
    const metrics = observedMetrics(Object.values(series));
    return metrics.length ? [{ key, label, series, metrics }] : [];
  });
  $('work-trend').hidden = !options.length;
  if (!options.length) return;
  const source = options.find(option => option.key === $('series').value) || options[0];
  $('series').replaceChildren(...options.map(option => new Option(option.label, option.key)));
  $('series').value = source.key;
  const metric = $('metric').value;
  $('metric').replaceChildren(...source.metrics.map(([field, label]) => new Option(label, field)));
  if (source.metrics.some(([field]) => field === metric)) $('metric').value = metric;
  const today = new Date(calendar.format(new Date()) + 'T00:00:00+08:00');
  const points = Array.from({ length: 30 }, (_, index) => {
    const date = calendar.format(new Date(+today - (29 - index) * 86400000));
    return [date, source.series[date]?.[$('metric').value]?.value];
  });
  const canvas = $('chart');
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, canvas.width, canvas.height);
  const max = Math.max(1, ...points.map(([, point]) => point ?? 0));
  context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  points.forEach(([, point], index) => {
    if (point === undefined) return;
    const height = Math.max(2, 142 * point / max);
    context.fillRect(index * 28 + 3, 148 - height, 21, height);
  });
  $('trend').tBodies[0].replaceChildren(...points.toReversed().map(([date, value]) => {
    const row = element('tr');
    row.append(element('td', date), element('td', display(value)));
    return row;
  }));
}
function csvCell(value) {
  let text = String(value ?? '');
  if (/^[\s\uFEFF]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}
$('export-form').onsubmit = event => {
  event.preventDefault();
  if (view !== 'content') return;
  const account = current();
  if (!account) return;
  const range = publicationRange();
  if (range.invalid) {
    $('notice').textContent = '发布起始日不能晚于发布截止日。';
    $('export-from').focus();
    return;
  }
  const { from, to } = range;
  const all = accountItems();
  const matching = rows(publishedInRange(all, range));
  if (!matching.length) {
    $('notice').textContent = '当前筛选条件下没有可导出的作品。';
    return;
  }
  const metrics = observedMetrics(all.map(item => item.metrics));
  const columns = [['作品标题', item => item.title]];
  if (all.some(item => item.publishedAt)) columns.push(['发布时间', item => item.publishedAt]);
  columns.push(['作品 ID', item => item.id]);
  if (all.some(item => item.url)) columns.push(['作品链接', item => item.url]);
  columns.push(['采集时间', item => item.capturedAt]);
  columns.push(...metrics.map(([field, label]) => [label, item => item.metrics[field]?.value ?? '未获取']));
  const csv = [columns.map(([label]) => label), ...matching.map(item => columns.map(([, read]) => read(item)))]
    .map(row => row.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const link = element('a');
  link.href = url;
  const period = from || to ? (from || '最早') + '至' + (to || '最新') : calendar.format(new Date());
  link.download = data.platforms[platform].name + '-作品-' + period + '.csv';
  link.click();
  $('notice').textContent = '已导出 ' + matching.length + ' 条作品。';
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
$('accounts').onchange = () => { selected[platform] = $('accounts').value; workId = ''; render(); };
$('search').oninput = render;
$('export-from').onchange = render;
$('export-to').onchange = render;
$('clear-dates').onclick = () => {
  $('export-from').value = '';
  $('export-to').value = '';
  render();
};
$('metric').onchange = detail;
$('series').onchange = detail;
window.addEventListener('workbench-theme-change', () => { if (view === 'content') detail(); });
$('overview').onclick = () => showView('overview');
$('content').onclick = () => showView('content');
$('competitors').onclick=()=>showView('competitors');
$('review').onclick = () => showView('review');
$('connections').onclick = () => showView('connections');
$('mcp-config-show').onclick = async () => {
  try {
    $('mcp-config').value = JSON.stringify(await api('mcp-config'), null, 2);
    $('mcp-config-panel').hidden = false;
  } catch (error) { $('notice').textContent = error.message; }
};
$('mcp-config-copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('mcp-config').value);
    $('notice').textContent = 'MCP 配置已复制。';
  } catch {
    $('mcp-config').focus();
    $('mcp-config').select();
    $('notice').textContent = '请按 Ctrl+C 复制已选中的配置。';
  }
};
$('mcp-config-download').onclick = () => {
  const url = URL.createObjectURL(new Blob([$('mcp-config').value], { type: 'application/json' }));
  const link = element('a');
  link.href = url;
  link.download = 'creator-workbench-mcp.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
$('pair').onclick = async () => {
  try {
    const result = await api('pairing');
    $('token').textContent = result.token;
    $('token').hidden = false;
  } catch (error) { $('notice').textContent = error.message; }
};
$('sync').onclick = async () => {
  if (syncSubmitting || $('sync').disabled) return;
  syncSubmitting = true;
  data.sync = { requestedAt: Date.now(), receivedAt: 0, reports: {} };
  $('notice').textContent = '';
  renderSync();
  try {
    const result = await api('sync', { method: 'POST' });
    data.sync = result.sync;
    $('notice').textContent = '';
    renderSync();
  } catch (error) {
    data.sync = { ...data.sync, error: error.message, completedAt: Date.now() };
    renderSync();
  } finally { syncSubmitting = false; }
};
async function refresh() {
  try {
    const next = await api('dashboard');
    if ($('notice').textContent.startsWith('无法读取本地数据 · ')) $('notice').textContent = '';
    if (syncSubmitting) next.sync = data.sync;
    if (JSON.stringify(next) !== JSON.stringify(data)) { data = next; render(); }
    else renderSync();
    window.WorkbenchReviewPage?.followLink();
  } catch (error) { $('notice').textContent = '无法读取本地数据 · ' + error.message; }
}
refresh();
setInterval(refresh, 4000);
let shareLoaded = false;
function showShare(s) {
  $('share-status').textContent = s.lastError || (s.lastSuccess ? '最近发布 ' + when(s.lastSuccess) + ' · ' + s.workCount + ' 条作品' : s.enabled ? '已开启，等待首次上传' : '自动更新已关闭');
  if (!shareLoaded) { $('share-enabled').checked=s.enabled; $('share-url').value=s.url; $('share-secret').placeholder=s.hasKey?'已安全保存，留空保持原密钥':'首次配置请填写上传密钥'; shareLoaded=true; }
}
async function loadShare() { try { showShare(await api('share')); } catch (e) { $('share-status').textContent=e.message; } }
$('share-form').onsubmit=async e=>{e.preventDefault();try{const s=await api('share/config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled:$('share-enabled').checked,url:$('share-url').value,secret:$('share-secret').value})});$('share-secret').value='';shareLoaded=false;showShare(s);}catch(e){$('share-status').textContent=e.message;}};
$('share-publish').onclick=async()=>{const b=$('share-publish');b.disabled=true;$('share-status').textContent='正在发布…';try{showShare(await api('share/publish',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}));}catch(e){$('share-status').textContent=e.message;}finally{b.disabled=false;}};
