const { app, BrowserWindow, dialog, safeStorage, net } = require('electron');
const { start } = require('./server');
const { createEdgeWakeup, openEdge } = require('./edge-launcher');
const { createStartup } = require('./startup');
const { createAiSecrets } = require('./ai-secrets');
const dataArgument = process.argv.find(value => value.startsWith('--data-dir='));

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.whenReady().then(async () => {
    const { url } = await start(dataArgument ? dataArgument.slice('--data-dir='.length) : app.getPath('userData'), 18765, {
      aiSecrets: createAiSecrets(safeStorage),
      shareRequest: (url, init) => net.fetch(url, init),
      startup: createStartup(app),
      ensureConnectorBrowser: createEdgeWakeup()
    });
    const window = new BrowserWindow({
      width: 1320, height: 860, minWidth: 880, minHeight: 600, backgroundColor: '#f6f5f1',
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
    });
    window.removeMenu();
    const loginPages = new Set(['https://creator.douyin.com/creator-micro/content/manage',
      'https://creator.xiaohongshu.com/new/note-manager', 'https://channels.weixin.qq.com/platform/post/list', 'https://mp.weixin.qq.com/']);
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (loginPages.has(url)) openEdge(url).catch(error => dialog.showErrorBox('无法打开平台', error.message));
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event, destination) => {
      if (destination !== url) event.preventDefault();
    });
    app.on('second-instance', () => { window.restore(); window.focus(); });
    await window.loadURL(url);
  }).catch(error => {
    dialog.showErrorBox('工作台启动失败', error.message);
    app.quit();
  });
  app.on('window-all-closed', () => app.quit());
}
