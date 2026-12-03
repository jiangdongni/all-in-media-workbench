(function(){
  let loading=false,state=null,poll,activePeer='',peerGroups={};
  let updating=false,updateResults=[],updatePeer='';
  try{peerGroups=JSON.parse(localStorage.getItem('all-in-peer-groups')||'{}');if(!peerGroups||Array.isArray(peerGroups)||typeof peerGroups!=='object')peerGroups={};activePeer=localStorage.getItem('all-in-active-peer')||'';}catch{}
  const peerName=a=>peerGroups[a.key] || a.group || ({'伊之密注塑机':'伊之密'})[a.name] || a.name;
  const saveGroup=(key,name)=>{peerGroups[key]=name;localStorage.setItem('all-in-peer-groups',JSON.stringify(peerGroups));};
  function selectPeer(name){activePeer=name;localStorage.setItem('all-in-active-peer',name);draw();}
  const showWorks=key=>{$('peer-works-'+key)?.scrollIntoView({behavior:'smooth',block:'start'});};
  const host=$('competitors-panel');
  const post=(action,body)=>api('competitors/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const button=(label,action)=>{const b=element('button',label);b.type='button';b.onclick=action;return b;};
  const message=element('p');message.setAttribute('role','status');
  function metricLabel(field,metric){
    // Verified against the supplier's read_zan_pro field documentation.
    return ({read:'阅读量',zan:'点赞',looking:'在看',share_num:'转发',collect_num:'收藏'})[field] || metric?.label || field;
  }
  function field(form,label,type='text'){const wrap=element('label',label),input=element('input');input.type=type;wrap.append(input);form.append(wrap);return input;}
  async function action(fn){try{message.textContent='处理中…';await fn();await load();message.textContent='已完成。';}catch(error){message.textContent=error.message;}}
  async function updatePeerData(accounts,includeArticleMetrics){
    if(updating||state.job?.state==='running')return;
    const targets=accounts.filter(a=>a.enabled);
    updating=true;updatePeer=activePeer;
    updateResults=targets.map(a=>({key:a.key,label:(data.platforms[a.platform]?.name||a.platform)+' · '+a.name,status:'等待更新'}));
    clearTimeout(poll);draw();
    try{
      for(const row of updateResults){
        row.status='正在请求接口…';draw();
        try{
          const started=await post('collect',{key:row.key,consent:true,includeArticleMetrics});
          const jobId=started.job?.id;
          if(!jobId)throw Error('接口未返回采集任务，已停止本轮更新');
          const deadline=Date.now()+12*60*1000;
          for(;;){
            state=await api('competitors');const job=state.job;
            if(job?.id!==jobId)throw Error('采集任务已变化，请查看账号的最近采集时间');
            if(job.state!=='running'){
              row.status=job.state==='completed'?'已更新 '+job.count+' 条 · '+job.requests+' 次请求'+(job.metricFailures?' · '+job.metricFailures+' 篇文章指标未更新':'')+' · '+(job.note||''):'更新失败：'+(job.error||'任务中断');break;
            }
            row.status='正在采集 · 已请求 '+job.requests+' 次';if(view==='competitors')draw();
            if(Date.now()>deadline)throw Error('等待超时；任务可能仍在执行，请查看最近采集状态');
            await new Promise(resolve=>setTimeout(resolve,2000));
          }
        }catch(error){row.status=error.message;break;}
        if(view==='competitors')draw();
      }
    }finally{for(const row of updateResults)if(row.status==='等待更新')row.status='本轮未执行，请重新发起更新';updating=false;await load();}
  }
  function overviewCards(accounts){
    const grid=element('div');grid.className='overview-grid peer-overview';
    for(const owner of accounts){
      const items=publishedInRange(Object.values(owner.items),publicationRange());
      const card=element('article');card.className='card overview-platform';
      const header=element('div');header.className='overview-platform-header peer-card-header';
      const title=element('h2',data.platforms[owner.platform]?.name || owner.platform),logo=element('img');logo.className='platform-logo';logo.src='/logos/'+owner.platform+(owner.platform==='douyin'?'.ico':'.png');logo.alt='';title.prepend(logo);
      const open=button('查看作品',()=>showWorks(owner.key));open.setAttribute('aria-label','查看'+owner.name+'的'+title.textContent+'作品');header.append(title,open);
      card.append(header,element('p',owner.name+' · '+items.length+' 条作品'+(!owner.enabled?' · 已暂停关注':'')));
      const primary=owner.platform==='wechat'?['read_num','read_count','read','int_page_read_count']:['play_count','read_count','view_count'];
      const observed=[...new Set(items.flatMap(item=>Object.keys(item.metrics)))];
      const main=primary.find(f=>observed.includes(f)) || primary[0];
      const fields=[main,...observed.filter(f=>f!==main)];
      const metrics=element('dl');metrics.className='overview-metrics';
      for(const field of fields){const known=items.flatMap(i=>Number.isFinite(i.metrics[field]?.value)?[i.metrics[field].value]:[]);
        const observedMetric=items.find(i=>i.metrics[field])?.metrics[field];
        const label=observedMetric?metricLabel(field,observedMetric):(owner.platform==='wechat'?'阅读量':'播放量');
        const row=element('div'),value=element('dd',known.length?number.format(known.reduce((a,b)=>a+b,0)):'未获取');
        value.append(element('small',known.length?'已获取 '+known.length+' / '+items.length+' 条':owner.lastSuccess?'接口尚未返回此指标':'尚未采集'));
        if(owner.platform==='douyin'&&field==='play_count'&&known.length&&known.every(n=>n===0)&&items.some(i=>(i.metrics.digg_count?.value||0)>0))value.append(element('small','接口播放量均返回 0，待核实；不据此判断实际播放。'));
        const name=element('dt',label);name.title='接口原字段：'+field;value.title='汇总来源字段：'+field+'；每条作品的指标采集时间见下方表格。';
        row.append(name,value);metrics.append(row);
      }card.append(metrics);
      const updated=element('p',(owner.lastSuccess?'最近采集 '+when(owner.lastSuccess):'最近采集：尚未采集')+' · '+(owner.provider==='yddm'?'云端点':'大家拉'));updated.className='card-updated';card.append(updated);grid.append(card);
    }return grid;
  }
  function draw(){
    const names=[...new Set(state.accounts.map(peerName))];if(!names.includes(activePeer))activePeer=names[0]||'';const accounts=state.accounts.filter(a=>peerName(a)===activePeer);
    host.replaceChildren();$('summary').textContent=activePeer+' · '+accounts.length+' 个平台账号 · '+accounts.reduce((n,a)=>n+publishedInRange(Object.values(a.items),publicationRange()).length,0)+' 条符合日期的作品';
    const tabs=element('div');tabs.className='platform-tabs peer-tabs';tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','选择同行');
    for(const name of names){const tab=button(name,()=>selectPeer(name));tab.setAttribute('role','tab');tab.setAttribute('aria-selected',String(name===activePeer));tab.onclick=()=>selectPeer(name);tabs.append(tab);}host.append(tabs);const info=element('p','第三方接口数据 · 指标按所选作品的累计值汇总 · 未获取不计为零');info.className='ai-note';host.append(info,message);
    const updateBar=element('section');updateBar.className='ai-section peer-update-bar';
    updateBar.append(element('h2','更新同行数据'),element('p','「同步数据」更新自有账号；这里单独更新当前同行的所有已启用平台。会使用供应商 API 额度，每个账号最多 12 次请求，不自动重试。仅更新接口首页最近作品，不补抓全部历史。'));
    const consentLabel=element('label'),consentCheck=element('input');consentCheck.type='checkbox';consentLabel.append(consentCheck,document.createTextNode(' 允许本次使用接口额度'));
    const extraLabel=element('label'),extraCheck=element('input');extraCheck.type='checkbox';extraCheck.checked=true;extraLabel.append(extraCheck,document.createTextNode(' 同时更新公众号前 10 篇文章的阅读／互动指标（每个公众号增加最多 10 次请求）'));
    const updateButton=button(updating?'正在更新 '+updatePeer+'…':'更新 '+activePeer+' 的同行数据',()=>{if(!consentCheck.checked){message.textContent='请先勾选「允许本次使用接口额度」。';return;}updatePeerData(accounts,extraCheck.checked).catch(e=>{message.textContent=e.message;});});
    updateButton.disabled=updating||state.job?.state==='running'||!accounts.some(a=>a.enabled);consentCheck.disabled=extraCheck.disabled=updating;
    updateBar.append(consentLabel,extraLabel,updateButton);
    if(updateResults.length){updateBar.append(element('h3',updatePeer+' · 本轮更新结果'));const results=element('ul');results.setAttribute('aria-live','polite');for(const row of updateResults)results.append(element('li',row.label+'：'+row.status));updateBar.append(results);}
    if(updating)updateBar.append(element('p','请保持工作台窗口打开，平台会按顺序更新。'));
    host.append(updateBar);
    const setup=element('details');setup.className='ai-section';setup.append(element('summary','管理关注账号与采集'));
    setup.append(element('p','导入旧项目只迁移同行账号和加密密钥，不调用供应商，也不扣采集额度。'));
    const migrate=button('导入旧项目的同行账号与接口配置',()=>action(()=>post('import-legacy',{})));migrate.disabled=!state.legacyAvailable||state.job?.state==='running';setup.append(migrate);
    const form=element('form');form.className='ai-form';const inputs={};for(const p of state.providers){inputs[p.id]=field(form,p.name+' API 密钥'+(p.configured?'（已保存，留空保留）':''),'password');inputs[p.id].autocomplete='new-password';}
    const save=element('button','加密保存密钥');save.type='submit';form.append(save);form.onsubmit=e=>{e.preventDefault();action(async()=>{await post('config',Object.fromEntries(Object.entries(inputs).map(([id,input])=>[id,input.value])));for(const input of Object.values(inputs))input.value='';});};setup.append(form);
    const add=element('form');add.className='ai-form';const platformLabel=element('label','平台'),platform=element('select');platform.append(new Option('抖音','douyin'),new Option('视频号','channels'),new Option('微信公众号','wechat'));platformLabel.append(platform);add.append(platformLabel);const group=field(add,'所属同行（标签页名称）');group.value=activePeer;group.required=true;const name=field(add,'账号名'),id=field(add,'账号标识：抖音 MS4w…／视频号 v2_…／公众号 gh_… 或 biz'),homepage=field(add,'主页链接（可选）','url');name.required=id.required=true;const submit=element('button','添加／更新关注账号');submit.type='submit';add.append(submit);add.onsubmit=e=>{e.preventDefault();action(async()=>{const result=await post('account',{platform:platform.value,name:name.value,accountId:id.value,homepage:homepage.value});const added=result.accounts.find(a=>a.platform===platform.value&&a.accountId===id.value.trim());if(added)saveGroup(added.key,group.value.trim());activePeer=group.value.trim();});};setup.append(add);host.append(setup);
    const job=state.job,jobInfo=element('p');jobInfo.className='review-scope-note';jobInfo.textContent=job?('最近采集：'+({running:'正在采集',completed:'已完成',failed:'失败',interrupted:'已中断'})[job.state]+' · 已发出 '+job.requests+' 次接口请求'+(job.count!==undefined?' · 已保存 '+job.count+' 条':'')+' · '+(job.error||job.note||'等待供应商返回')):'尚未采集。每个账号单独点击，可能使用供应商额度。';if(job&&accounts.some(a=>a.key===job.key))host.append(jobInfo);
    if(!state.accounts.length){setup.open=true;host.append(element('p','还没有关注账号，可导入旧项目或手动添加。'));return;}
    const cards=element('div');cards.className='competitor-accounts';
    for(const a of accounts){const card=element('section');card.className='ai-section';card.append(element('h3',a.name),element('p',(data.platforms[a.platform]?.name||a.platform)+' · '+(a.provider==='yddm'?'云端点':'大家拉')),element('small','最近成功采集：'+(a.lastSuccess?when(a.lastSuccess):'未采集')+' · 已保存 '+Object.keys(a.items).length+' 条'));
      const grouping=element('div'),groupInput=element('input');groupInput.value=peerName(a);groupInput.setAttribute('aria-label',a.name+'所属同行');grouping.append(groupInput,button('修改所属同行',()=>{if(!groupInput.value.trim())return;saveGroup(a.key,groupInput.value.trim());draw();}));card.append(grouping);
      const consent=element('label','本次允许使用供应商额度（最多 12 次请求，不自动重试）'),check=element('input');check.type='checkbox';consent.prepend(check);card.append(consent);
      const extra=element('input');extra.type='checkbox';if(a.platform==='wechat'){const label=element('label','额外获取前 10 篇文章的阅读／互动指标（增加最多 10 次请求）');label.prepend(extra);card.append(label);}
      const collect=button('采集此账号',()=>{if(!check.checked){message.textContent='请先确认本次接口额度使用。';return;}action(async()=>{await post('collect',{key:a.key,consent:true,includeArticleMetrics:extra.checked});message.textContent='采集已启动，请稍候。';});});collect.disabled=updating||!a.enabled||job?.state==='running';card.append(collect,button(a.enabled?'暂停关注':'恢复关注',()=>action(()=>post('toggle',{key:a.key,enabled:!a.enabled}))),button('查看作品',()=>showWorks(a.key)));cards.append(card);
    }setup.append(element('h3','按账号采集'),cards);
    host.append(element('h2',activePeer+' · 数据总览'),overviewCards(accounts),element('h2','各平台数据'));
    for(const owner of accounts)renderWorks(owner);
  }
  function renderWorks(owner){
    const section=element('section');section.id='peer-works-'+owner.key;section.className='peer-work-section';host.append(section);
    section.append(element('h3',(data.platforms[owner.platform]?.name||owner.platform)+' · '+owner.name));
    const items=publishedInRange(Object.values(owner.items),publicationRange()).sort((a,b)=>(b.publishedAt||'').localeCompare(a.publishedAt||''));
    if(!items.length){section.append(element('p','当前日期范围没有作品，或该账号尚未采集。'));return;}
    const fields=[...new Set(items.flatMap(item=>Object.keys(item.metrics)))],table=element('table'),head=element('thead'),row=element('tr');for(const label of ['作品标题','发布时间',...fields.map(f=>metricLabel(f,items.find(i=>i.metrics[f])?.metrics[f])),'最近采集'])row.append(element('th',label));fields.forEach((f,index)=>{row.children[index+2].title='接口原字段：'+f;});head.append(row);table.append(head);const body=element('tbody');
    for(const item of items){const row=element('tr'),title=element('td');if(item.url){const a=element('a',item.title||'标题未获取');a.href=item.url;a.target='_blank';a.rel='noopener noreferrer';title.append(a);}else title.textContent=item.title||'标题未获取';row.append(title,element('td',item.publishedAt?when(item.publishedAt):'未获取'));
      for(const f of fields){const metric=item.metrics[f],cell=element('td',metric?number.format(metric.value):'未获取');cell.title=metric?'来源字段：'+metric.sourceField+' · 采集于 '+when(metric.capturedAt):'接口未返回';row.append(cell);}row.append(element('td',when(item.capturedAt)));body.append(row);
    }table.append(body);const scroll=element('div');scroll.className='table-scroll';scroll.append(table);section.append(scroll,element('p','本表仅为已保存的接口结果，不代表账号全部历史。每项指标的采集时间可在数值上悬停查看。'));
  }
  async function load(){state=await api('competitors');if(view!=='competitors')return;draw();clearTimeout(poll);if(state.job?.state==='running'&&!updating)poll=setTimeout(()=>load().catch(e=>{message.textContent=e.message;}),2000);}
  window.WorkbenchCompetitors={open:async()=>{if(loading)return;loading=true;try{await load();}catch(error){host.replaceChildren(element('p','同行观察服务暂不可用，请退出并重新打开工作台以加载新功能。'+error.message));}finally{loading=false;}}};
})();
