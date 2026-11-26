const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {randomUUID,createHash}=require('node:crypto');
const providers={yddm:{name:'云端点',origin:'https://api.yddm.com'},dajiala:{name:'大家拉',origin:'https://www.dajiala.com'}};
const legacyPath=path.join(os.homedir(),'Documents/Codex/2026-06-03/7/work/media_agent_mvp/config/settings.json');
const text=(v,n=600)=>typeof v==='string'?v.slice(0,n):'';
const first=(r,keys)=>keys.map(k=>r?.[k]).find(v=>v!==undefined&&v!==null&&v!=='');
function publicUrl(value){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password?u.href:'';}catch{return '';}}
function published(value){if(typeof value==='string'&&/^\d+$/.test(value))value=Number(value);if(typeof value==='number')value*=value<1e12?1000:1;if(typeof value==='string'&&/^\d{4}-\d\d-\d\d(?: \d\d:\d\d(?::\d\d)?)?$/.test(value))value=value.replace(' ','T')+(value.length===10?'T00:00:00':'')+'+08:00';const date=new Date(value);return value&&Number.isFinite(+date)?date.toISOString():'';}
function normalize(platform,row){
  const url=publicUrl(first(row,['url','link','share_url']));
  const rawId=first(row,platform==='douyin'?['aweme_id']:platform==='channels'?['object_id','objectId','id']:['appmsgid','mid','id']);
  if(typeof rawId==='number'&&!Number.isSafeInteger(rawId))return null;
  let id=String(rawId || '');
  if(platform==='wechat'){const idx=first(row,['idx','position','itemidx']);if(id&&idx)id+=':'+idx;else if(url)id=createHash('sha256').update(url).digest('hex');else return null;}
  if(!id||id.length>240||['__proto__','prototype','constructor'].includes(id))return null;
  const carriers=[row,row.statistics||{}],keys=platform==='wechat'?['read_num','read_count','read','int_page_read_count','old_like_num','like_num','zan','looking','look_count','comment_count','share_count','share_num','collect_count','collect_num']:platform==='douyin'?['play_count','digg_count','comment_count','share_count','collect_count']:['play_count','read_count','view_count','like_count','comment_count','forward_count','share_count','fav_count','collect_count'];
  const labels={read:'阅读量',zan:'点赞',looking:'在看',share_num:'转发',collect_num:'收藏',play_count:'播放量',digg_count:'点赞',like_count:'点赞',comment_count:'评论',share_count:'分享',collect_count:'收藏',fav_count:'收藏',forward_count:'转发'};
  const metrics={};for(const field of keys){const raw=carriers.map(r=>r[field]).find(v=>v!==undefined&&v!==null&&v!=='');if(raw===undefined)continue;const value=typeof raw==='number'?raw:typeof raw==='string'&&/^\d+$/.test(raw)?Number(raw):NaN;if(Number.isSafeInteger(value)&&value>=0)metrics[field]={value,label:labels[field]||field+'（接口原字段，口径待核实）',sourceField:field};}
  return {id,title:text(first(row,['title','desc','name']),600),url:platform==='douyin'&&/^\d+$/.test(id)?'https://www.douyin.com/video/'+id:url,publishedAt:published(first(row,['create_time','post_time','publish_time','post_time_str'])),metrics};
}
function rowsFrom(result,platform){
  const candidates=platform==='douyin'?[result.data?.aweme_list,result.data?.aweme?.aweme_list]:platform==='channels'?[result.object,result.video_object_list,result.data,result.list,result.data?.list]:[result.data,result.list,result.articles,result.data?.list,result.data?.articles,result.data?.data];
  const rows=candidates.find(Array.isArray);if(!rows)throw Error('接口未返回可识别的作品列表，未覆盖已有数据');return rows;
}
function createCompetitorService(directory,{secrets,request=fetch,legacyFile=legacyPath}={}){
  const file=path.join(directory,'competitors.json');let state=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{accounts:[],credentials:{},job:null};
  if(state.job?.state==='running')state.job={...state.job,state:'interrupted',error:'上次采集被中断，请手动重新采集'};
  let writes=Promise.resolve(),active=false;const controllers=new Set();
  function mutate(fn){const p=writes.then(async()=>{const next=structuredClone(state);fn(next);await fs.promises.writeFile(file+'.tmp',JSON.stringify(next));await fs.promises.rename(file+'.tmp',file);state=next;});writes=p.catch(()=>{});return p;}
  function dashboard(){return {accounts:state.accounts,providers:Object.entries(providers).map(([id,p])=>({id,name:p.name,configured:!!state.credentials[id]})),job:state.job,legacyAvailable:fs.existsSync(legacyFile)};}
  async function saveKeys(input){if(active)throw Error('采集中，请稍后修改配置');if(!await secrets?.available?.())throw Error('系统安全存储不可用，请在桌面版中保存密钥');const saved={};for(const id of Object.keys(providers))if(text(input[id],8000).trim())saved[id]=await secrets.seal(input[id].trim());await mutate(s=>Object.assign(s.credentials,saved));return dashboard();}
  function account(input){const platform=input.platform==='video_channel'?'channels':input.platform;if(!['douyin','channels','wechat'].includes(platform))throw Error('首版仅接入抖音、视频号、公众号；小红书尚无适配器');const accountId=text(input.accountId||input.account_id,250).trim(),name=text(input.name,160).trim();if(!accountId||!name)throw Error('请填写账号名称和平台账号标识');return {platform,accountId,name,homepage:publicUrl(input.homepage),provider:platform==='douyin'?'yddm':'dajiala'};}
  async function add(input){const value=account(input);await mutate(s=>{const prior=s.accounts.find(a=>a.platform===value.platform&&a.accountId===value.accountId);if(prior)Object.assign(prior,value);else s.accounts.push({...value,key:randomUUID(),enabled:true,items:{}});});return dashboard();}
  async function importLegacy(){
    if(active)throw Error('采集中，请稍后导入');const source=JSON.parse((await fs.promises.readFile(legacyFile,'utf8')).replace(/^\uFEFF/,''));
    if(!await secrets?.available?.())throw Error('系统安全存储不可用，无法安全迁移密钥');
    const creds={};for(const id of Object.keys(providers)){const p=source.providers?.[id];if(p?.base_url&&p.base_url.replace(/\/$/,'')!==providers[id].origin)throw Error('旧项目接口地址与已支持的供应商不一致，请手动配置');if(p?.api_key)creds[id]=await secrets.seal(p.api_key);}
    const accounts=(source.accounts||[]).filter(a=>a.account_type==='competitor').map(account);
    await mutate(s=>{Object.assign(s.credentials,creds);for(const a of accounts){if(!s.accounts.some(b=>b.platform===a.platform&&b.accountId===a.accountId))s.accounts.push({...a,key:randomUUID(),enabled:true,items:{}});}});return dashboard();
  }
  async function collect(key,consent,includeArticleMetrics=false){
    if(consent!==true)throw Error('请确认本次采集会使用供应商 API 额度');if(active)throw Error('已有同行采集正在进行');
    const owner=state.accounts.find(a=>a.key===key);if(!owner||!owner.enabled)throw Error('账号不存在或已暂停');if(!state.credentials[owner.provider])throw Error('请先配置此供应商的密钥');
    active=true;const id=randomUUID();try{await mutate(s=>{s.job={id,key,state:'running',requests:0,startedAt:new Date().toISOString()};});}catch(error){active=false;throw error;}
    (async()=>{let requests=0;try{
      const token=await secrets.open(state.credentials[owner.provider]);
      async function call(endpoint,payload,method='POST',form=false){
        if(++requests>12)throw Error('已达到本轮 12 次请求上限');await mutate(s=>{s.job.requests=requests;});
        const url=new URL(endpoint,providers[owner.provider].origin),headers={};let body;
        if(method==='GET'){for(const [k,v] of Object.entries(payload))url.searchParams.set(k,String(v));}
        else {body=form?new URLSearchParams(payload).toString():JSON.stringify(payload);headers['Content-Type']=form?'application/x-www-form-urlencoded':'application/json';}
        if(owner.provider==='yddm')headers['X-API-Key']=token;
        const controller=new AbortController();controllers.add(controller);const timeout=setTimeout(()=>controller.abort(),45000);
        try{const response=await request(url.href,{method,headers,body,redirect:'error',signal:controller.signal});if(!response.ok)throw Error('接口 HTTP '+response.status);const reader=response.body.getReader();let size=0;const chunks=[];for(;;){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>8*1024*1024){await reader.cancel();throw Error('供应商响应过大');}chunks.push(Buffer.from(part.value));}const result=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(![0,200,'0','200',undefined].includes(result.code))throw Error('供应商返回错误代码 '+(typeof result.code==='number'?result.code:'未知'));return result;
        }finally{clearTimeout(timeout);controllers.delete(controller);}
      }
      let result;
      if(owner.platform==='douyin'){
        let sec=owner.accountId;
        if(!/^MS4w[\w.-]+$/.test(sec)){
          const share=owner.homepage || 'https://v.douyin.com/'+encodeURIComponent(owner.accountId)+'/';
          const resolved=await call('/douyin/share_id_to_web_id',{share_link:share});
          sec=resolved.data?.sec_user_id||resolved.data?.user?.sec_uid||resolved.data?.user?.sec_user_id||resolved.data?.sec_uid||resolved.sec_user_id||resolved.sec_uid;
          if(!sec&&resolved.data?.aweme_id){const detail=await call('/douyin/aweme_detail',{aweme_id:resolved.data.aweme_id});const author=detail.data?.aweme_detail?.author;
            if(author?.nickname!==owner.name)throw Error('分享作品作者与关注账号名称不一致，未保存');sec=author?.sec_uid;
          }
          if(!/^MS4w[\w.-]+$/.test(sec||''))throw Error('未能从分享链接识别作者账号，请换用该账号主页链接');
        }
        result=await call('/douyin/user_post',{sec_user_id:sec,share_text:'',max_cursor:''});
      }else if(owner.platform==='channels'){
        let v2=owner.accountId;
        if(!v2.startsWith('v2_')){const identity=await call('/fbmain/monitor/v3/wxvideo',{key:token,verifycode:'',type:4,keywords:owner.name});const candidates=(identity.v2_info_list||[]).filter(r=>r.contact?.nickname===owner.name);if(candidates.length!==1)throw Error('未唯一识别视频号，请填写准确的 v2_ 账号标识');v2=candidates[0].contact.username;if(!v2?.startsWith('v2_'))throw Error('视频号标识无效');}
        result=await call('/fbmain/monitor/v3/wxvideo',{key:token,verifycode:'',type:'1',v2_name:v2,last_buffer:''},'POST',true);
      }else{const params={key:token,page:1};if(owner.accountId.startsWith('gh_'))params.ghid=owner.accountId;else params.nickname=owner.name;result=await call('/fbmain/monitor/v3/post_history',params,'GET');
        if(!owner.accountId.startsWith('gh_')){const rows=rowsFrom(result,'wechat');const links=rows.map(r=>publicUrl(first(r,['url','link']))).filter(Boolean);
          const matches=links.length&&links.every(link=>{try{return new URL(link).searchParams.get('__biz')?.replace(/=+$/,'')===owner.accountId.replace(/=+$/,'');}catch{return false;}});
          if(result.nickname!==owner.name&&!matches)throw Error('公众号返回身份与关注账号不一致，未保存');
        }
      }
      const rows=rowsFrom(result,owner.platform).slice(0,20),items=rows.map(r=>normalize(owner.platform,r)).filter(Boolean);
      if(rows.length&&!items.length)throw Error('作品缺少可验证标识，未保存');
      let metricFailures=0;
      if(owner.platform==='wechat'&&includeArticleMetrics===true){
        for(const item of items.slice(0,10)){
          if(!item.url){metricFailures++;continue;}
          try{const detail=await call('/fbmain/monitor/v3/read_zan_pro',{key:token,url:item.url},'POST',true);
            const raw=[detail.data,detail.result,detail.data?.data,detail].find(r=>r&&typeof r==='object'&&['read_num','read_count','read','zan','old_like_num','like_num'].some(k=>r[k]!==undefined));
            if(!raw){metricFailures++;continue;}Object.assign(item.metrics,normalize('wechat',{...raw,mid:'metric',idx:1}).metrics);
          }catch{metricFailures++;}
        }
      }
      const at=new Date().toISOString();await mutate(s=>{const a=s.accounts.find(a=>a.key===key);for(const item of items){const previous=a.items[item.id];const metrics={...previous?.metrics};for(const [field,metric] of Object.entries(item.metrics))metrics[field]={...metric,capturedAt:at};a.items[item.id]={...previous,...item,metrics,capturedAt:at,snapshots:[...(previous?.snapshots||[]),{at,metrics:item.metrics}].slice(-90)};}a.lastSuccess=at;s.job={...s.job,state:'completed',completedAt:at,count:items.length,metricFailures,note:'本轮仅采集接口首页，最多 20 条；未确认历史完整性。'+(owner.platform==='wechat'?(includeArticleMetrics?'另获取前 10 篇阅读指标，未成功 '+metricFailures+' 篇。':'本轮未另调用逐篇阅读接口。'):'')};});
    }catch(error){await mutate(s=>{s.job={...s.job,state:'failed',error:/^(请|未|作品|接口 HTTP|供应商返回错误代码|已达到)/.test(error.message)?error.message:'请求失败，请检查网络、供应商额度和密钥；未自动重试',completedAt:new Date().toISOString()};});}finally{active=false;}})().catch(()=>{active=false;});
    return {job:state.job};
  }
  async function toggle(key,enabled){if(active)throw Error('采集中，请稍后修改');await mutate(s=>{const a=s.accounts.find(a=>a.key===key);if(!a)throw Error('账号不存在');a.enabled=enabled===true;});return dashboard();}
  return {dashboard,saveKeys,add,importLegacy,collect,toggle,close(){for(const c of controllers)c.abort();}};
}
module.exports={createCompetitorService,normalize,rowsFrom,published};
