const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const definitions=require('../edge/metrics');
const hash=s=>createHash('sha256').update(s).digest('hex');
const safeDate=s=>typeof s==='string'&&Number.isFinite(Date.parse(s))?s:'';
const text=(s,n=600)=>typeof s==='string'?s.slice(0,n):'';
function link(value){try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password)return '';if(u.hostname==='mp.weixin.qq.com'){for(const k of [...u.searchParams.keys()])if(!['__biz','mid','idx','sn'].includes(k))u.searchParams.delete(k);u.hash='';}else if(!['www.douyin.com','www.xiaohongshu.com','channels.weixin.qq.com'].includes(u.hostname))return '';return u.href;}catch{return '';}}
function buildSnapshot(store,peers,now=new Date().toISOString()){
 const convert=(a,type)=>{const key=hash(type+'|'+a.platform+'|'+a.key).slice(0,20),labels=definitions[a.platform]?.metrics||{};
  const works=Object.values(a.items||{}).map(i=>({key:hash(key+'|'+i.id).slice(0,20),title:text(i.title),publishedAt:safeDate(i.publishedAt),url:link(i.url),metrics:Object.fromEntries(Object.entries(i.metrics||{}).filter(([,m])=>Number.isFinite(m?.value)&&m.value>=0).map(([field,m])=>[field,{value:m.value,label:({read:'阅读量',zan:'点赞',looking:'在看',share_num:'转发',collect_num:'收藏'})[field]||text(m.label,120)||labels[field]||field,capturedAt:safeDate(m.capturedAt||i.capturedAt)}]))}));
  return {key,type,platform:a.platform,platformName:definitions[a.platform]?.name||a.platform,name:text(a.name,160),group:type==='owned'?'自有账号':text(a.group||({'伊之密注塑机':'伊之密'})[a.name]||a.name,160),lastSync:safeDate(a.lastSync||a.lastSuccess),works};};
 const accounts=[...Object.values(store.accounts||{}).map(a=>convert(a,'owned')),...(peers.accounts||[]).map(a=>convert(a,'peer'))];
 const dataAt=accounts.flatMap(a=>[a.lastSync,...a.works.flatMap(w=>Object.values(w.metrics).map(m=>m.capturedAt))]).filter(Boolean).sort().at(-1)||'';
 return {schema:1,exportedAt:now,dataAt,revision:hash(JSON.stringify(accounts)),accounts};
}
function createShareService(directory,{getStore,getCompetitors,secrets,request=fetch}={}){
 const file=path.join(directory,'share-config.json');let config=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{enabled:false},running=false,lastRevision='',status={};
 const publicConfig=()=>({enabled:config.enabled===true,url:config.url||'',hasKey:!!config.encryptedKey,...status});
 async function save(input){if(running)throw Error('正在上传，请稍后修改');const u=new URL(input.url);if(u.protocol!=='https:'||u.username||u.password||!u.hostname.endsWith('.chatgpt.site'))throw Error('请填写已发布的 Sites 看板 HTTPS 地址');
  let encryptedKey=config.url===u.origin?config.encryptedKey:'';
  if(input.secret){if(!await secrets?.available?.())throw Error('系统安全存储不可用');encryptedKey=await secrets.seal(input.secret);}
  if(input.enabled===true&&!encryptedKey)throw Error('请先保存看板上传密钥');const next={url:u.origin,enabled:input.enabled===true,encryptedKey};await fs.promises.writeFile(file+'.tmp',JSON.stringify(next));await fs.promises.rename(file+'.tmp',file);config=next;lastRevision='';return publicConfig();
 }
 async function publish(force=false){if(running||!config.enabled||!config.encryptedKey)return publicConfig();running=true;try{
  const snapshot=buildSnapshot(getStore(),getCompetitors());if(!force&&snapshot.revision===lastRevision)return publicConfig();const secret=await secrets.open(config.encryptedKey),body=JSON.stringify(snapshot);if(Buffer.byteLength(body)>4*1024*1024)throw Error('数据超出 4 MB 上传上限');
  const response=await request(config.url+'/api/ingest',{method:'POST',headers:{'Content-Type':'application/json','X-Allin-Upload-Key':secret},body,redirect:'error',signal:AbortSignal.timeout(30000)});
  if(!response.ok)throw Error('上传返回 HTTP '+response.status);const result=await response.json();if(result.revision!==snapshot.revision)throw Error('服务器未确认本轮数据');lastRevision=snapshot.revision;status={lastSuccess:new Date().toISOString(),lastError:'',workCount:snapshot.accounts.reduce((n,a)=>n+a.works.length,0)};
 }catch(error){status={...status,lastError:/^(上传返回 HTTP|服务器未确认|数据超出)/.test(error.message)?error.message:'看板上传失败，请检查网络与上传密钥'};}finally{running=false;}return publicConfig();}
 const timer=setInterval(()=>publish().catch(()=>{}),30000);timer.unref();
 return {publicConfig,save,publish,close:()=>clearInterval(timer)};
}
module.exports={buildSnapshot,createShareService};
