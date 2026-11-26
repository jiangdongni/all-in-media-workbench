const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const archive = process.argv[2];
const { start } = require(archive + '/desktop/server.js');
(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'all-in-release-check-'));
  let app;
  try {
    app = await start(directory, 0);
    const read = route => fetch(app.url + route).then(response => response.json());
    for (const file of ['ui/index.html', 'ui/style.css']) {
      const hash = bytes => createHash('sha256').update(bytes).digest('hex');
      assert.equal(hash(fs.readFileSync(archive + '/' + file)), hash(fs.readFileSync(path.join(__dirname, '..', file))), 'Packaged UI differs from source: ' + file);
    }
    const dashboard = await read('api/dashboard');
    assert.equal(dashboard.accounts.length, 0);
    assert.equal(dashboard.status.length, 0);
    assert.equal(dashboard.schedule.enabled, false);
    for (const asset of ['', 'app.js', 'ai.js', 'ai-report-text.js', 'style.css', 'theme.js', 'logos/douyin.ico', 'logos/channels.png', 'logos/wechat.png', 'logos/xiaohongshu.ico']) {
      assert.equal((await fetch(app.url + asset)).status, 200);
    }
    assert.equal((await read('api/ai/config')).configured, false);
    const saved = await fetch(app.url + 'api/settings', { method: 'POST', headers: {
      Origin: app.url.slice(0, -1), 'Content-Type': 'application/json'
    }, body: JSON.stringify({ enabled: true, intervalMinutes: 1440 }) });
    assert.equal(saved.status, 200);
    const config = await read('api/mcp-config');
    const token = config.mcpServers['creator-workbench'].headers.Authorization;
    assert(token.startsWith('Bearer '));
    await new Promise(resolve => app.server.close(resolve));
    const before = JSON.parse(fs.readFileSync(path.join(directory, 'workbench.json')));
    app = await start(directory, 0);
    const after = JSON.parse(fs.readFileSync(path.join(directory, 'workbench.json')));
    assert.equal(before.token, after.token);
    assert.equal(before.mcpToken, after.mcpToken);
    assert.equal(after.schedule.enabled, true);
    assert.equal(after.schedule.intervalMinutes, 1440);
    console.log(JSON.stringify({ packagedRuntime: 'passed', platform: process.platform, arch: process.arch,
      emptyUser: true, assets: true, uiMatchesSource: true, schedulePersistence: true, independentCredentials: true }));
  } finally { if (app?.server.listening) await new Promise(resolve => app.server.close(resolve)); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
