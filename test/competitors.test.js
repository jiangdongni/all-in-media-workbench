const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {createCompetitorService,normalize,published}=require('../desktop/competitors');
const {start}=require('../desktop/server');
const secrets={available:async()=>true,seal:async s=>'sealed:'+Buffer.from(s).toString('base64'),open:async s=>Buffer.from(s.slice(7),'base64').toString()};
async function fixture(t,request){const directory=await fs.mkdtemp(path.join(os.tmpdir(),'all-in-peers-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));return {directory,service:createCompetitorService(directory,{secrets,request})};}
async function finished(s){for(let i=0;i<100;i++){if(s.dashboard().job.state!=='running')return s.dashboard().job;await new Promise(r=>setTimeout(r,5));}throw Error('fixture job timed out');}
test('platform mappings preserve zero, omit missing values, retain unknown WeChat field names, and keep unknown dates unknown',()=>{
 const d=normalize('douyin',{aweme_id:'123',desc:'作品',statistics:{digg_count:0,share_count:8}});assert.equal(d.metrics.digg_count.value,0);assert.equal(d.metrics.play_count,undefined);
 assert.equal(published(undefined),'');assert.equal(published('2026-11-26 08:00:00'),'2026-11-26T00:00:00.000Z');
 assert.equal(normalize('wechat',{mid:'2',idx:1,title:'A'}).id,'2:1');assert.equal(normalize('wechat',{mid:'2',title:'缺少文章位置'}),null);
 const w=normalize('wechat',{mid:'2',idx:1,read_num:0,old_like_num:4,like_num:6});assert.equal(w.metrics.read_num.value,0);assert.match(w.metrics.old_like_num.label,/口径待核实/);assert.notEqual(w.metrics.old_like_num,w.metrics.like_num);
});
test('manual collection requires consent; repeated pulls update one work and retain snapshots without mixing own data or exposing keys',async t=>{
 let count=0;const {service:s,directory}=await fixture(t,async(url,options)=>{count++;assert.equal(new URL(url).origin,'https://api.yddm.com');assert.equal(options.headers['X-API-Key'],'private-token');assert.equal(options.redirect,'error');return new Response(JSON.stringify({code:200,data:{aweme_list:[{aweme_id:'123',desc:'同行作品',statistics:{play_count:count,share_count:0}}]}}));});
 await s.saveKeys({yddm:'private-token'});await s.add({platform:'douyin',accountId:'MS4wABCD',name:'同行'});const key=s.dashboard().accounts[0].key;
 await assert.rejects(s.collect(key,false),/确认/);assert.equal(count,0);
 await s.collect(key,true);assert.equal((await finished(s)).state,'completed');await s.collect(key,true);await finished(s);
 const owner=s.dashboard().accounts[0];assert.equal(Object.keys(owner.items).length,1);assert.equal(owner.items['123'].metrics.play_count.value,2);assert.equal(owner.items['123'].snapshots.length,2);
 assert.equal(JSON.stringify(s.dashboard()).includes('private-token'),false);assert.equal((await fs.readFile(path.join(directory,'competitors.json'),'utf8')).includes('private-token'),false);
 const reopened=createCompetitorService(directory,{secrets});assert.equal(reopened.dashboard().accounts[0].items['123'].metrics.share_count.value,0);await assert.rejects(fs.stat(path.join(directory,'workbench.json')));
});
test('failed provider requests never leak secrets or remove old works and never retry paid requests',async t=>{
 let calls=0;const {service:s}=await fixture(t,async()=>{calls++;if(calls===1)return new Response(JSON.stringify({data:{aweme_list:[{aweme_id:'111',statistics:{digg_count:0}}]}}));throw Error('URL with private-token');});
 await s.saveKeys({yddm:'private-token'});await s.add({platform:'douyin',accountId:'MS4wABC',name:'同行'});const key=s.dashboard().accounts[0].key;await s.collect(key,true);await finished(s);await s.collect(key,true);const result=await finished(s);assert.equal(result.state,'failed');assert.equal(calls,2);assert.equal(Object.keys(s.dashboard().accounts[0].items).length,1);assert.equal(JSON.stringify(result).includes('private-token'),false);
});
test('pausing accounts prevents chargeable requests, account updates deduplicate, and unsupported platforms are rejected',async t=>{
 const {service:s}=await fixture(t,async()=>{throw Error('must not fetch');});await s.saveKeys({dajiala:'secret'});
 await s.add({platform:'video_channel',accountId:'v2_a',name:'同业'});await s.add({platform:'channels',accountId:'v2_a',name:'同业新名称'});assert.equal(s.dashboard().accounts.length,1);
 const key=s.dashboard().accounts[0].key;await s.toggle(key,false);await assert.rejects(s.collect(key,true),/暂停/);await assert.rejects(s.add({platform:'xiaohongshu',name:'测试',accountId:'123'}),/小红书/);
});
test('competitor HTTP endpoints enforce same-origin writes and do not expose configured secrets',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'all-in-peers-http-'));const app=await start(directory,0,{aiSecrets:secrets});t.after(async()=>{await new Promise(r=>app.server.close(r));await fs.rm(directory,{recursive:true,force:true});});
 const origin=app.url.slice(0,-1);let r=await fetch(app.url+'api/competitors/config',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"yddm":"private-token"}'});assert.notEqual(r.status,200);
 r=await fetch(app.url+'api/competitors/config',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:'{"yddm":"private-token"}'});assert.equal(r.status,200);const body=await r.json();assert.equal(body.providers[0].configured,true);assert.equal(JSON.stringify(body).includes('private-token'),false);
 const asset=await fetch(app.url+'competitors.js');assert.equal(asset.status,200);
});
test('legacy import accepts BOM, migrates only competitor accounts, encrypts credentials, deduplicates and makes no network requests',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'all-in-peers-import-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));const legacy=path.join(directory,'settings.json');
 await fs.writeFile(legacy,'\uFEFF'+JSON.stringify({providers:{yddm:{api_key:'legacy-secret',base_url:'https://api.yddm.com'}},accounts:[{account_type:'owned',name:'自己',platform:'douyin',account_id:'MS4wOwned'},{account_type:'competitor',name:'同行',platform:'douyin',account_id:'MS4wPeer'}]}));
 const s=createCompetitorService(directory,{secrets,legacyFile:legacy,request:()=>{throw Error('must not call');}});await s.importLegacy();await s.importLegacy();assert.equal(s.dashboard().accounts.length,1);assert.equal(s.dashboard().accounts[0].name,'同行');assert.equal(s.dashboard().job,null);assert.equal((await fs.readFile(path.join(directory,'competitors.json'),'utf8')).includes('legacy-secret'),false);
});
test('WeChat article metrics are opt-in, preserve raw counters and stay inside the request budget',async t=>{
 let requests=0;const {service:s}=await fixture(t,async url=>{requests++;return new Response(JSON.stringify(url.includes('read_zan_pro')?{code:0,data:{read_num:0,old_like_num:2,like_num:3}}:{code:0,data:[{mid:'123',idx:1,title:'文章',url:'https://mp.weixin.qq.com/s/example'}]}));});
 await s.saveKeys({dajiala:'secret'});await s.add({platform:'wechat',accountId:'gh_peer',name:'同行公众号'});const key=s.dashboard().accounts[0].key;
 await s.collect(key,true);await finished(s);assert.equal(requests,1);assert.equal(s.dashboard().accounts[0].items['123:1'].metrics.read_num,undefined);
 await s.collect(key,true,true);const result=await finished(s);assert.equal(requests,3);assert.equal(result.requests,2);assert.equal(result.metricFailures,0);assert.equal(s.dashboard().accounts[0].items['123:1'].metrics.read_num.value,0);
});
test('legacy Douyin video share links resolve the verified author before collecting their account list',async t=>{
 const routes=[];const {service:s}=await fixture(t,async(url,options)=>{const route=new URL(url).pathname;routes.push(route);const body=JSON.parse(options.body);let result;
 if(route.endsWith('share_id_to_web_id'))result={data:{aweme_id:'123'}};
 else if(route.endsWith('aweme_detail'))result={data:{aweme_detail:{author:{nickname:'同行',sec_uid:'MS4wPeer'}}}};
 else{assert.equal(body.sec_user_id,'MS4wPeer');result={data:{aweme_list:[{aweme_id:'456',desc:'同行作品',statistics:{digg_count:3}}]}};}
 return new Response(JSON.stringify(result));});
 await s.saveKeys({yddm:'secret'});await s.add({platform:'douyin',accountId:'shortlink',homepage:'https://v.douyin.com/shortlink/',name:'同行'});await s.collect(s.dashboard().accounts[0].key,true);assert.equal((await finished(s)).state,'completed');assert.equal(routes.length,3);assert.equal(s.dashboard().accounts[0].items['456'].metrics.digg_count.value,3);
});
test('WeChat legacy biz accounts query by nickname and verify returned identity before saving',async t=>{
 const {service:s}=await fixture(t,async url=>{const params=new URL(url).searchParams;assert.equal(params.get('nickname'),'同行公众号');assert.equal(params.has('biz'),false);return new Response(JSON.stringify({nickname:'同行公众号',data:[{mid:'123',idx:1,title:'真实文章'}]}));});
 await s.saveKeys({dajiala:'secret'});await s.add({platform:'wechat',accountId:'MzPublicBiz',name:'同行公众号'});await s.collect(s.dashboard().accounts[0].key,true);assert.equal((await finished(s)).state,'completed');
});
test('observed read_zan_pro shape read/zan/looking is recognized without confusing missing fields with zero',async t=>{
 const {service:s}=await fixture(t,async url=>new Response(JSON.stringify(url.includes('read_zan_pro')?{code:0,data:{read:120,zan:0,looking:4,share_num:7,collect_num:2,comment_count:0}}:{code:0,data:[{mid:'1',idx:1,url:'https://mp.weixin.qq.com/s/sample'}]})));
 await s.saveKeys({dajiala:'secret'});await s.add({platform:'wechat',accountId:'gh_test',name:'测试'});await s.collect(s.dashboard().accounts[0].key,true,true);const job=await finished(s);assert.equal(job.metricFailures,0);const metrics=s.dashboard().accounts[0].items['1:1'].metrics;
 assert.equal(metrics.read.value,120);assert.equal(metrics.zan.value,0);assert.equal(metrics.looking.value,4);assert.equal(metrics.share_num.value,7);assert.equal(metrics.read_num,undefined);
});
