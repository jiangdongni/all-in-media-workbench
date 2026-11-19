const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs');
const path = require('node:path');
const exec = promisify(execFile);

function createEdgeLauncher({ platform = process.platform, env = process.env, exists = fs.existsSync,
  execute = exec, spawnProcess = spawn } = {}) {
  async function running() {
    try {
      if (platform === 'win32') {
        const { stdout } = await execute('tasklist.exe', ['/FI', 'IMAGENAME eq msedge.exe', '/FO', 'CSV', '/NH'],
          { windowsHide: true, timeout: 3000, maxBuffer: 512000 });
        return /^"msedge\.exe"\s*,/im.test(stdout);
      }
      if (platform === 'darwin' || platform === 'linux') {
        const { stdout } = await execute('/bin/ps', ['-A', '-o', 'comm='], { timeout: 3000, maxBuffer: 1024000 });
        return platform === 'darwin' ? /(?:^|\/)Microsoft Edge\s*$/m.test(stdout)
          : /(?:^|\/)(?:microsoft-edge(?:-stable)?|msedge)\s*$/m.test(stdout);
      }
      return null;
    } catch { return null; }
  }
  async function open(address = 'about:blank') {
    if (address !== 'about:blank') {
      const parsed = new URL(address);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('浏览器地址无效');
    }
    if (platform === 'darwin') {
      try { await execute('/usr/bin/open', ['-a', 'Microsoft Edge', address], { timeout: 10000 }); }
      catch { throw new Error('无法打开 Microsoft Edge，请确认已安装 Edge'); }
      return;
    }
    const candidates = platform === 'win32'
      ? [env['PROGRAMFILES(X86)'], env.PROGRAMFILES, env.LOCALAPPDATA].filter(Boolean)
        .map(directory => path.win32.join(directory, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
      : platform === 'linux' ? ['/usr/bin/microsoft-edge-stable', '/usr/bin/microsoft-edge', '/opt/microsoft/msedge/msedge'] : [];
    const executable = candidates.find(file => exists(file));
    if (!executable) throw new Error('找不到 Microsoft Edge，请先安装或手动启动 Edge');
    await new Promise((resolve, reject) => {
      const child = spawnProcess(executable, [address], { detached: true, stdio: 'ignore', windowsHide: true });
      child.once('error', reject);
      child.once('spawn', () => { child.unref(); resolve(); });
    });
  }
  return { running, open };
}
const launcher = createEdgeLauncher();
const edgeRunning = () => launcher.running();
const openEdge = address => launcher.open(address);
function createEdgeWakeup({ probe = edgeRunning, launch = () => openEdge() } = {}) {
  let active;
  return function ensureEdge({ recentConnector = false } = {}) {
    active ??= (async () => {
      const running = await probe();
      if (recentConnector && running !== false) return { opened: false };
      await launch();
      return { opened: true };
    })().finally(() => { active = undefined; });
    return active;
  };
}
module.exports = { createEdgeWakeup, createEdgeLauncher, edgeRunning, openEdge };
