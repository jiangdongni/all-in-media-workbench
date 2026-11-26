const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const ReviewText=require('../ui/ai-report-text');

// Exercise the actual page controller with isolated DOM and HTTP fixtures.
// No model endpoint, API key, or real account store is used by these tests.
class Node {
  constructor(tag,text=''){this.tagName=tag;this.textContent=text;this.children=[];this.hidden=false;this.value='';this.checked=false;this.style={};this.dataset={};}
  append(...nodes){this.children.push(...nodes);if(this.tagName==='select'&&!this.value)this.value=nodes[0]?.value || '';}
  replaceChildren(...nodes){this.children=[];this.append(...nodes);}
  insertBefore(node,before){const index=this.children.indexOf(before);this.children.splice(index<0?0:index,0,node);}
  setAttribute(key,value){this[key]=value;}
  scrollIntoView(){}
}
function setup({missing=[],empty=[],fail=[],old=false,active=false,stale=[],syncFail=[],syncError=''}={}){
  const ids=new Map(),$=id=>{if(!ids.has(id))ids.set(id,new Node('div'));return ids.get(id);};
  $('export-from').value='2026-11-01';$('export-to').value='2026-11-07';
  const platforms=Object.fromEntries(['douyin','xiaohongshu','channels','wechat'].map(key=>[key,{name:key,metrics:{plays:'播放量'}}]));
  const accounts=Object.keys(platforms).filter(key=>!missing.includes(key)).map(key=>({key:key+'-account',platform:key,name:key,items:empty.includes(key)?{}:{'id:1':{id:'1',title:key+'作品',publishedAt:'2026-11-03T00:00:00Z',metrics:{plays:{value:0}}}}}));
  const calls=[],packets=new Map(),reports=new Map(),jobs=new Map();let sync;
  const config={configured:true,name:'测试服务',model:'测试模型',endpoint:'https://example.invalid/chat/completions',hasKey:true};
  function reportFor(selection,id){const owner=accounts.find(a=>a.key===selection.accountKey),packet=ReviewText.snapshot(owner,platforms[selection.platform],selection);packet.createdAt='2026-11-24T00:00:00Z';packet.warnings=[];packet.payload.account={platform:selection.platform,name:owner.name};for(const fact of Object.values(packet.evidence))fact.capturedAt=owner.items['id:'+fact.workId]?.metrics?.[fact.metric]?.capturedAt;return {id,accountKey:owner.key,platform:owner.platform,createdAt:packet.createdAt,packet,result:{summary:'测试结论',highlights:[],experiments:[],hypotheses:[],limitations:[]}};}
  if(old)reports.set('old',reportFor({platform:'douyin',accountKey:'douyin-account',from:'',to:'',search:''},'old'));
  if(active){const selection={platform:'douyin',accountKey:'douyin-account',from:'2026-11-01',to:'2026-11-07',search:''};reports.set('resumed',reportFor(selection,'resumed'));jobs.set('running',{id:'running',selection,accountKey:selection.accountKey,state:'completed',reportId:'resumed'});config.activeJobId='running';}
  async function api(route,options){
    const body=options?.body?JSON.parse(options.body):null;calls.push({route,body});
    if(route==='sync'){
      if(syncError)throw Error(syncError);
      const time=Date.now();sync={requestedAt:time,receivedAt:time,completedAt:time,reports:Object.fromEntries(Object.keys(platforms).map(key=>[key,{state:syncFail.includes(key)?'login':'synced',account:!missing.includes(key)&&!syncFail.includes(key)}]))};
      for(const owner of accounts){if(syncFail.includes(owner.platform))continue;owner.lastSync=new Date(time).toISOString();
        for(const work of Object.values(owner.items))for(const metric of Object.values(work.metrics)){metric.value+=10;if(!stale.includes(owner.platform))metric.capturedAt=owner.lastSync;}
      }
      return {sync};
    }
    if(route==='dashboard')return {accounts,platforms,sync};
    if(route==='ai/config')return config;
    if(route.startsWith('ai/reports?')){const key=new URLSearchParams(route.split('?')[1]).get('accountKey');return {reports:[...reports.values()].filter(r=>r.accountKey===key).map(r=>({...r.packet.selection,id:r.id,createdAt:r.createdAt}))};}
    if(route.startsWith('ai/report?'))return reports.get(new URLSearchParams(route.split('?')[1]).get('id'));
    if(route==='ai/preview'){const packet=reportFor(body,'temp').packet;const id='preview-'+body.platform;const prepared={...packet,id,config,destination:config};packets.set(id,prepared);return prepared;}
    if(route==='ai/generate'){
      const packet=packets.get(body.previewId),key=packet.selection.platform,id='job-'+key;
      assert.equal(jobs.has(id),false,'a platform must not be submitted twice');
      const job={id,accountKey:packet.selection.accountKey,selection:packet.selection,state:fail.includes(key)?'failed':'completed',error:'测试平台失败',reportId:'report-'+key};jobs.set(id,job);
      if(job.state==='completed')reports.set(job.reportId,reportFor(packet.selection,job.reportId));return job;
    }
    if(route.startsWith('ai/job?'))return jobs.get(new URLSearchParams(route.split('?')[1]).get('id'));
    throw Error('Unexpected route '+route);
  }
  const context={window:{addEventListener(){}},document:{querySelectorAll(){return [];}},location:{hash:''},$,element:(tag,text)=>new Node(tag,text),Option:function(text,value){return {textContent:text,value};},data:{platforms,accounts},selected:{},api,WorkbenchReviewText:ReviewText,number:new Intl.NumberFormat('en-US'),display:String,when:String,accountName:a=>a.name,publicationRange:()=>({from:$('export-from').value,to:$('export-to').value}),setTimeout,clearTimeout,showView(){},showPlatform(){}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../ui/ai.js'),'utf8'),context);
  return {$,calls,context,sections:()=>$('review-platforms').children};
}
test('one date selection previews four isolated accounts; one consent runs all, continues failures and prevents double submit',async()=>{
  const page=setup({fail:['xiaohongshu']});await page.context.window.WorkbenchReviewPage.open();
  assert.equal(page.sections().length,4);
  await page.$('ai-preview').onclick();
  const previews=page.calls.filter(c=>c.route==='ai/preview');assert.equal(previews.length,4);
  assert.ok(page.calls.findIndex(c=>c.route==='sync')<page.calls.findIndex(c=>c.route==='ai/preview'));
  for(const {body} of previews){assert.equal(body.from,'2026-11-01');assert.equal(body.to,'2026-11-07');assert.equal(body.accountKey,body.platform+'-account');}
  assert.equal(page.calls.filter(c=>c.route==='ai/generate').length,0);
  await page.$('ai-generate').onclick();assert.equal(page.calls.filter(c=>c.route==='ai/generate').length,0);
  page.$('ai-consent').checked=true;
  const run=page.$('ai-generate').onclick();assert.equal(page.$('export-from').disabled,true);
  await page.$('ai-generate').onclick();await run;
  assert.equal(page.calls.filter(c=>c.route==='ai/generate').length,4);
  assert.deepEqual(page.sections().map(s=>s.dataset.state),['ready','failed','ready','ready']);
  assert.equal(page.$('export-from').disabled,false);
  assert.match(page.$('review-task').textContent,/成功 3 份，未完成 1 份/);
});
test('missing accounts and dates without works remain visible but never call the model',async()=>{
  const page=setup({missing:['wechat'],empty:['xiaohongshu']});await page.context.window.WorkbenchReviewPage.open();await page.$('ai-preview').onclick();
  assert.equal(page.sections().length,4);assert.equal(page.calls.filter(c=>c.route==='ai/preview').length,2);
  page.$('ai-consent').checked=true;await page.$('ai-generate').onclick();
  assert.equal(page.calls.filter(c=>c.route==='ai/generate').length,2);
  assert.deepEqual(page.sections().map(s=>s.dataset.state),['ready','skipped','ready','skipped']);
});
test('changing the common date invalidates consent and never displays another date range as current',async()=>{
  const page=setup({old:true});await page.context.window.WorkbenchReviewPage.open();
  assert.equal(page.sections()[0].dataset.state,'idle');
  await page.$('ai-preview').onclick();page.$('ai-consent').checked=true;
  page.$('export-from').value='2026-11-04';await page.context.window.WorkbenchReviewPage.open();
  assert.equal(page.$('ai-consent').checked,false);assert.equal(page.$('ai-preview-panel').hidden,true);
  await page.$('ai-generate').onclick();assert.equal(page.calls.filter(c=>c.route==='ai/generate').length,0);
});
test('reopening a page recovers an accepted job without resending other platforms or consuming more model calls',async()=>{
  const page=setup({active:true});await page.context.window.WorkbenchReviewPage.open();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(page.calls.filter(c=>c.route==='ai/generate').length,0);
  assert.equal(page.sections()[0].dataset.state,'ready');
  assert.equal(page.$('ai-preview').disabled,false);
});
test('a new review synchronizes and regenerates all eligible platforms even if a saved report matches the dates',async()=>{
  const page=setup({active:true});await page.context.window.WorkbenchReviewPage.open();await new Promise(resolve=>setImmediate(resolve));
  await page.$('ai-preview').onclick();
  assert.equal(page.calls.filter(c=>c.route==='ai/preview').length,4);
  assert.equal(page.calls.some(c=>c.route==='ai/preview'&&c.body.platform==='douyin'),true);
  assert.equal(page.calls.filter(c=>c.route==='sync').length,1);
});
test('a per-platform account choice never causes another account to enter that platform preview',async()=>{
  const page=setup();page.context.data.accounts.push({key:'second-douyin',platform:'douyin',name:'另一个账号',items:{'id:2':{id:'2',title:'另一个账号作品',publishedAt:'2026-11-03T00:00:00Z',metrics:{plays:{value:45}}}}});
  page.context.selected.douyin='second-douyin';await page.context.window.WorkbenchReviewPage.open();await page.$('ai-preview').onclick();
  const request=page.calls.find(c=>c.route==='ai/preview'&&c.body.platform==='douyin');assert.equal(request.body.accountKey,'second-douyin');
});
test('fresh account status cannot hide stale metrics; login failures block only their platform and send no old packet',async()=>{
  const page=setup({stale:['douyin'],syncFail:['wechat']});await page.context.window.WorkbenchReviewPage.open();await page.$('ai-preview').onclick();
  assert.equal(page.sections()[0].dataset.state,'failed');assert.match(page.sections()[0].children[1].textContent,/指标未全部更新/);
  assert.equal(page.sections()[3].dataset.state,'failed');
  page.$('ai-consent').checked=true;await page.$('ai-generate').onclick();
  const generates=page.calls.filter(c=>c.route==='ai/generate');assert.equal(generates.length,2);
  assert.deepEqual(generates.map(c=>c.body.previewId),['preview-xiaohongshu','preview-channels']);
});
test('unable to connect for synchronization never falls back to the local archive',async()=>{
  const page=setup({syncError:'连接器不可用'});await page.context.window.WorkbenchReviewPage.open();await page.$('ai-preview').onclick();
  assert.equal(page.calls.some(c=>c.route==='ai/preview'),false);
  assert.match(page.$('review-task').textContent,/未调用 AI/);
  page.$('ai-consent').checked=true;await page.$('ai-generate').onclick();assert.equal(page.calls.some(c=>c.route==='ai/generate'),false);
});
test('a new collection after preview invalidates approved stale data rather than sending it',async()=>{
  const page=setup();await page.context.window.WorkbenchReviewPage.open();await page.$('ai-preview').onclick();
  page.context.data.accounts[0].items['id:1'].metrics.plays.value=999;
  page.$('ai-consent').checked=true;await page.$('ai-generate').onclick();
  assert.equal(page.calls.some(c=>c.route==='ai/generate'),false);assert.equal(page.$('ai-preview-panel').hidden,true);
  assert.match(page.$('ai-status').textContent,/数据已变化/);
});
test('freshness requires every current-period raw metric; historical evidence retains its original dates',()=>{
  const since=Date.parse('2026-11-24T00:00:00Z'),fresh='2026-11-24T00:00:01Z',old='2026-11-23T00:00:00Z';
  const packet={payload:{works:[{ref:'W001'}]},evidence:{a:{kind:'work',workRef:'W001',capturedAt:fresh},h:{kind:'work',source:'history',workRef:'H001',capturedAt:old}}};
  assert.equal(ReviewText.freshness(packet,since).ok,true);
  packet.evidence.b={kind:'work',workRef:'W001',capturedAt:old};
  assert.equal(ReviewText.freshness(packet,since).ok,false);
  packet.evidence.b.capturedAt='';assert.equal(ReviewText.freshness(packet,since).ok,false);
});
