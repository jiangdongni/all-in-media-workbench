const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { start } = require('../desktop/server');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');

test('MCP authenticates, isolates accounts and matches date-filtered data including zeros and gaps', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'workbench-mcp-'));
  const key = 'douyin:one';
  const metric = value => ({ value, label: '播放量', scope: 'cumulative' });
  const work = (id, publishedAt, metrics) => ({ id, title: id, publishedAt, metrics, snapshots: {}, daily: {} });
  const store = { token: 'extension-only', status: {}, accounts: {
    [key]: { key, id: 'one', platform: 'douyin', name: '账号一', lastSync: '', items: {
      'id:before': work('before', '2025-12-31T15:59:59Z', { plays: metric(100) }),
      'id:start': work('start', '2025-12-31T16:00:00Z', { plays: metric(0) }),
      'id:end': work('end', '2026-01-01T15:59:59Z', { plays: metric(5) }),
      'id:after': work('after', '2026-01-01T16:00:00Z', {}),
      'id:unknown': work('unknown', '', {})
    } },
    'douyin:two': { key: 'douyin:two', id: 'two', platform: 'douyin', name: '账号二', lastSync: '',
      items: { 'id:start': work('start', '2026-01-01T00:00:00Z', { plays: metric(999) }) } }
  } };
  store.accounts[key].items['id:start'].snapshots['2026-01-01'] = { plays: metric(0) };
  await fs.writeFile(path.join(directory, 'workbench.json'), JSON.stringify(store));
  let server, client;
  try {
    let running = await start(directory, 0);
    server = running.server;
    let url = running.url;
    assert.equal((await fetch(url + 'mcp')).status, 401);
    assert.equal((await fetch(url + 'mcp', { headers: { Authorization: 'Bearer extension-only' } })).status, 401);
    assert.equal((await fetch(url + 'api/mcp-config', { headers: { Origin: 'https://example.com' } })).status, 403);
    const config = await (await fetch(url + 'api/mcp-config')).json();
    const connection = config.mcpServers['creator-workbench'];
    assert.equal(connection.type, 'streamableHttp');
    assert(!JSON.stringify(config).includes('extension-only'));
    client = new Client({ name: 'workbench-test', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(connection.url), { requestInit: { headers: connection.headers } }));
    const { tools } = await client.listTools();
    assert.equal(tools.length, 4);
    assert(tools.every(tool => tool.annotations.readOnlyHint));
    const call = async (name, args) => {
      const response = await client.callTool({ name, arguments: args });
      assert(!response.isError, response.content[0]?.text);
      return response.structuredContent;
    };
    const accounts = await call('list_accounts', {});
    assert.equal(accounts.accounts.length, 2);
    const filter = { accountKey: key, from: '2026-01-01', to: '2026-01-01' };
    const page = await call('query_works', { ...filter, sortBy: 'plays', limit: 1 });
    assert.equal(page.total, 2);
    assert.equal(page.works[0].id, 'end');
    assert.equal(page.nextOffset, 1);
    const second = await call('query_works', { ...filter, sortBy: 'plays', limit: 1, offset: 1 });
    assert.equal(second.works[0].id, 'start');
    assert.equal(second.works[0].metrics.plays.value, 0);
    assert.equal(second.works[0].metrics.likes.value, null);
    const summary = await call('summarize_metrics', filter);
    assert.equal(summary.accounts[0].workCount, 2);
    assert.equal(summary.accounts[0].metrics.plays.total, 5);
    assert.equal(summary.accounts[0].metrics.plays.acquired, 2);
    assert.equal(summary.accounts[0].metrics.likes.total, null);
    const trend = await call('get_work_trend', { accountKey: key, workId: 'start', metric: 'plays',
      series: 'snapshots', from: '2026-01-01', to: '2026-01-02' });
    assert.equal(trend.points[0].observation.value, 0);
    assert.equal(trend.points[1].observation, null);
    for (const args of [{ ...filter, to: '2025-01-01' }, { ...filter, from: '2026-02-30' },
      { accountKey: key, platform: 'wechat' }]) {
      assert.equal((await client.callTool({ name: 'query_works', arguments: args })).isError, true);
    }
    assert.equal((await client.callTool({ name: 'delete_account', arguments: {} })).isError, true);
    // Each request sees the latest committed store, including updates after initialization.
    const ingest = await fetch(url + 'api/ingest', { method: 'POST', headers: {
      'Content-Type': 'application/json', Authorization: 'Bearer extension-only'
    }, body: JSON.stringify({ platform: 'douyin', profile: 'test', state: 'partial',
      account: { id: 'one', name: '更新账号' }, items: [] }) });
    assert.equal(ingest.status, 200);
    assert.equal((await call('list_accounts', { platform: 'douyin' })).accounts[0].name, '更新账号');
    await client.close();
    await new Promise(resolve => server.close(resolve));
    running = await start(directory, 0);
    server = running.server;
    const again = await (await fetch(running.url + 'api/mcp-config')).json();
    assert.deepEqual(again.mcpServers['creator-workbench'].headers, connection.headers);
  } finally {
    await client?.close();
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    await fs.rm(directory, { recursive: true, force: true });
  }
});
