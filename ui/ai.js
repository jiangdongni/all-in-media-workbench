(function () {
  let requestedReportId='',lastScope='',opening=0,previewRequest=0,config=null,busy=false,preview=null,sections=[],freshPreviewAt=0;
  const contextFields=['business','audience','goal'];
  const post=(route,body)=>api('ai/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const status=text=>{$('ai-status').textContent=text;};
  const rangeText=selection=>(selection.from || '最早')+' 至 '+(selection.to || '最新')+(selection.search ? ' · 搜索：'+selection.search : '');
  function updateGenerate(){$('ai-generate').disabled=busy || !preview?.length || !config?.configured || !$('ai-consent').checked;}
  function setBusy(value){
    busy=value;
    for(const id of ['ai-preview','ai-config-save','ai-consent','clear-dates','export-from','export-to','review-search',...contextFields.map(key=>'ai-'+key)])$(id).disabled=value;
    for(const select of document.querySelectorAll('.batch-account'))select.disabled=value;
    updateGenerate();
  }
  function resetPreview(){previewRequest++;preview=null;freshPreviewAt=0;$('ai-preview-panel').hidden=true;$('ai-consent').checked=false;updateGenerate();}
  for(const field of contextFields)$('ai-'+field).oninput=()=>{if(!busy){resetPreview();status('背景已修改，请重新预览四个平台的数据。');}};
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
    $('ai-key').placeholder=config.hasKey?'已保存；留空保留原密钥':'首次使用请填写密钥';
    $('ai-config-note').textContent=config.issue || config.note;
    if(!config.configured)$('ai-config-panel').open=true;
    updateGenerate();return config;
  }
  function evidenceDetails(report,refs){
    const details=element('details'),summary=element('summary','查看作品与原始指标依据');details.append(summary);
    for(const ref of refs){const fact=report.packet.evidence[ref];if(!fact)continue;
      const block=element('div');block.className='ai-evidence';
      if(fact.kind==='summary'){
        block.append(element('strong',fact.label+'：累计合计 '+number.format(fact.total)+'，中位数 '+display(fact.median)),
          element('p','已获取 '+fact.covered+' / '+fact.selected+' 条作品 · '+fact.scope));
      }else if(fact.kind==='cohort'){
        block.append(element('strong',fact.label+' · '+fact.ageBand),element('p','本组 '+fact.count+' 条，中位数 '+display(fact.median)+'。'+(fact.comparable?'可作描述性参照。':'样本不足 5 条，不作高低判断。')),element('p',fact.scope));
      }else{
        block.append(element('strong',(fact.source==='history'?'历史参照 · ':'本期作品 · ')+fact.title),element('p',fact.label+'：'+number.format(fact.value)+(fact.unit || '')+' · 发布时间 '+when(fact.publishedAt)+' · 指标采集 '+when(fact.capturedAt)));
        if(fact.numerator!==undefined)block.append(element('p','计算依据：'+fact.numerator+' ÷ '+fact.denominator+' × 1000'));
        if(fact.numerator===undefined && fact.cohortRef){const group=report.packet.evidence[fact.cohortRef];
          if(group)block.append(element('p','采到该指标时已发布 '+fact.observationDays+' 天；'+group.ageBand+'组共 '+group.count+' 条，中位数 '+display(group.median)+'。'+(group.comparable?'仅为粗分组参照。':'样本不足，不判断高低。')));
        }
        const button=element('button','在工作台查看这条作品');button.type='button';
        button.onclick=()=>{
          const live=data.accounts.find(entry=>entry.key===report.accountKey);
          if(!live?.items['id:'+fact.workId]){status('当前作品库里没有这条作品，报告中仍保留生成时的证据。');return;}
          selected[report.platform]=report.accountKey;showPlatform(report.platform);workId=fact.workId;detail();$('detail').scrollIntoView({block:'start'});
        };
        block.append(button);
      }
      details.append(block);
    }
    return details;
  }
  function visualReport(report){
    const packet=report.packet,wrap=element('div');wrap.className='review-visuals';
    if(!packet.payload.statistics.length){wrap.append(element('p','当前筛选暂无已获取的指标。'));return wrap;}
    const cards=element('div');cards.className='review-kpis';
    for(const metric of packet.payload.statistics){const card=element('div');card.className='review-kpi';
      card.append(element('span',metric.label),element('strong',number.format(metric.total)),element('small','已获取 '+metric.covered+' / '+metric.selected+' 条 · 中位数 '+display(metric.median)));cards.append(card);
    }wrap.append(cards);
    const grid=element('div');grid.className='review-charts';
    const rank=element('section');rank.className='review-chart';
    rank.append(element('h4','哪些作品最突出？'));
    const select=element('select');select.setAttribute('aria-label','作品排行指标');
    select.append(...packet.payload.statistics.map(metric=>new Option(metric.label,metric.field)));
    const bars=element('div');rank.append(select,bars);
    function drawRank(){
      bars.replaceChildren();const metric=packet.payload.statistics.find(entry=>entry.field===select.value);
      const sorted=packet.payload.works.filter(work=>Number.isFinite(work.metrics[metric.field])).sort((a,b)=>b.metrics[metric.field]-a.metrics[metric.field]).slice(0,5);
      const max=sorted[0]?.metrics[metric.field] || 1;
      for(const work of sorted){const row=element('div');row.className='review-bar-row';
        const button=element('button',work.title || '标题未获取');button.title=work.title;button.onclick=()=>{
          const live=data.accounts.find(entry=>entry.key===report.accountKey);if(!live?.items['id:'+packet.evidence[work.ref+':'+metric.field]?.workId])return;
          selected[report.platform]=report.accountKey;showPlatform(report.platform);workId=packet.evidence[work.ref+':'+metric.field].workId;detail();$('detail').scrollIntoView({block:'start'});
        };
        const track=element('div');track.className='review-bar-track';const fill=element('span');fill.style.width=(work.metrics[metric.field]/max*100)+'%';track.append(fill);
        row.append(button,element('strong',number.format(work.metrics[metric.field])),track);bars.append(row);
      }
    }select.onchange=drawRank;drawRank();grid.append(rank);
    const distribution=element('section');distribution.className='review-chart';const primary=packet.payload.primaryMetric || packet.payload.statistics[0].field;
    const label=packet.payload.metricDefinitions[primary];distribution.append(element('h4',label+'分布：大部分作品在哪个区间？'));
    const values=packet.payload.works.flatMap(work=>Number.isFinite(work.metrics[primary]) ? [work.metrics[primary]] : []);
    const bins=[{label:'0',min:0,max:0},{label:'1–100',min:1,max:100},{label:'101–500',min:101,max:500},{label:'501–1,000',min:501,max:1000},{label:'1,001及以上',min:1001,max:Infinity}].map(bin=>({...bin,count:values.filter(value=>value>=bin.min&&value<=bin.max).length}));
    const max=Math.max(1,...bins.map(bin=>bin.count));
    for(const bin of bins){const row=element('div');row.className='review-bar-row';const track=element('div');track.className='review-bar-track';const fill=element('span');fill.style.width=(bin.count/max*100)+'%';track.append(fill);row.append(element('span',bin.label),element('strong',bin.count+' 条'),track);distribution.append(row);}
    distribution.append(element('p','横轴为作品数量；未获取 '+(packet.payload.works.length-values.length)+' 条未纳入。0 值单独列出。'));
    grid.append(distribution);wrap.append(grid);return wrap;
  }
  function evidenceGraphic(report,refs){
    const block=element('div');block.className='evidence-graphics';
    const facts=refs.map(ref=>report.packet.evidence[ref]).filter(fact=>fact?.kind==='work');
    for(const fact of facts.slice(0,2)){
      const chart=element('div');chart.className='evidence-mini';
      const name=element('p',(fact.source==='history'?'历史 · ':'本期 · ')+fact.title);name.className='evidence-work-name';name.title=fact.title;chart.append(name,element('small',fact.label));
      const group=report.packet.evidence[fact.cohortRef];
      const summary=report.packet.payload.statistics.find(entry=>entry.field===fact.metric);
      const baseline=group?.comparable ? {value:group.median,label:group.ageBand+'组中位数'} : fact.numerator===undefined && summary ? {value:summary.median,label:'本期样本中位数（发布时长不同）'} : null;
      const values=[{value:fact.value,label:'本作品'},...(baseline?[baseline]:[])];const max=Math.max(1,...values.map(item=>item.value));
      for(const item of values){const row=element('div');row.className='review-bar-row';const track=element('div');track.className='review-bar-track';const fill=element('span');fill.style.width=(item.value/max*100)+'%';track.append(fill);row.append(element('span',item.label),element('strong',number.format(item.value)),track);chart.append(row);}
      if(baseline)chart.append(element('small','粗略参照，不代表相同观察期或内容效果'));
      block.append(chart);
    }
    if(!facts.length)block.append(element('small','本条依据为汇总指标，可展开核对。'));
    return block;
  }
  function renderReport(report,target){target.hidden=false;target.replaceChildren();
    const read=text=>WorkbenchReviewText.readable(text,report.packet);
    const reportHeading=element('div');reportHeading.className='report-heading';
    const identity=element('div');identity.append(element('small','REPORT · 数据复盘'),element('h3',report.packet.payload.account.platform+' · '+report.packet.payload.account.name));
    reportHeading.append(identity,element('span',rangeText(report.packet.selection)));target.append(reportHeading,
      element('p','报告生成于 '+when(report.createdAt)+' · 数据快照 '+when(report.packet.createdAt)));
    const scopeNote=element('p','AI 依据为生成时快照；上方图表为当前作品库。新同步的数据需要重新生成才能进入 AI 结论。');scopeNote.className='review-scope-note';target.insertBefore(scopeNote,target.children[1]);
    const summary=element('details');summary.append(element('summary','查看 AI 总结与报告信息'),element('p',read(report.result.summary)),element('p','数据快照 '+when(report.packet.createdAt)+' · '+report.service+' / '+report.model));
    if(report.endpoint)summary.append(element('p','模型接口：'+report.endpoint));target.append(summary);
    if(report.qualityWarning)target.insertBefore(element('p',report.qualityWarning),target.children[1]);
    const causes=report.result.causeAnalyses;
    if(causes?.length){
      target.append(element('h4','先看结论'));
      target.append(element('p','本期 '+report.packet.payload.works.length+' 条作品 · 以下是可能原因，还不能当作定论。'));
      const grid=element('div');grid.className='review-causes';target.append(grid);
      for(const [index,cause] of causes.entries()){
        const card=element('section');card.className='ai-finding cause-card';
        const label=element('div');label.className='cause-card-label';label.append(element('span',String(index+1).padStart(2,'0')),element('small','可能的原因 · 待验证'));card.append(label);
        const question=element('strong',read(cause.question));question.className='cause-question';card.append(question);
        const brief=element('p',WorkbenchReviewText.brief(read(cause.conclusion)));brief.className='cause-reader-brief';card.append(brief);
        const unknown=element('p','还不能确定：'+cause.missingData.slice(0,2).map(read).join('、')+'等信息还不完整。');unknown.className='cause-reader-missing';card.append(unknown);
        const detail=element('details');detail.className='cause-full-detail';detail.append(element('summary','展开依据和完整解释'));card.append(detail);
        const confidence=element('span',cause.confidence==='medium'?'多项线索 · 尚未证实':'线索有限 · 尚未证实');confidence.className='cause-confidence';detail.append(confidence);
        detail.append(element('p','可能原因：'+read(cause.possibleCause)));
        const evidenceGrid=element('div');evidenceGrid.className='cause-evidence-grid';
        const support=element('section');support.append(element('h4','支持它的证据'),evidenceGraphic(report,cause.supportingEvidence),evidenceDetails(report,cause.supportingEvidence));evidenceGrid.append(support);
        const counter=element('section');counter.append(element('h4','反例与不一致之处'));
        if(cause.contradictingEvidence.length)counter.append(evidenceGraphic(report,cause.contradictingEvidence),evidenceDetails(report,cause.contradictingEvidence));
        else counter.append(element('p','尚未找到足够可比的反例，不能据此认定原因成立。'));
        const search=element('details');search.append(element('summary','如何检查反例？'),element('p',read(cause.counterSearch)));counter.append(search);evidenceGrid.append(counter);detail.append(evidenceGrid);
        detail.append(element('p','当前判断：'+read(cause.conclusion)));
        const alternatives=element('details');alternatives.append(element('summary','还有哪些解释？还缺什么信息？'));
        for(const alternative of cause.alternativeExplanations){alternatives.append(element('p',read(alternative.explanation)));if(alternative.evidence.length)alternatives.append(evidenceDetails(report,alternative.evidence));}
        const missing=element('ul');listText(missing,cause.missingData.map(read));alternatives.append(missing);detail.append(alternatives,element('p','怎样分辨这些原因：'+read(cause.verification)));grid.append(card);
      }
    }else target.append(element('p','这份旧报告采用指标解读结构。点击下方预览并生成新报告，可使用原因分析。'));
    const more=element('details');more.className='review-more';more.append(element('summary','展开其他发现、数据和测试方案'));target.append(more);
    /* Full statistics are available in the charts above. */
    const extra=element('details');extra.append(element('summary','查看报告快照的统计与发布时长对照'));more.append(extra);
    const primary=report.packet.payload.statistics.find(metric=>metric.field===report.packet.payload.primaryMetric),leader=primary?.leaders?.[0];
    if(leader?.sharePercent!==null && leader?.sharePercent!==undefined){const work=report.packet.payload.works.find(work=>work.ref===leader.workRef);
      if(work)extra.append(element('p','本地事实：'+primary.label+'最多的作品是《'+work.title+'》，占本次已获取'+primary.label+'合计的 '+number.format(leader.sharePercent)+'%。这表示累计贡献，不代表内容效果或因果。'));
    }
    const ranks=element('details');ranks.append(element('summary','查看各指标领先作品（本地排序）'));
    for(const metric of report.packet.payload.statistics){
      const list=element('ol');
      for(const leader of (metric.leaders || []).slice(0,3)){
        const fact=report.packet.evidence[leader.workRef+':'+metric.field];
        if(fact)list.append(element('li',fact.title+' · '+metric.label+' '+number.format(leader.value)+(leader.sharePercent!==null && leader.sharePercent!==undefined ? ' · 占已获取合计 '+number.format(leader.sharePercent)+'%' : '')));
      }
      if(list.children.length)ranks.append(element('strong',metric.label),list);
    }
    extra.append(ranks);
    const groups=(report.packet.payload.cohorts || []).filter(group=>group.field===report.packet.payload.primaryMetric);
    if(groups.length){
      const panel=element('details');panel.append(element('summary','查看发布时长对照（本地计算）'));
      panel.append(element('p','按采到该指标时已发布的天数粗分组，仅覆盖当前筛选；不是发布后相同天数的表现，也不是行业水平。'));
      for(const group of groups)panel.append(element('p',group.ageBand+'：'+group.count+' 条 · '+group.label+'中位数 '+display(group.median)+' · '+(group.comparable?'可作粗略参照':'样本不足 5 条，不作高低判断')));
      extra.append(panel);
    }
    for(const [field,title] of [['highlights','重点发现 · 看数字对比'],['experiments','下一步 · 试什么']]){
      more.append(element('h4',title));const grid=element('div');grid.className='review-findings';more.append(grid);
      for(const entry of report.result[field]){const card=element('section');card.className='ai-finding visual-finding';
        const heading=element('strong',read(entry.title));heading.className='finding-title';heading.title=read(entry.title);card.append(heading);
        if(field==='highlights')card.append(evidenceGraphic(report,entry.evidence));
        else {const steps=element('div');steps.className='action-flow';
          for(const [key,label] of [['change','① 改一个变量'],['action','② 小批量执行'],['measure','③ 同期看结果']]){
            const step=element('div');step.append(element('small',label));const text=element('p',read(entry[key] || entry.action));text.className='action-brief';text.title=read(entry[key] || entry.action);step.append(text);steps.append(step);
          }card.append(steps);
        }
        const explanation=element('details');explanation.append(element('summary',field==='highlights'?'为什么这样判断？':'完整测试方法与判断标准'));
        if(entry.explanation)explanation.append(element('p',read(entry.explanation)));
        for(const key of ['hypothesis','change','control','action','measure','decision'])if(entry[key])explanation.append(element('p',read(entry[key])));
        explanation.append(evidenceDetails(report,entry.evidence));card.append(explanation);grid.append(card);
      }
    }
    const appendix=element('details');appendix.className='review-appendix';appendix.append(element('summary','待验证假设与数据限制'));
    for(const entry of report.result.hypotheses)appendix.append(element('strong',read(entry.title)),element('p',read(entry.explanation)),evidenceDetails(report,entry.evidence));
    const warnings=element('ul');listText(warnings,[...new Set([...report.packet.warnings,...report.result.limitations].map(read))]);appendix.append(warnings);more.append(appendix);

  }
  function note(entry,text,state='idle'){
    entry.message.textContent=text;entry.root.dataset.state=state;
    entry.badge.textContent=({idle:'待生成',ready:'已生成',running:'生成中',syncing:'同步中',failed:'未完成',skipped:'已跳过'})[state];
  }
  async function readSaved(entry,meta,epoch=opening){
    const report=await api('ai/report?id='+encodeURIComponent(meta.id)+'&accountKey='+encodeURIComponent(entry.account.key));
    if(epoch!==opening || !WorkbenchReviewText.matches(report.packet.selection,entry.selection))return;
    renderReport(report,entry.report);entry.saved=meta.id;note(entry,'已生成 · '+when(report.createdAt),'ready');
    if(requestedReportId===meta.id){requestedReportId='';entry.root.scrollIntoView({block:'start'});}
  }
  async function loadHistory(epoch=opening){
    const results=await Promise.all(sections.filter(entry=>entry.account).map(async entry=>{
      try{return {entry,reports:(await api('ai/reports?accountKey='+encodeURIComponent(entry.account.key))).reports};}
      catch(error){return {entry,reports:[],error};}
    }));
    if(epoch!==opening)return;
    const history=$('ai-history');history.replaceChildren();
    for(const {entry,reports,error} of results){
      if(error){note(entry,'历史读取失败：'+error.message,'failed');continue;}
      const matching=reports.filter(meta=>WorkbenchReviewText.matches({...meta,accountKey:entry.account.key,platform:entry.key},entry.selection));
      const match=matching.find(meta=>meta.id===requestedReportId) || matching[0];
      if(match)try{await readSaved(entry,match,epoch);note(entry,'已保存的历史报告 · '+when(match.createdAt)+'；重新复盘会先同步最新数据。','ready');}catch(error){note(entry,'报告读取失败：'+error.message,'failed');}
      const group=element('details');group.append(element('summary',entry.name+' · '+reports.length+' 份报告'));
      if(!reports.length)group.append(element('p','还没有报告。'));
      for(const meta of reports){const button=element('button',when(meta.createdAt)+' · '+rangeText(meta)+' · '+meta.workCount+' 条作品');button.type='button';button.className='ai-history-entry';
        button.onclick=()=>{if(busy)return;requestedReportId=meta.id;selected[entry.key]=entry.account.key;$('export-from').value=meta.from || '';$('export-to').value=meta.to || '';$('review-search').value=meta.search || '';lastScope='';showView('review');};group.append(button);
      }history.append(group);
    }
  }
  const wait=()=>new Promise(resolve=>setTimeout(resolve,1500));
  async function waitJob(id,entry){
    for(;;){
      let job;
      // A temporary connection failure must not resubmit a paid generation.
      for(let attempt=0;attempt<3;attempt++){
        try{job=await api('ai/job?id='+encodeURIComponent(id));break;}
        catch(error){if(attempt===2)throw Error('任务状态暂时无法确认，请刷新查看历史。不会自动重复发送。');await wait();}
      }
      if(job.state==='running'){if(entry)note(entry,'正在分析，请稍候…','running');await wait();continue;}
      if(job.state==='failed')throw Error(job.error);
      if(entry && job.accountKey===entry.account.key)await readSaved(entry,{id:job.reportId});
      return job;
    }
  }
  async function resumeActive(id){
    setBusy(true);$('review-task').hidden=false;$('review-task').textContent='正在读取上次尚未结束的生成任务；不会重复发送。';
    try{const job=await api('ai/job?id='+encodeURIComponent(id));
      const entry=sections.find(entry=>entry.account && WorkbenchReviewText.matches(job.selection,entry.selection));
      await waitJob(id,entry);$('review-task').textContent='上次报告已保存。其他平台如需生成，请预览后统一发送。';
    }catch(error){$('review-task').textContent=error.message;}
    finally{setBusy(false);}
  }
  function reviewScope(){return JSON.stringify([publicationRange(),$('review-search').value.trim(),Object.entries(data.platforms).map(([key])=>[key,selected[key] || data.accounts.find(a=>a.platform===key)?.key || '',data.accounts.filter(a=>a.platform===key).map(a=>a.lastSync)])]);}
  function updateCharts(entry){
    if(!entry.account)return;
    const packet=WorkbenchReviewText.snapshot(entry.account,data.platforms[entry.key],entry.selection);entry.count=packet.payload.works.length;
    if(!entry.chart){entry.chart=element('details');entry.chart.className='batch-charts';entry.root.insertBefore(entry.chart,entry.report);}
    entry.chart.replaceChildren(element('summary','本期 '+entry.count+' 条作品 · 查看指标和图表'),visualReport({packet,accountKey:entry.account.key,platform:entry.key}));
  }
  async function synchronizeForReview(){
    $('review-task').hidden=false;
    const progress=text=>{$('review-task').textContent=text;status(text);};
    progress('① 正在唤起 Edge，等待连接器同步最新数据…');
    for(const entry of sections){entry.report.hidden=true;note(entry,'正在同步，完成后检查本期作品是否更新。','syncing');}
    const response=await api('sync',{method:'POST'}),revision=response.sync?.requestedAt;
    if(!revision)throw Error('未取得同步任务编号，请重试。');
    const deadline=Date.now()+240000;
    for(;;){
      const latest=await api('dashboard'),job=latest.sync;
      if(job?.requestedAt!==revision)throw Error('同步任务已改变，请重新同步并预览。');
      data=latest;
      if(typeof renderSync==='function')renderSync();
      if(job.error)throw Error('同步失败：'+job.error);
      if(job.launchError && !job.receivedAt)throw Error(job.launchError);
      progress(job.receivedAt?'① 正在采集最新数据，已收到 '+Object.keys(job.reports || {}).length+' / '+sections.length+' 个平台结果…':'① 等待连接器，请保持电脑运行；需要登录或验证时请在 Edge 完成。');
      if(job.completedAt){lastScope=reviewScope();return {job,revision};}
      if(Date.now()>=deadline)throw Error('等待同步超时，未调用 AI。请检查 Edge 连接器及各平台登录状态后重试。');
      await wait();
    }
  }
  async function openReview(){
    const range=publicationRange(),scope=reviewScope();
    if(scope===lastScope || busy)return;lastScope=scope;const epoch=++opening;resetPreview();
    $('review-live').hidden=true;$('ai-report').hidden=true;$('review-empty').hidden=true;
    const host=$('review-platforms');host.replaceChildren();sections=[];
    if(range.invalid){status('开始日期不能晚于结束日期。');$('ai-preview').disabled=true;return;}
    $('ai-preview').disabled=false;
    $('ai-scope').textContent=rangeText(range)+' · 四个平台分别分析，报告集中展示';
    for(const [key,definition] of Object.entries(data.platforms)){
      const accounts=data.accounts.filter(a=>a.platform===key),owner=accounts.find(a=>a.key===selected[key]) || accounts[0];
      const root=element('section');root.className='batch-platform';root.id='review-'+key;
      const heading=element('div');heading.className='batch-heading';const title=element('div');title.append(element('h3',definition.name));
      const badge=element('span');badge.className='batch-badge';heading.append(title,badge);root.append(heading);
      if(owner){const picker=element('select');picker.className='batch-account';picker.setAttribute('aria-label',definition.name+'复盘账号');
        picker.append(...accounts.map(a=>new Option(accountName(a),a.key)));picker.value=owner.key;picker.hidden=accounts.length===1;
        if(accounts.length===1)title.append(element('small',accountName(owner)));else title.append(picker);
        picker.onchange=()=>{selected[key]=picker.value;lastScope='';showView('review');};
      }
      const message=element('p');message.className='batch-message';message.setAttribute('role','status');root.append(message);
      const report=element('article');report.className='batch-report';report.hidden=true;
      const selection={platform:key,accountKey:owner?.key || '',from:range.from || '',to:range.to || '',search:$('review-search').value.trim()};
      const entry={key,name:definition.name,account:owner,selection,root,message,badge,report};sections.push(entry);
      if(owner){const packet=WorkbenchReviewText.snapshot(owner,definition,selection);entry.count=packet.payload.works.length;
        const chart=element('details');entry.chart=chart;chart.className='batch-charts';chart.append(element('summary','本期 '+entry.count+' 条作品 · 查看指标和图表'),visualReport({packet,accountKey:owner.key,platform:key}));root.append(chart);
        note(entry,entry.count?'点击上方「同步最新数据并预览」，再统一生成报告。':'本地暂未找到本期作品，开始复盘时会先同步再检查。',entry.count?'idle':'skipped');
      }else note(entry,'尚未接入账号，请先到「数据接入」连接。','skipped');
      root.append(report);host.append(root);
    }
    try{await loadConfig();if(epoch!==opening)return;await loadHistory(epoch);if(epoch!==opening)return;
      status('选日期 → 同步最新数据并预览 → 确认生成。四个平台报告在同一页展示。');
      if(config.activeJobId)resumeActive(config.activeJobId);
    }catch(error){status('读取失败：'+error.message);}
  }
  let handledReportLink='';
  async function followReportLink(){
    const id=/^#review=([\da-f-]{36})$/i.exec(location.hash)?.[1];if(!id || id===handledReportLink || !data.accounts.length)return;handledReportLink=id;
    for(const owner of data.accounts){const history=await api('ai/reports?accountKey='+encodeURIComponent(owner.key));const report=history.reports.find(r=>r.id===id);if(!report)continue;
      requestedReportId=id;selected[owner.platform]=owner.key;$('export-from').value=report.from || '';$('export-to').value=report.to || '';$('review-search').value=report.search || '';lastScope='';showView('review');return;
    }
  }
  window.WorkbenchReviewPage={open:()=>openReview().catch(error=>status(error.message)),followLink:()=>followReportLink().catch(error=>status(error.message))};
  window.addEventListener('hashchange',()=>window.WorkbenchReviewPage.followLink());
  $('ai-open').onclick=()=>{$('review-search').value=$('search').value;lastScope='';showView('review');};
  $('ai-close').onclick=()=>showView('content');
  $('review-search').onchange=()=>showView('review');
  $('ai-config-form').onsubmit=async event=>{
    event.preventDefault();if(busy)return;$('ai-config-save').disabled=true;
    try{await post('config',{name:$('ai-service').value,endpoint:$('ai-endpoint').value,model:$('ai-model').value,apiKey:$('ai-key').value});await loadConfig();resetPreview();$('ai-config-result').textContent='已保存，请重新预览数据。';}
    catch(error){$('ai-config-result').textContent=error.message;}finally{$('ai-config-save').disabled=busy;}
  };
  $('ai-preview').onclick=async()=>{
    if(busy)return;resetPreview();setBusy(true);const epoch=opening,requestId=previewRequest,prepared=[];
    try{
      $('ai-preview-facts').replaceChildren();const warnings=[];
      const {job,revision}=await synchronizeForReview();
      status('② 同步已结束，正在逐项检查所选作品的指标时间并准备预览…');
      for(const entry of sections){
        entry.account=data.accounts.find(a=>a.key===entry.selection.accountKey) || (!entry.selection.accountKey?data.accounts.find(a=>a.platform===entry.key):null);
        if(entry.account)entry.selection.accountKey=entry.account.key;
        updateCharts(entry);
        const result=job.reports?.[entry.key];
        try{
          if(!entry.account){note(entry,'尚未接入账号，本轮不生成报告。','skipped');warnings.push(entry.name+'：尚未接入账号');continue;}
          if(!result?.account || result.error || !['synced','partial'].includes(result.state) || result.dataKind==='metadata-only')throw Error(result?.error || ({login:'请先登录平台',verification:'请先完成平台验证',waiting:'尚未采到账号和指标'})[result?.state] || '本轮未成功采集指标');
          if(!entry.account || Date.parse(entry.account.lastSync)<revision || !Number.isFinite(Date.parse(entry.account.lastSync)))throw Error('本轮未更新当前选择的账号，请检查 Edge 登录的是不是这个账号');
          if(!entry.count){const message='同步后，所选日期没有作品，不调用模型。';note(entry,message,'skipped');warnings.push(entry.name+'：'+message);continue;}
          const packet=await post('preview',{...entry.selection,...Object.fromEntries(contextFields.map(key=>[key,$('ai-'+key).value]))});
          const freshness=WorkbenchReviewText.freshness(packet,revision);
          if(!freshness.ok)throw Error('本期 '+freshness.totalWorks+' 条作品中，'+freshness.staleWorks+' 条的指标未全部更新到本轮；本平台暂停复盘，避免使用旧数据。可到后台打开对应作品列表后再试');
          prepared.push({entry,packet,archive:JSON.stringify(entry.account.items)});const block=element('details');block.append(element('summary',entry.name+' · 本期 '+packet.payload.works.length+' 条 · 指标已更新 · 历史参照 '+(packet.payload.historicalContext?.sampled || 0)+' 条'),factsTable(packet));$('ai-preview-facts').append(block);
          warnings.push(...packet.warnings.map(w=>entry.name+'：'+w));note(entry,'本期指标已更新 · '+when(new Date(job.completedAt).toISOString())+' · 等待确认生成新报告。');
        }catch(error){note(entry,'预览失败：'+error.message,'failed');warnings.push(entry.name+'：'+error.message);}
      }
      if(epoch!==opening || requestId!==previewRequest)return;
      preview=prepared;freshPreviewAt=Date.now();await loadConfig();$('ai-preview-panel').hidden=false;
      $('ai-destination').textContent=config.configured?'发送到：'+config.name+' · '+config.endpoint+' · '+config.model:'请先配置模型，再重新预览。';
      $('ai-preview-summary').textContent='本轮同步完成于 '+when(new Date(job.completedAt).toISOString())+'。将用本轮确认更新的指标生成 '+prepared.length+' 份新报告，共 '+prepared.reduce((n,p)=>n+p.packet.payload.works.length,0)+' 条本期作品。旧报告不会代替新报告。每个平台单独使用模型额度。发送账号名称、标题、日期、已获取指标、同账号历史参照和补充背景；不发送 Cookie、登录凭证、作品链接或封面。历史参照不计入本期统计，并保留其原采集时间。';
      listText($('ai-preview-warnings'),warnings);$('ai-payload').textContent=JSON.stringify(prepared.map(p=>p.packet.payload),null,2);
      $('review-task').textContent=prepared.length?'② 最新指标已核对，等待确认后生成报告。':'同步已结束，但没有可用最新指标生成的报告，请查看各平台原因。';
      status(prepared.length?'请在 5 分钟内确认发送；超时或作品库再次变化时，需要重新同步并预览。':'没有调用 AI，请查看各平台同步和指标更新时间的说明。');
    }catch(error){resetPreview();$('review-task').textContent='复盘已暂停：'+error.message+' 未调用 AI。';status($('review-task').textContent);for(const entry of sections)if(entry.root.dataset.state==='syncing')note(entry,'同步未完成，未使用旧数据生成报告。','failed');}
    finally{setBusy(false);}
  };
  $('ai-consent').onchange=updateGenerate;
  $('ai-generate').onclick=async()=>{
    if(busy || !preview?.length || !$('ai-consent').checked || !config?.configured)return;
    const approved=preview;setBusy(true);$('review-task').hidden=false;
    try{
      const latest=await api('dashboard');
      if(Date.now()-freshPreviewAt>300000 || approved.some(({entry,archive})=>JSON.stringify(latest.accounts.find(a=>a.key===entry.selection.accountKey)?.items)!==archive)){
        resetPreview();status('预览后数据已变化或已超过 5 分钟，请重新同步并预览，确保分析更新后的数据。');$('review-task').textContent=$('ai-status').textContent;setBusy(false);return;
      }
    }catch(error){status('无法核对最新数据，尚未调用 AI：'+error.message);setBusy(false);return;}
    preview=null;
    let completed=0,failed=0,uncertain=false;
    for(const [index,{entry,packet}] of approved.entries()){
      $('review-task').textContent='正在生成 '+(index+1)+' / '+approved.length+' · '+entry.name+' · 已完成 '+completed+' 份';note(entry,'正在发送并分析…','running');
      let submitted=false;
      try{const job=await post('generate',{previewId:packet.id,consent:true});submitted=true;await waitJob(job.id,entry);completed++;}
      catch(error){failed++;note(entry,'本次未完成：'+error.message+(entry.saved?'；旧报告仍保存在历史中。':''),'failed');
        // Unknown transport state can mean the server accepted the paid call. Stop
        // the queue rather than risk submitting another job while it is active.
        if(/任务状态暂时无法确认/.test(error.message) || (!submitted && /fetch|network|连接|Failed to fetch/i.test(error.message))){uncertain=true;break;}
      }
    }
    $('review-task').textContent='本轮完成：成功 '+completed+' 份，未完成 '+failed+' 份。'+(uncertain?'连接中断，后续平台尚未发送；请刷新查看任务和历史。':'各平台结果已显示在下方。');
    $('ai-preview-panel').hidden=true;$('ai-consent').checked=false;setBusy(false);status('报告已分别保存。需要重试或更新时，请重新预览后确认发送。');
    // Refresh only history, without replacing this round’s per-platform failures.
  };
  $('ai-history-refresh').onclick=()=>{if(!busy)loadHistory().catch(error=>status(error.message));};
})();
