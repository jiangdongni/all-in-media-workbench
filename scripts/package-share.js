const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { zipSync } = require('fflate');
const root = path.resolve(__dirname, '..');
const { version } = require('../package.json');
const binaryDirectory = path.resolve(process.argv[2] || path.join(root, 'dist'));
const outputDirectory = path.resolve(process.argv[3] || path.join(root, 'dist', 'share'));
const platform = process.argv[4] || process.platform;
const arch = process.argv[5] || process.arch;
const labels = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };
if (!labels[platform] || !['x64', 'arm64'].includes(arch) || platform === 'linux' && arch !== 'x64') throw Error('Unsupported release target');
const name = `ALL-IN-${version}-${labels[platform]}-${arch}`;
const target = path.join(outputDirectory, name);
fs.mkdirSync(target, { recursive: true });
const copy = (source, destination) => { fs.mkdirSync(path.dirname(destination), { recursive: true }); fs.copyFileSync(source, destination); };
const extensionFiles = ['manifest.json', 'worker.js', 'background.js', 'adapters.js', 'metrics.js', 'managed.js',
  'popup.html', 'popup.js', 'popup.css', 'generated/bridge.js', 'generated/content.js'];
for (const file of extensionFiles) copy(path.join(root, 'edge', file), path.join(target, 'Edge-Connector', file));
const manifest = JSON.parse(fs.readFileSync(path.join(target, 'Edge-Connector', 'manifest.json')));
for (const entry of manifest.content_scripts) for (const script of entry.js) {
  if (!fs.existsSync(path.join(target, 'Edge-Connector', script))) throw Error('Missing extension script: ' + script);
}
const binaries = platform === 'win32' ? [`ALL-IN-${version}-${arch}-Setup.exe`]
  : platform === 'darwin' ? [`ALL-IN-${version}-macOS-${arch}.dmg`]
  : [`ALL-IN-${version}-Linux-${arch}.AppImage`, `ALL-IN-${version}-Linux-${arch}.deb`];
for (const file of binaries) copy(path.join(binaryDirectory, file), path.join(target, file));
for (const file of ['使用教程.html', '快速开始.txt']) copy(path.join(root, 'docs', file), path.join(target, file));
copy(path.join(root, 'CHANGELOG.md'), path.join(target, '更新记录.md'));
fs.writeFileSync(path.join(target, '此版本说明.txt'), `ALL IN ${version} · ${labels[platform]} ${arch}\n跨系统测试版。该包只适用于文件名所示系统与架构。\n已检查的内容以 GitHub 构建记录为准，未完成此系统四个平台的真实登录采集验收。\n${platform === 'darwin' ? 'Mac 测试版未配置 Developer ID 签名和 Apple 公证，系统可能阻止打开；开机启动也可能不生效。正式分发还需要签名、公证及实机验收。\n' : ''}${platform === 'linux' ? 'AppImage 使用前需在文件属性中允许作为程序执行。不同发行版可能需要 FUSE 支持；.deb 适合 Debian/Ubuntu 系发行版。自动启动要求桌面环境支持 XDG Autostart。\n' : ''}插件仍需首次手动加载，再登录自己的平台账号。详见使用教程。\n`);
const entries = {};
function collect(directory, prefix) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name), relative = prefix + entry.name;
    if (entry.isDirectory()) collect(absolute, relative + '/');
    else if (entry.name !== 'SHA256SUMS.txt') entries[relative] = new Uint8Array(fs.readFileSync(absolute));
  }
}
collect(target, name + '/');
const hashes = Object.entries(entries).map(([file, bytes]) => createHash('sha256').update(bytes).digest('hex') + '  ' + file.slice(name.length + 1)).join('\n') + '\n';
fs.writeFileSync(path.join(target, 'SHA256SUMS.txt'), hashes);
entries[name + '/SHA256SUMS.txt'] = new TextEncoder().encode(hashes);
const zip = path.join(outputDirectory, name + '.zip');
fs.writeFileSync(zip, zipSync(entries, { level: 0 }));
console.log(JSON.stringify({ folder: target, zip, version, connectorVersion: manifest.version, platform, arch }));
