const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {buildReview,validateResult,createReviewService,endpointInfo,modelRequest}=require('../desktop/ai-review');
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
const result=()=>({causeAnalyses:[{question:'为什么本期作品表现不同？',possibleCause:'题材需求可能不同，需验证。',supportingEvidence:['W001:plays'],contradictingEvidence:[],counterSearch:'现有样本不足，未找到足够可比反例。',alternativeExplanations:[{explanation:'发布时间和分发来源也可能影响结果，暂无数据确认。',evidence:[]}],missingData:['流量来源'],confidence:'low',conclusion:'目前只能作为线索，不能确认因果。',verification:'同观察期单变量测试。'}],summary:'模拟报告，仅验证数据流程。',highlights:[{title:'有依据的表现',explanation:'请查看本地保存的作品与指标。',evidence:['W001:plays','S:plays']}],hypotheses:[],experiments:[{title:'小规模测试',hypothesis:'教程选题可能值得复测，尚无因果结论。',change:'只改变选题。',control:'尽量保持产品、形式和发布节奏。',action:'新作设置测试组与对照组。',measure:'均发布满七天再记录播放量与收藏。',decision:'比较两组中位数，若多条重复出现差异再复测，否则调整；小样本不下稳定结论。',evidence:['W001:plays']}],limitations:['仅依据标题与指标，未分析视频内容。']});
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

test('official DeepSeek requests use JSON output without thinking and leave generic service options unchanged',()=>{
 const packet=buildReview(fixture(),selection,stamp);
 const body=modelRequest({endpoint:'https://api.deepseek.com/chat/completions',model:'deepseek-flash'},packet);
 assert.deepEqual(body.response_format,{type:'json_object'});assert.deepEqual(body.thinking,{type:'disabled'});
 assert.equal(body.max_tokens,8192);assert.deepEqual(JSON.parse(body.messages[1].content),packet.payload);
 const generic=modelRequest({endpoint:'https://compatible.example/chat/completions',model:'other'},packet);
 assert.equal(generic.thinking,undefined);assert.equal(generic.response_format,undefined);
 assert.equal(modelRequest({endpoint:'https://api.deepseek.com.other.example/chat/completions',model:'other'},packet).thinking,undefined);
});

test('truncated, blank and structurally invalid model reports have distinct errors and safe metadata, without automatic paid retries',async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'all-in-ai-format-'));let calls=0;
 const cases=[
  {choice:{finish_reason:'length',message:{content:JSON.stringify(result()),reasoning_content:'private-thought-fixture'}},error:/截断/},
  {choice:{finish_reason:'stop',message:{content:'   ',reasoning_content:'private-thought-fixture'}},error:/空白/},
  {choice:{finish_reason:'stop',message:{content:'{"summary":'}},error:/完整 JSON/},
  {choice:{finish_reason:'stop',message:{content:'{"summary":"fixture"}'}},error:/字段或长度/}
 ];
 const service=createReviewService(directory,{getStore:fixture,request:async()=>{
  const entry=cases[calls++];return new Response(JSON.stringify({choices:[entry.choice],usage:{completion_tokens:3500},unexpected:'secret-fixture'}));
 }});
 try{
  await service.saveConfig({name:'本地模拟',endpoint:'http://127.0.0.1:12345/chat/completions',model:'mock'});
  for(const entry of cases){
   const preview=await service.preview(selection),job=await service.generate(preview.id,true),done=await complete(service,job.id);
   assert.equal(done.state,'failed');assert.match(done.error,entry.error);
   assert.equal(done.diagnostics.finishReason,entry.choice.finish_reason);
   assert.equal(done.diagnostics.contentChars,entry.choice.message.content.length);
   assert(!JSON.stringify(done).includes('private-thought-fixture'));assert(!JSON.stringify(done).includes('secret-fixture'));
  }
  assert.equal(calls,cases.length);assert.equal(service.list('douyin:own').length,0);
 }finally{service.close();await fs.rm(directory,{recursive:true,force:true});}
});


test('age cohorts use each metric snapshot, exclude future or unknown dates, and expose exact contribution without fabricating a zero-total share',()=>{
 const store=fixture();const account=store.accounts['douyin:own'];
 account.items={};
 for(let i=0;i<6;i++)account.items['id:'+i]={id:String(i),title:'同组'+i,publishedAt:'2026-01-01T00:00:00Z',capturedAt:'2026-01-05T00:00:00Z',metrics:{plays:{value:i===0?400:100,capturedAt:'2026-01-05T00:00:00Z'},likes:{value:0,capturedAt:'2026-02-05T00:00:00Z'}}};
 account.items.unknown={id:'unknown',title:'未知日期',metrics:{plays:{value:100}}};
 account.items.future={id:'future',title:'未来日期',publishedAt:'2026-11-20T00:00:00Z',metrics:{plays:{value:100,capturedAt:stamp}}};
 const packet=buildReview(store,{platform:'douyin',accountKey:'douyin:own'},stamp);
 const group=packet.payload.cohorts.find(group=>group.ref==='C:plays:d0_7');
 assert.equal(group.count,6);assert.equal(group.median,100);assert.equal(group.comparable,true);
 assert.equal(packet.payload.cohorts.find(group=>group.ref==='C:likes:d31_90').count,6);
 assert.equal(packet.payload.cohorts.filter(group=>group.field==='plays').length,1);
 const leader=packet.metrics.find(metric=>metric.field==='plays').leaders[0];assert.equal(leader.sharePercent,36.36);
 assert.equal(packet.metrics.find(metric=>metric.field==='likes').leaders[0].sharePercent,null);
 const work=packet.payload.works.find(work=>work.title==='同组0');assert.equal(work.comparisons.plays.observationDays,4);
 assert.equal(work.comparisons.likes.observationDays,35);
 assert.equal(packet.payload.works.find(work=>work.title==='未来日期').comparisons.plays,undefined);
 assert(!Object.values(packet.evidence).some(fact=>fact.ref.includes('per1000:likes')));
});

test('second-version experiments require a concrete reference work and an actionable decision, while old reports remain valid',()=>{
 const packet=buildReview(fixture(),selection,stamp),valid=result();
 assert.equal(validateResult(JSON.stringify(valid),packet).experiments[0].change,'只改变选题。');
 const noDecision=result();delete noDecision.experiments[0].decision;assert.throws(()=>validateResult(JSON.stringify(noDecision),packet),/字段或长度/);
 const noWork=result();noWork.experiments[0].evidence=['S:plays'];assert.throws(()=>validateResult(JSON.stringify(noWork),packet),/具体参考作品/);
 const legacy=result();delete legacy.causeAnalyses;for(const field of ['hypothesis','change','control','decision'])delete legacy.experiments[0][field];
 const oldPacket=structuredClone(packet);delete oldPacket.payload.reviewVersion;
 assert.equal(validateResult(JSON.stringify(legacy),oldPacket).experiments.length,1);
 const small=packet.payload.cohorts.find(group=>group.field==='plays');assert.equal(small.comparable,false);
});

test('report prose translates metric identifiers and work references without altering source evidence or rendering HTML',()=>{
 const {readable}=require('../ui/ai-report-text');const packet=buildReview(fixture(),selection,stamp);
 assert.equal(readable('W001 的 plays、per1000:likes 与 favorites',packet),'《客户案例》 的 播放量、每千次播放量对应的点赞 与 收藏');
 assert.equal(readable('W001:plays',packet),'《客户案例》');
 assert.equal(readable('<img onerror=alert(1)>',packet),'<img onerror=alert(1)>');
 assert.equal(packet.payload.works[0].ref,'W001');assert.equal(packet.evidence['W001:plays'].value,200);
});


test('per-1000 baselines use ratio units and reject a cumulative count median as their comparator',()=>{
 const packet=buildReview(fixture(),selection,stamp);
 const work=packet.payload.works.find(work=>work.title==='操作教程');
 const ratioRef=work.ref+':per1000:favorites';
 const rawGroup=packet.evidence[work.ref+':favorites'].cohortRef;
 const ratioGroup=packet.evidence[ratioRef].cohortRef;
 assert.notEqual(rawGroup,ratioGroup);assert.equal(packet.evidence[ratioGroup].median,100);
 assert.equal(packet.evidence[rawGroup].median,10);
 const mixed=result();mixed.highlights[0].evidence=[ratioRef,rawGroup];
 assert.throws(()=>validateResult(JSON.stringify(mixed),packet),/混作对照/);
 mixed.highlights[0].evidence=[ratioRef,ratioGroup];
 assert.equal(validateResult(JSON.stringify(mixed),packet).highlights.length,1);
});


test('failed review status survives service restart without storing response body or credentials',async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'all-in-ai-jobs-'));
 let service=createReviewService(directory,{getStore:fixture,request:async()=>new Response(JSON.stringify({choices:[{finish_reason:'length',message:{content:'private-response-fixture'}}]}))});
 try{
  await service.saveConfig({name:'本地模拟',endpoint:'http://127.0.0.1:12345/chat/completions',model:'mock'});
  const preview=await service.preview(selection),job=await service.generate(preview.id,true);await complete(service,job.id);
  let saved='';for(let i=0;i<100;i++){saved=await fs.readFile(path.join(directory,'ai-jobs.json'),'utf8');if(JSON.parse(saved)[0].state==='failed')break;await delay(5);}
  assert(!saved.includes('private-response-fixture'));assert.equal(JSON.parse(saved)[0].state,'failed');
  service.close();service=createReviewService(directory,{getStore:fixture});
  const config=await service.publicConfig();assert.match(config.recentJobs[0].error,/截断/);assert.deepEqual(config.recentJobs[0].selection,{...selection,search:''});
  assert.equal(service.job(job.id).state,'failed');assert.equal(config.activeJobId,'');
 }finally{service.close();await fs.rm(directory,{recursive:true,force:true});}
});


test('additional valid evidence references do not discard a report and every reference remains checked',()=>{
 const packet=buildReview(fixture(),selection,stamp),valid=result();
 valid.highlights[0].evidence=Object.keys(packet.evidence).slice(0,8);
 assert(valid.highlights[0].evidence.length>6);
 assert.equal(validateResult(JSON.stringify(valid),packet).highlights[0].evidence.length,8);
 valid.highlights[0].evidence.push('W999:plays');
 assert.throws(()=>validateResult(JSON.stringify(valid),packet),/之外/);
 valid.highlights[0].evidence=Array(31).fill('W001:plays');
 assert.throws(()=>validateResult(JSON.stringify(valid),packet),/字段或长度/);
});


test('causal review separates historical evidence from period totals and excludes later publications and other accounts',()=>{
 const store=fixture();store.accounts['douyin:own'].items.later={id:'later',title:'later-publication',publishedAt:'2026-11-20T00:00:00Z',metrics:{plays:observation(9999)}};
 const packet=buildReview(store,selection,stamp);
 assert.equal(packet.payload.reviewVersion,3);assert.equal(packet.payload.works.length,2);
 assert.equal(packet.metrics.find(metric=>metric.field==='plays').total,300);
 assert.equal(packet.payload.historicalContext.sampled,1);
 const historic=packet.payload.historicalContext.works[0];assert.equal(historic.title,'日期边界之外');
 assert.equal(packet.evidence[historic.ref+':plays'].source,'history');assert.equal(historic.metrics.plays,999);
 assert(!JSON.stringify(packet.payload).includes('later-publication'));assert(!JSON.stringify(packet.payload).includes('不应混入'));
 assert(!JSON.stringify(packet.payload).includes('douyin:own'));
 const {readable}=require('../ui/ai-report-text');assert.equal(readable(historic.ref,packet),'《日期边界之外》');
});

test('causal review requires current-period support, checks counterevidence and rejects claims of high causal confidence',()=>{
 const packet=buildReview(fixture(),selection,stamp),valid=result();assert.equal(validateResult(JSON.stringify(valid),packet).causeAnalyses.length,1);
 const unknown=result();unknown.causeAnalyses[0].contradictingEvidence=['H999:plays'];assert.throws(()=>validateResult(JSON.stringify(unknown),packet),/之外/);
 const overlap=result();overlap.causeAnalyses[0].contradictingEvidence=['W001:plays'];assert.throws(()=>validateResult(JSON.stringify(overlap),packet),/同时/);
 const onlyHistory=result();onlyHistory.causeAnalyses[0].supportingEvidence=['H001:plays'];assert.throws(()=>validateResult(JSON.stringify(onlyHistory),packet),/本期/);
 const certain=result();certain.causeAnalyses[0].confidence='high';assert.throws(()=>validateResult(JSON.stringify(certain),packet),/格式/);
 const noAlternatives=result();noAlternatives.causeAnalyses[0].alternativeExplanations=[];assert.throws(()=>validateResult(JSON.stringify(noAlternatives),packet),/格式/);
});
