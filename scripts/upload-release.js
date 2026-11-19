const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
(async () => {
  const token = process.env.GITHUB_TOKEN, repository = process.env.GITHUB_REPOSITORY;
  const tag = process.argv[2] === 'auto' ? 'v' + require('../package.json').version : process.argv[2], directory = path.resolve(process.argv[3]);
  if (!token || !/^[\w.-]+\/[\w.-]+$/.test(repository || '') || !/^v[\d.]+$/.test(tag)) throw Error('Release context missing');
  const headers = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'User-Agent': 'ALL-IN-build' };
  const response = await fetch('https://api.github.com/repos/' + repository + '/releases?per_page=100', { headers });
  const releases = await response.json();
  const release = Array.isArray(releases) && releases.find(item => item.tag_name === tag && item.draft === true);
  if (!response.ok || !release) throw Error('Expected an existing draft test release');
  const files = fs.readdirSync(directory).filter(name => /^ALL-IN-[\d.]+-(Windows|macOS|Linux)-(x64|arm64)\.zip$/.test(name));
  if (files.length !== 1) throw Error('Expected one share ZIP');
  const name = files[0], bytes = fs.readFileSync(path.join(directory, name));
  const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
  const uploaded = await fetch(release.upload_url.replace(/\{.*$/, '') + '?name=' + encodeURIComponent(name), {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/zip', 'Content-Length': String(bytes.length) },
    body: bytes, signal: AbortSignal.timeout(300000)
  });
  const asset = await uploaded.json();
  if (!uploaded.ok || asset.state !== 'uploaded' || asset.size !== bytes.length || asset.digest && asset.digest !== digest) {
    throw Error('Release upload failed: ' + (asset.message || name));
  }
  console.log('Uploaded and checked ' + name + ' (' + bytes.length + ' bytes)');
})().catch(error => { console.error(error.message); process.exitCode = 1; });
