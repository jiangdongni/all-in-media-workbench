(function () {
  const dialog=$('ai-dialog');
  let account=null,selection=null,preview=null,config=null,busy=false,pollTimer,jobId=null,opening=0,previewRequest=0;
  const contexts=new Map(),contextFields=['business','audience','goal'];
  const post=(route,body)=>api('ai/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const status=text=>{$('ai-status').textContent=text;};
  const rangeText=selection=>(selection.from || '最早')+' 至 '+(selection.to || '最新')+(selection.search ? ' · 搜索：'+selection.search : '');
  function setBusy(value){busy=value;$('ai-preview').disabled=value;$('ai-config-save').disabled=value;$('ai-consent').disabled=value;for(const field of contextFields)$('ai-'+field).disabled=value;updateGenerate();}
  function updateGenerate(){$('ai-generate').disabled=busy || !preview || !config?.configured || !$('ai-consent').checked || Boolean(preview.jobId);}
  function resetPreview(){previewRequest++;preview=null;$('ai-preview-panel').hidden=true;$('ai-consent').checked=false;$('ai-preview').disabled=busy;updateGenerate();}
  for(const field of contextFields)$('ai-'+field).oninput=()=>{
    if(!account || busy)return;
    contexts.set(account.key,Object.fromEntries(contextFields.map(key=>[key,$('ai-'+key).value])));
    resetPreview();status('业务背景已修改，请重新预览数据。');
  };
  function listText(target,values){target.replaceChildren(...values.map(value=>element('li',value)));}
  function factsTable(packet){
    const table=element('table'),head=element('thead'),row=element('tr');
    for(const label of ['指标','累计合计','中位数','已获取'])row.append(element('th',label));head.append(row);table.append(head);
    const body=element('tbody');
    for(const entry of packet.payload.statistics){const row=element('tr');for(const value of [entry.label,number.format(entry.total),display(entry.median),entry.covered+' / '+entry.selected])row.append(element('td',value));body.append(row);}
    table.append(body);const wrap=element('div');wrap.className='table-scroll';wrap.append(table);return wrap;
  }
  async function loadConfig(){
    config=await api('ai/config');
    $('ai-service').value=config.name;$('ai-endpoint').value=config.endpoint;$('ai-model').value=config.model;$('ai-key').value='';
    $('ai-key').placeholder=config.hasKey ? '密钥已加密保存；留空保留，输入新值可替换' : '远程模型首次使用需填写；本机无鉴权模型可留空';
    $('ai-config-note').textContent=config.issue || config.note;
    if(!config.configured)$('ai-config-panel').open=true;
    if(config.activeJobId && !jobId){jobId=config.activeJobId;setBusy(true);clearTimeout(pollTimer);pollJob();}
    updateGenerate();
  }
  async function loadHistory(){
    if(!account)return;
    const key=account.key;
    const response=await api('ai/reports?accountKey='+encodeURIComponent(key));if(account?.key!==key)return;
    $('ai-history').replaceChildren();
    if(!response.reports.length){$('ai-history').append(element('p','还没有报告。首次生成前请先预览数据。'));return;}
    for(const report of response.reports){
      const button=element('button',when(report.createdAt)+' · '+rangeText(report)+' · '+report.workCount+' 条作品 · '+report.model);
      button.type='button';button.className='ai-history-entry';button.onclick=()=>openReport(report.id,key);$('ai-history').append(button);
    }
  }
  function evidenceDetails(report,refs){
    const details=element('details'),summary=element('summary','查看作品与原始指标依据');details.append(summary);
    for(const ref of refs){const fact=report.packet.evidence[ref];if(!fact)continue;
      const block=element('div');block.className='ai-evidence';
      if(fact.kind==='summary'){
        block.append(element('strong',fact.label+'：累计合计 '+number.format(fact.total)+'，中位数 '+display(fact.median)),
          element('p','已获取 '+fact.covered+' / '+fact.selected+' 条作品 · '+fact.scope));
      }else{
        block.append(element('strong',fact.title),element('p',fact.label+'：'+number.format(fact.value)+(fact.unit || '')+' · 发布时间 '+when(fact.publishedAt)+' · 指标采集 '+when(fact.capturedAt)));
        if(fact.numerator!==undefined)block.append(element('p','计算依据：'+fact.numerator+' ÷ '+fact.denominator+' × 1000'));
        const button=element('button','在工作台查看这条作品');button.type='button';
        button.onclick=()=>{
          const live=data.accounts.find(entry=>entry.key===report.accountKey);
          if(!live?.items['id:'+fact.workId]){status('当前作品库里没有这条作品，报告中仍保留生成时的证据。');return;}
          dialog.close();selected[report.platform]=report.accountKey;showPlatform(report.platform);workId=fact.workId;detail();$('detail').scrollIntoView({block:'start'});
        };
        block.append(button);
      }
      details.append(block);
    }
    return details;
  }
  async function openReport(id,key=account?.key){
    try{const report=await api('ai/report?id='+encodeURIComponent(id)+'&accountKey='+encodeURIComponent(key));if(account?.key!==key)return;renderReport(report);}
    catch(error){status('读取报告失败：'+error.message);}
  }
  function renderReport(report){
    const target=$('ai-report');target.hidden=false;target.replaceChildren();
    target.append(element('h3',report.packet.payload.account.platform+' · '+report.packet.payload.account.name+' · AI 复盘'),
      element('p','作品范围：'+rangeText(report.packet.selection)),
      element('p','生成时间 '+when(report.createdAt)+' · 数据快照 '+when(report.packet.createdAt)+' · '+report.service+' / '+report.model),
      element('p',report.result.summary),element('h4','本地计算的数据概况'),factsTable(report.packet));
    if(report.endpoint)target.insertBefore(element('p','模型接口：'+report.endpoint),target.children[3]);
    const ranks=element('details');ranks.append(element('summary','查看各指标领先作品（本地排序）'));
    for(const metric of report.packet.payload.statistics){
      const list=element('ol');
      for(const leader of (metric.leaders || []).slice(0,3)){
        const fact=report.packet.evidence[leader.workRef+':'+metric.field];
        if(fact)list.append(element('li',fact.title+' · '+metric.label+' '+number.format(leader.value)));
      }
      if(list.children.length)ranks.append(element('strong',metric.label),list);
    }
    target.append(ranks);
    for(const [field,title] of [['highlights','表现突出的作品与指标'],['hypotheses','可能的规律（待验证假设）'],['experiments','下一轮值得测试的方向']]){
      target.append(element('h4',title));
      const entries=report.result[field];
      if(!entries.length)target.append(element('p','本次没有形成足够有依据的假设。'));
      for(const entry of entries){const section=element('section');section.className='ai-finding';section.append(element('strong',entry.title));
        if(entry.explanation)section.append(element('p',entry.explanation));
        if(entry.action)section.append(element('p',entry.action),element('p','观察指标：'+entry.measure));
        section.append(evidenceDetails(report,entry.evidence));target.append(section);
      }
    }
    target.append(element('h4','数据范围与限制'));
    const warnings=element('ul');listText(warnings,[...new Set([...report.packet.warnings,...report.result.limitations])]);target.append(warnings);
    target.append(element('p','以上推测和测试方向由模型生成，证据数字来自生成时的本地快照。仅凭标题与指标不能确认内容效果的原因。'));
    target.scrollIntoView({block:'start',behavior:'smooth'});
  }
  async function pollJob(){
    if(!jobId)return;
    try{
      const job=await api('ai/job?id='+encodeURIComponent(jobId));
      if(job.state==='running'){pollTimer=setTimeout(pollJob,1500);return;}
      jobId=null;setBusy(false);
      if(job.state==='failed'){status(job.error+'。请重新预览后再试。');return;}
      status(account?.key===job.accountKey?'报告已生成并保存到本机历史。':'先前账号的报告已生成，请切回该账号查看历史。');await loadHistory();if(account?.key===job.accountKey)await openReport(job.reportId,job.accountKey);
    }catch(error){jobId=null;setBusy(false);status('暂时无法读取任务状态：'+error.message+'。已完成的报告可在历史中查看。');}
  }
  $('ai-open').onclick=async()=>{
    const selectedAccount=current();if(!selectedAccount)return;
    const epoch=++opening;account={key:selectedAccount.key,platform:selectedAccount.platform};
    const context=contexts.get(account.key) || {};for(const field of contextFields)$('ai-'+field).value=context[field] || '';
    const range=publicationRange();selection={platform,accountKey:account.key,...(range.from?{from:range.from}:{}),...(range.to?{to:range.to}:{}),search:$('search').value.trim()};
    resetPreview();$('ai-report').hidden=true;$('ai-scope').textContent=data.platforms[platform].name+' · '+accountName(selectedAccount)+' · '+rangeText(selection);
    if(!dialog.open)dialog.showModal();status(jobId?'报告正在生成，可稍后查看历史。':'加载模型配置和报告历史…');
    try{await loadConfig();if(epoch!==opening)return;await loadHistory();if(!jobId)status(config.configured?'模型已配置。点击「预览本次数据」确认后再发送。':'先配置模型，或先预览数据；预览不会调用模型。');}
    catch(error){status('读取失败：'+error.message);}
  };
  $('ai-close').onclick=()=>dialog.close();
  $('ai-config-form').onsubmit=async event=>{
    event.preventDefault();$('ai-config-save').disabled=true;
    try{await post('config',{name:$('ai-service').value,endpoint:$('ai-endpoint').value,model:$('ai-model').value,apiKey:$('ai-key').value});
      $('ai-key').value='';await loadConfig();resetPreview();$('ai-config-result').textContent='配置已保存。请重新预览，确认发送到此服务。';}
    catch(error){$('ai-config-result').textContent='保存失败：'+error.message;}
    finally{$('ai-config-save').disabled=busy;}
  };
  $('ai-preview').onclick=async()=>{
    if(!selection || busy)return;resetPreview();$('ai-preview').disabled=true;const requestId=previewRequest,epoch=opening;status('正在本机整理数据，不会调用模型…');
    try{const prepared=await post('preview',{...selection,business:$('ai-business').value,audience:$('ai-audience').value,goal:$('ai-goal').value});
      if(requestId!==previewRequest || epoch!==opening)return;
      preview=prepared;config=preview.config;
      $('ai-preview-panel').hidden=false;
      $('ai-destination').textContent=preview.destination.endpoint?'发送到：'+preview.destination.name+' · '+preview.destination.endpoint+' · 模型 '+preview.destination.model:'尚未配置模型；本次仅预览，不会发送。';
      $('ai-preview-summary').textContent='本机已收录 '+preview.totalArchived+' 条，本次筛选 '+preview.payload.works.length+' 条。将发送账号名称、平台、标题（每条最多 200 字）、日期、已取得的指标和你填写的业务背景，约 '+Math.ceil(new TextEncoder().encode(JSON.stringify(preview.payload)).byteLength/1024)+' KB 文本。不发送账号 ID、作品链接、封面、Cookie 或平台登录凭证；模型密钥仅用于向所选服务鉴权，不放进分析正文或报告。'+(preview.missingDateExcluded?'有 '+preview.missingDateExcluded+' 条发布时间未知的作品未纳入日期筛选。':'');
      $('ai-preview-facts').replaceChildren(factsTable(preview));listText($('ai-preview-warnings'),preview.warnings);
      $('ai-payload').textContent=JSON.stringify(preview.payload,null,2);updateGenerate();status('数据预览已就绪，快照时间 '+when(preview.createdAt)+'。'+(config.configured?'确认目的地和内容后，勾选并点击「发送并生成复盘」。':'请先完成模型配置，再重新预览。'));
    }catch(error){if(epoch===opening){resetPreview();status('无法准备复盘：'+error.message);}}
    finally{if(epoch===opening && requestId===previewRequest)$('ai-preview').disabled=busy;}
  };
  $('ai-consent').onchange=updateGenerate;
  $('ai-generate').onclick=async()=>{
    if(busy || !preview || !$('ai-consent').checked || !config?.configured)return;
    const approved=preview;
    setBusy(true);status('正在请求模型生成复盘，通常需要几十秒，最多等待两分钟…');
    try{const job=await post('generate',{previewId:approved.id,consent:true});approved.jobId=job.id;jobId=job.id;clearTimeout(pollTimer);pollJob();}
    catch(error){setBusy(false);status('未能开始生成：'+error.message);}
  };
  $('ai-history-refresh').onclick=()=>loadHistory().catch(error=>status('历史读取失败：'+error.message));
})();
