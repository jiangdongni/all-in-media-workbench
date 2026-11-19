const path = require('node:path');
const os = require('node:os');
const { start } = require('./server');
const { createEdgeWakeup } = require('./edge-launcher');

const directory = process.argv[2] || path.join(os.tmpdir(), 'all-in-workbench-dev');
start(directory, 18765, { ensureConnectorBrowser: createEdgeWakeup() })
  .then(({ url }) => console.log(url))
  .catch(error => { console.error(error.message); process.exitCode = 1; });
