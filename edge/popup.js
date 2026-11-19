const token = document.querySelector('#token');
const status = document.querySelector('#status');
document.querySelector('h1').textContent = 'ALL IN 连接器 ' + chrome.runtime.getManifest().version;
function describeSync(response) {
  if (response.historyRunning) return '历史采集任务已排队或正在运行，请在工作台查看进度。';
  const names = { douyin: '抖音', xiaohongshu: '小红书', channels: '视频号', wechat: '公众号' };
  const states = { login: '需要登录', verification: '等待平台验证', waiting: '等待识别账号或数据',
    partial: '采集状态已入库', synced: '采集状态已入库', busy: '采集进行中', unreachable: '页面脚本未响应' };
  return [response.mode === 'managed' ? '后台采集已结束，打开 ' + response.opened + ' 页，回收 ' + response.closed + ' 页，未刷新用户页面'
    : response.mode === 'silent' ? '静默同步已结束，未打开或刷新管理页' : '已刷新 ' + response.count + ' 页，自动打开 ' + response.opened + ' 页，已关闭 ' + response.closed + ' 页', ...response.reports.map(report =>
    names[report.platform] + ' · ' + (report.error || (report.count ? '已入库 ' + report.count + ' 条' + (report.dataKind === 'metadata-only' ? '（仅列表，指标未更新）' : report.dataKind === 'partial-metrics' ? '（部分指标待更新）' : '')
      : report.state === 'waiting' ? (report.account ? '已识别账号，尚未读到作品'
        : report.available ? '已读到 ' + report.available + ' 条作品，等待账号识别' : '尚未读到账号和作品')
        : states[report.state]))
      + (report.platform === 'channels' && report.state === 'waiting'
        ? '（页面接口 ' + (report.videoRoutes?.join('、') || '未观察到') + '）' : '')
  )].join('。');
}
async function action(type) {
  if (type === 'sync') status.textContent = '正在后台读取当前账号与作品数据…';
  try {
    const health = await chrome.runtime.sendMessage({ type: 'worker-health' });
    if (health?.type === 'worker-health' && !health.ready) throw new Error('连接器后台启动失败 · ' + (health.error || '请查看扩展错误记录'));
    const response = await chrome.runtime.sendMessage({ type });
    if (!response) throw new Error('扩展没有返回同步结果');
    status.textContent = !response.ok ? response.error
      : response.historyRunning ? '历史采集任务正在启动或运行，请在工作台查看进度。'
      : type === 'sync' ? describeSync(response) : '已连接本机工作台';
  } catch (error) {
    status.textContent = /Receiving end does not exist|Could not establish connection/i.test(error.message)
      ? '连接器后台未能启动，尚未开始采集。请在 Edge 扩展页查看此连接器的错误记录。'
      : error.message;
  }
}
chrome.storage.local.get({ token: '' }).then(data => {
  token.value = data.token;
  if (data.token) action('ping');
});
document.querySelector('#pair').addEventListener('submit', async event => {
  event.preventDefault();
  await chrome.storage.local.set({ token: token.value.trim() });
  await action('ping');
});
document.querySelector('#sync').addEventListener('click', () => action('sync'));
