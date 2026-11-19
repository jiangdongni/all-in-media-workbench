const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {buildReview,validateResult,createReviewService,endpointInfo}=require('../desktop/ai-review');
const {createAiSecrets}=require('../desktop/ai-secrets');
const {start}=require('../desktop/server');
const stamp='2026-11-19T04:00:00.000Z';
const observation=value=>({value,capturedAt:stamp});
function fixture(){return {token:'fixture-connector-token',accounts:{
 'douyin:own':{key:'douyin:own',id:'own',platform:'douyin',name:'测试品牌',lastSync:stamp,items:{
  'id:a':{id:'a',title:'操作教程',publishedAt:'2026-11-18T16:00:00Z',capturedAt:stamp,metrics:{plays:observation(100),likes:observation(0),favorites:observation(10)}},
  'id:b':{id:'b',title:'客户案例',publishedAt:'2026-11-19T02:00:00Z',capturedAt:stamp,metrics:{plays:observation(200),likes:observation(8)}},
  'id:c':{id:'c',title:'日期边界之外',publishedAt:'2026-11-18T15:59:59Z',capturedAt:stamp,metrics:{plays:observation(999)}},
  'id:d':{id:'d',title:'未知日期',capturedAt:stamp,metrics:{plays:observation(55)}}}},
 'douyin:other':{key:'douyin:other',id:'other',platform:'douyin',name:'其他账号',items:{'id:a':{id:'a',title:'不应混入',publishedAt:stamp,metrics:{plays:observation(999999)}}}}},status:{}};}
const selection={platform:'douyin',accountKey:'douyin:own',from:'2026-11-19',to:'2026-11-19'};
const result=()=>({summary:'模拟报告，仅验证数据流程。',highlights:[{title:'有依据的表现',explanation:'请查看本地保存的作品与指标。',evidence:['W001:plays','S:plays']}],hypotheses:[],experiments:[{title:'小规模测试',action:'继续比较同类作品，原因仍需验证。',measure:'观察已获取的播放量与收藏。',evidence:['S:plays']}],limitations:['仅依据标题与指标，未分析视频内容。']});
const response=output=>new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(output)}}]}),{status:200,headers:{'Content-Type':'application/json'}});
function encryption(){const key=crypto.randomBytes(32);return {available:async()=>true,
 seal:async text=>{const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);return Buffer.concat([iv,cipher.update(text,'utf8'),cipher.final(),cipher.getAuthTag()]).toString('base64');},
 open:async text=>{const bytes=Buffer.from(text,'base64'),dec=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));dec.setAuthTag(bytes.subarray(-16));return Buffer.concat([dec.update(bytes.subarray(12,-16)),dec.final()]).toString('utf8');}};}
async function complete(service,id){for(let i=0;i<100;i++){const job=service.job(id);if(job.state!=='running')return job;await delay(10);}throw Error('Mock job did not finish');}

test('AI packet respects account, timezone, missing values, real zero and frozen evidence without sending IDs or links',()=>{
 const store=fixture(),packet=buildReview(store,selection,stamp);
 assert.equal(packet.payload.works.length,2);assert.equal(packet.missingDateExcluded,1);
 const plays=packet.metrics.find(x=>x.field==='plays');assert.equal(plays.total,300);assert.equal(plays.median,150);
 assert.equal(plays.leaders[0].value,200);assert.equal(plays.leaders[0].workRef,'W001');
 const favorites=packet.metrics.find(x=>x.field==='favorites');assert.equal(favorites.covered,1);assert.equal(favorites.missing,1);
 const likes=packet.payload.works.find(w=>w.title==='操作教程').metrics.likes;assert.equal(likes,0);
 assert.equal(packet.payload.works.find(w=>w.title==='客户案例').metrics.favorites,undefined);
 assert(!JSON.stringify(packet.payload).includes('douyin:own'));assert(!JSON.stringify(packet.payload).includes('不应混入'));
 assert.equal(Object.values(packet.evidence).find(e=>e.label.includes('每千次')&&e.metric==='favorites').value,100);
 store.accounts['douyin:own'].items['id:a'].metrics.plays.value=999;
 assert.equal(packet.metrics.find(x=>x.field==='plays').total,300);
 assert.throws(()=>buildReview(store,{...selection,platform:'wechat'}),/匹配/);
 assert.throws(()=>buildReview(store,{...selection,from:'2026-02-30'}));
 assert.equal(buildReview(store,{...selection,search:'教程'},stamp).payload.works.length,1);
});

test('metrics from different collection times are not combined into ratios and WeChat counters stay separate',()=>{
 const store=fixture();store.accounts['douyin:own'].items['id:a'].metrics.favorites.capturedAt='2026-11-18T04:00:00Z';
 assert(!Object.values(buildReview(store,selection,stamp).evidence).some(e=>e.ref.includes('per1000:favorites')));
 store.accounts['wechat:own']={key:'wechat:own',id:'own',platform:'wechat',name:'公众号',items:{'id:1:1':{id:'1:1',title:'文章',publishedAt:stamp,capturedAt:stamp,metrics:{readCount:observation(200),readUsers:observation(100),likes:observation(5),wow:observation(2)}}}};
 const packet=buildReview(store,{platform:'wechat',accountKey:'wechat:own'},stamp);
 assert.equal(packet.metrics.find(x=>x.field==='readCount').total,200);assert.equal(packet.metrics.find(x=>x.field==='readUsers').total,100);
 assert.equal(packet.metrics.find(x=>x.field==='likes').total,5);assert.equal(packet.metrics.find(x=>x.field==='wow').total,2);
});

test('AI findings reject references outside the approved snapshot and invalid report schemas',()=>{
 const packet=buildReview(fixture(),selection,stamp),valid=result();assert.equal(validateResult(JSON.stringify(valid),packet).highlights.length,1);
 valid.highlights[0].evidence=['W999:plays'];assert.throws(()=>validateResult(JSON.stringify(valid),packet),/之外/);
 assert.throws(()=>validateResult('{"summary":"只有空泛总结"}',packet),/格式/);
 assert.throws(()=>endpointInfo('https://service.example/path?key=secret'),/不要放密钥/);
 assert.throws(()=>endpointInfo('http://remote.example/chat'),/HTTPS/);
 assert.equal(endpointInfo('http://127.0.0.1:12345/v1/chat/completions').local,true);
});

test('preview does not call a model; one approved snapshot creates one report, preserves history and never exposes the API key',async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'all-in-ai-')),secrets=encryption(),store=fixture();let calls=0,sent;
 const request=async(endpoint,options)=>{calls++;assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Bearer sensitive-key-fixture');sent=JSON.parse(options.body);await delay(30);return response(result());};
 let service=createReviewService(directory,{getStore:()=>store,secrets,request});
 try{
  await service.saveConfig({name:'模拟服务',endpoint:'https://model.example.invalid/v1/chat/completions',model:'mock-only',apiKey:'sensitive-key-fixture'});
  assert(!JSON.stringify(await service.publicConfig()).includes('sensitive-key-fixture'));
  assert(!(await fs.readFile(path.join(directory,'ai-config.json'),'utf8')).includes('sensitive-key-fixture'));
  const preview=await service.preview(selection);assert.equal(calls,0);
  const [first,second]=await Promise.all([service.generate(preview.id,true),service.generate(preview.id,true)]);assert.equal(first.id,second.id);
  assert.equal((await service.publicConfig()).activeJobId,first.id);
  store.accounts['douyin:own'].items['id:a'].metrics.plays.value=90000;
  const job=await complete(service,first.id);assert.equal(job.state,'completed');assert.equal(calls,1);
  assert.equal((await service.publicConfig()).activeJobId,'');
  assert(!JSON.stringify(sent).includes('sensitive-key-fixture'));assert(!JSON.stringify(sent).includes('Bearer'));
  const report=service.readReport(job.reportId,'douyin:own');assert.equal(report.packet.payload.statistics.find(x=>x.field==='plays').total,300);
  assert(!JSON.stringify(report).includes('sensitive-key-fixture'));
  assert.throws(()=>service.readReport(job.reportId,'douyin:other'),/此账号/);
  assert.equal(service.list('douyin:other').length,0);
  service.close();service=createReviewService(directory,{getStore:()=>store,secrets,request});
  assert.equal(service.list('douyin:own').length,1);assert.equal((await service.publicConfig()).configured,true);
  assert.equal(service.readReport(job.reportId,'douyin:own').packet.payload.statistics.find(x=>x.field==='plays').total,300);
 }finally{service.close();await fs.rm(directory,{recursive:true,force:true});}
});

test('changing the destination invalidates consent, untrusted model errors are redacted and bad citations are not saved',async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'all-in-ai-fail-'));let calls=0;
 const service=createReviewService(directory,{getStore:fixture,secrets:encryption(),request:async()=>{calls++;throw Error('模型返回 sensitive-key-fixture');}});
 try{
  await service.saveConfig({name:'本地测试',endpoint:'http://127.0.0.1:12345/v1/chat/completions',model:'mock'});
  const old=await service.preview(selection);
  await service.saveConfig({name:'本地测试',endpoint:'http://127.0.0.1:12346/v1/chat/completions',model:'mock'});
  await assert.rejects(service.generate(old.id,true),/配置已改变/);assert.equal(calls,0);
  const preview=await service.preview(selection),job=await service.generate(preview.id,true),done=await complete(service,job.id);
  assert.equal(done.state,'failed');assert(!done.error.includes('sensitive-key-fixture'));assert.equal(service.list('douyin:own').length,0);
 }finally{service.close();await fs.rm(directory,{recursive:true,force:true});}
});

test('AI HTTP routes enforce origin and the full preview/generate/history flow stays isolated from MCP and connector data',async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'all-in-ai-http-'));await fs.writeFile(path.join(directory,'workbench.json'),JSON.stringify(fixture()));let calls=0;
 const app=await start(directory,0,{aiRequest:async()=>{calls++;return response(result());}});
 const post=(route,data,origin=app.url.slice(0,-1))=>fetch(app.url+'api/ai/'+route,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(data)});
 try{
  assert.equal((await post('config',{name:'本地测试',endpoint:'http://127.0.0.1:12345/v1/chat/completions',model:'mock'},'https://untrusted.invalid')).status,403);
  assert.equal((await post('config',{name:'本地测试',endpoint:'http://127.0.0.1:12345/v1/chat/completions',model:'mock'})).status,200);
  const preview=await(await post('preview',selection)).json();assert.equal(calls,0);
  assert.equal((await post('generate',{previewId:preview.id})).status,400);assert.equal(calls,0);
  const job=await(await post('generate',{previewId:preview.id,consent:true})).json();
  let done;for(let i=0;i<100;i++){done=await(await fetch(app.url+'api/ai/job?id='+job.id)).json();if(done.state!=='running')break;await delay(10);}
  assert.equal(done.state,'completed');assert.equal(calls,1);
  const history=await(await fetch(app.url+'api/ai/reports?accountKey=douyin%3Aown')).json();assert.equal(history.reports.length,1);
  assert.equal((await fetch(app.url+'api/ai/report?id='+done.reportId+'&accountKey=douyin%3Aother')).status,400);
  const dashboard=await(await fetch(app.url+'api/dashboard')).json();assert.equal(dashboard.aiConfig,undefined);assert.equal(dashboard.aiReports,undefined);
  assert.equal((await fetch(app.url+'ai.js')).status,200);
 }finally{await new Promise(r=>app.server.close(r));await fs.rm(directory,{recursive:true,force:true});}
});

test('system credential adapter uses asynchronous encryption and rejects Linux plaintext fallback',async()=>{
 let calls=0;const mock={isAsyncEncryptionAvailable:async()=>true,encryptStringAsync:async value=>{calls++;return Buffer.from('cipher:'+value);},decryptStringAsync:async value=>({result:value.toString().slice(7)}),getSelectedStorageBackend:()=> 'basic_text'};
 const windows=createAiSecrets(mock,'win32');const encrypted=await windows.seal('test-only');assert.equal(await windows.open(encrypted),'test-only');assert.equal(calls,1);
 assert.equal(await createAiSecrets(mock,'linux').available(),false);
});

test('unverifiable model evidence cannot be committed as a successful report, and expired previews do not call the model',async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'all-in-ai-invalid-'));let time=Date.now(),calls=0;
 const service=createReviewService(directory,{getStore:fixture,now:()=>time,request:async()=>{calls++;const invalid=result();invalid.highlights[0].evidence=['W999:plays'];return response(invalid);}});
 try{
  await service.saveConfig({name:'本地模拟',endpoint:'http://127.0.0.1:12345/v1/chat/completions',model:'mock'});
  const approved=await service.preview(selection);const job=await service.generate(approved.id,true);const done=await complete(service,job.id);
  assert.equal(done.state,'failed');assert.match(done.error,/之外/);assert.equal(service.list('douyin:own').length,0);
  assert.equal((await fs.readdir(path.join(directory,'ai-reports'))).length,0);
  const expired=await service.preview(selection);time+=30*60*1000+1;
  await assert.rejects(service.generate(expired.id,true),/过期/);assert.equal(calls,1);
 }finally{service.close();await fs.rm(directory,{recursive:true,force:true});}
});
