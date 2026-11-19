const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs');
const path = require('node:path');
const exec = promisify(execFile);

async function edgeRunning() {
  if (process.platform !== 'win32') return null;
  try {
    const { stdout } = await exec('tasklist.exe', ['/FI', 'IMAGENAME eq msedge.exe', '/FO', 'CSV', '/NH'],
      { windowsHide: true, timeout: 3000, maxBuffer: 512000 });
    return /^"msedge\.exe"\s*,/im.test(stdout);
  } catch { return null; }
}

async function launchEdge() {
  const candidates = [process.env['PROGRAMFILES(X86)'], process.env.PROGRAMFILES, process.env.LOCALAPPDATA]
    .filter(Boolean).map(directory => path.join(directory, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
  const executable = candidates.find(file => fs.existsSync(file));
  if (!executable) throw new Error('找不到 Microsoft Edge，请先安装或手动启动 Edge');
  await new Promise((resolve, reject) => {
    const child = spawn(executable, ['about:blank'], { detached: true, stdio: 'ignore', windowsHide: true });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

function createEdgeWakeup({ probe = edgeRunning, launch = launchEdge } = {}) {
  let active;
  return function ensureEdge({ recentConnector = false } = {}) {
    active ??= (async () => {
      const running = await probe();
      // A heartbeat alone isn't enough: Edge may have closed just afterwards.
      if (recentConnector && running !== false) return { opened: false };
      await launch();
      return { opened: true };
    })().finally(() => { active = undefined; });
    return active;
  };
}

module.exports = { createEdgeWakeup, edgeRunning };
