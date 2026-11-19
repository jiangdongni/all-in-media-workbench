const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const { version } = require('../package.json');
const binaryDirectory = path.resolve(process.argv[2] || path.join(root, 'dist'));
const outputDirectory = path.resolve(process.argv[3] || path.join(root, 'dist', 'share'));
const name = `ALL-IN-${version}-Windows-x64`;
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
copy(path.join(binaryDirectory, `ALL-IN-${version}-x64-Setup.exe`), path.join(target, `ALL-IN-${version}-x64-Setup.exe`));
for (const file of ['使用教程.html', '快速开始.txt']) copy(path.join(root, 'docs', file), path.join(target, file));
copy(path.join(root, 'CHANGELOG.md'), path.join(target, '更新记录.md'));
function checksums(directory, prefix = '') {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const relative = prefix + entry.name;
    const absolute = path.join(directory, entry.name);
    if (entry.name === 'SHA256SUMS.txt') return [];
    return entry.isDirectory() ? checksums(absolute, relative + '/')
      : [createHash('sha256').update(fs.readFileSync(absolute)).digest('hex') + '  ' + relative];
  });
}
fs.writeFileSync(path.join(target, 'SHA256SUMS.txt'), checksums(target).join('\n') + '\n');
const zip = path.join(outputDirectory, name + '.zip');
if (fs.existsSync(zip)) fs.unlinkSync(zip);
// Arguments are passed through environment variables, never interpolated into shell code.
execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
  'Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory($env:ALL_IN_SHARE_FOLDER, $env:ALL_IN_SHARE_ZIP, [IO.Compression.CompressionLevel]::Optimal, $true)'], {
  env: { ...process.env, ALL_IN_SHARE_FOLDER: target, ALL_IN_SHARE_ZIP: zip }, windowsHide: true, stdio: 'inherit'
});
console.log(JSON.stringify({ folder: target, zip, version, connectorVersion: manifest.version }));
