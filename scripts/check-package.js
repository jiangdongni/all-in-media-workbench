const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(process.argv[2] || 'dist');
const product = require('../package.json').build.productName;
function find(directory, depth = 0) {
  if (depth > 5) return;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isFile() && entry.name === 'app.asar') return full;
    if (entry.isDirectory()) { const found = find(full, depth + 1); if (found) return found; }
  }
}
const archive = find(root);
if (!archive) throw Error('Built app.asar not found');
const executable = process.platform === 'darwin' ? path.join(path.dirname(path.dirname(archive)), 'MacOS', product)
  : path.join(path.dirname(path.dirname(archive)), process.platform === 'win32' ? product + '.exe' : 'all-in');
execFileSync(executable, [path.join(__dirname, 'check-runtime.cjs'), archive], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit', windowsHide: true, timeout: 45000
});
