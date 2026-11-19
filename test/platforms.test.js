const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createEdgeLauncher } = require('../desktop/edge-launcher');
const { createStartup, desktopArgument } = require('../desktop/startup');

test('Edge launch uses native macOS app selection and does not pass a URL through a shell', async () => {
  const calls=[]; const edge=createEdgeLauncher({ platform:'darwin', execute:async(...args)=>{calls.push(args);return{stdout:'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge\n'};} });
  assert.equal(await edge.running(),true);
  await edge.open('https://mp.weixin.qq.com/');
  assert.deepEqual(calls.at(-1).slice(0,2),['/usr/bin/open',['-a','Microsoft Edge','https://mp.weixin.qq.com/']]);
  await assert.rejects(edge.open('file:///etc/passwd'),/无效/);
  const missing=createEdgeLauncher({platform:'darwin',execute:async()=>{throw Error('not installed');}});
  await assert.rejects(missing.open(),/已安装 Edge/);
});

test('Linux launches the installed Edge executable with an inactive data argument', async () => {
  let called;
  const edge=createEdgeLauncher({platform:'linux',execute:async()=>({stdout:'/opt/microsoft/msedge/msedge\n'}),
    exists:p=>p==='/usr/bin/microsoft-edge-stable',spawnProcess:(file,args,options)=>{
      called={file,args,options}; const child=new EventEmitter();child.unref=()=>{};
      queueMicrotask(()=>child.emit('spawn'));return child;
    }});
  assert.equal(await edge.running(),true);await edge.open();
  assert.equal(called.file,'/usr/bin/microsoft-edge-stable');assert.deepEqual(called.args,['about:blank']);assert.equal(called.options.stdio,'ignore');
  assert.equal(await createEdgeLauncher({platform:'linux',execute:async()=>({stdout:'/usr/bin/firefox\n'})}).running(),false);
});

test('Windows resolves Edge paths correctly on ARM64 as well as x64', async () => {
  let file;
  const edge=createEdgeLauncher({platform:'win32',env:{PROGRAMFILES:'C:\\Program Files'},exists:()=>true,
    spawnProcess:p=>{file=p;const child=new EventEmitter();child.unref=()=>{};queueMicrotask(()=>child.emit('spawn'));return child;}});
  await edge.open();assert.equal(file,'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe');
});

test('macOS login item uses macOS settings and reports a failure without claiming it succeeded', () => {
  let enabled=false;const app={isPackaged:true,getLoginItemSettings:()=>({openAtLogin:enabled}),setLoginItemSettings:s=>{assert.equal(s.path,undefined);enabled=s.openAtLogin;}};
  const startup=createStartup(app,'/Applications/ALL IN.app/Contents/MacOS/ALL IN',{platform:'darwin'});
  startup.set(true);assert.equal(startup.get().enabled,true);startup.set(false);assert.equal(startup.get().enabled,false);
});

test('Linux startup writes only its own desktop entry and handles executable spaces and percent signs', () => {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'all-in-autostart-'));
  const app={isPackaged:true};const startup=createStartup(app,'/home/me/ALL IN 100%.AppImage',{platform:'linux',env:{XDG_CONFIG_HOME:path.join(home,'config')},home});
  const file=path.join(home,'config','autostart','all-in-workbench.desktop');
  assert.equal(startup.get().enabled,false);startup.set(true);assert.equal(startup.get().enabled,true);
  assert(fs.readFileSync(file,'utf8').includes('Exec="/home/me/ALL IN 100%%.AppImage"'));
  const other=path.join(path.dirname(file),'other.desktop');fs.writeFileSync(other,'keep');
  startup.set(false);assert.equal(startup.get().enabled,false);assert.equal(fs.readFileSync(other,'utf8'),'keep');
  assert.throws(()=>desktopArgument('/bad\npath'),/无效/);
});
