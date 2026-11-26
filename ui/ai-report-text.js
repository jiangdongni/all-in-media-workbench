(function(){
  function readable(text,packet){
    const definitions=packet.payload.metricDefinitions || {};
    const base=definitions[packet.payload.primaryMetric] || '播放／阅读';
    const works=new Map([...packet.payload.works,...(packet.payload.historicalContext?.works || [])].map(work=>[work.ref,work]));
    const title=ref=>{const work=works.get(ref);return work ? '《'+(work.title.length>36 ? work.title.slice(0,36)+'…' : work.title)+'》' : '未识别作品';};
    return String(text || '').replace(/\b[WH]\d{3,}(?::per1000)?(?::[A-Za-z]+)?\b/g,ref=>title(ref.split(':')[0]))
      .replace(/\b(?:per1000[:.]([A-Za-z]+)|([A-Za-z]+))\b/g,(whole,ratio,field)=>{
        if(ratio && definitions[ratio])return '每千次'+base+'对应的'+definitions[ratio];
        if(field==='per1000')return '每千次'+base+'对应的单项互动';
        return definitions[field] || whole;
      });
  }
  function matches(left,right){return ['platform','accountKey','from','to','search'].every(key=>String(left[key] || '').trim()===String(right[key] || '').trim());}
  function snapshot(account,definition,selection){
    const calendar=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
    const items=Object.values(account.items).filter(item=>{
      if(!String(item.title || '').toLowerCase().includes((selection.search || '').trim().toLowerCase()))return false;
      if(!selection.from&&!selection.to)return true;
      const time=Date.parse(item.publishedAt);if(!Number.isFinite(time))return false;
      const day=calendar.format(time);return (!selection.from||day>=selection.from)&&(!selection.to||day<=selection.to);
    });
    const fields=Object.entries(definition.metrics).filter(([field])=>items.some(item=>Number.isFinite(item.metrics?.[field]?.value)));
    const evidence={};
    const works=items.map((item,index)=>{
      const ref='W'+String(index+1).padStart(3,'0'),metrics={};
      for(const [field,label] of fields)if(Number.isFinite(item.metrics?.[field]?.value)){
        metrics[field]=item.metrics[field].value;evidence[ref+':'+field]={kind:'work',workRef:ref,workId:item.id,title:item.title,metric:field,label,value:metrics[field]};
      }
      return {ref,title:item.title || '',metrics,publishedAt:item.publishedAt};
    });
    const statistics=fields.map(([field,label])=>{const values=works.flatMap(work=>Number.isFinite(work.metrics[field])?[work.metrics[field]]:[]).sort((a,b)=>a-b),mid=Math.floor(values.length/2);
      return {field,label,total:values.reduce((a,b)=>a+b,0),median:values.length%2?values[mid]:(values[mid-1]+values[mid])/2,covered:values.length,selected:works.length};});
    const primaryMetric=({douyin:['plays'],channels:['plays'],xiaohongshu:['noteViews','reads','plays'],wechat:['publishedViews','readCount']})[selection.platform]?.find(field=>fields.some(([key])=>key===field)) || fields[0]?.[0];
    return {selection,evidence,payload:{works,statistics,metricDefinitions:Object.fromEntries(fields),primaryMetric}};
  }
  function brief(text){
    const first=String(text || '').split(/[；;。\n]/).find(line=>line.trim()) || '';
    return first.replace(/标题可量化卖点提升转发收藏/g,'具体数字和产品优点可能带来更多转发和收藏').replace(/当前更值得验证'([^']+)'这一解释，因为(.+)/g,'$1。依据是：$2').replace(/当前更值得验证/g,'可能的原因是').replace(/播放偏低更可能由观察窗口短解释，而非内容本身差/g,'播放少，可能只是因为发布还没多久，不能据此说内容不好').replace(/观察窗口/g,'统计时间').replace(/累计窗口/g,'累计统计时间').replace(/量化卖点/g,'带数字的卖点').replace(/分发因素/g,'平台给到的流量').replace(/分发差异/g,'平台给到的流量不同').replace(/互动转化/g,'点赞、分享或收藏的表现')+'。';
  }
  // A fresh account heartbeat is not proof that every selected metric was read.
  // Check raw selected-work evidence only; historical context keeps its own dates.
  function freshness(packet,since){
    const start=Number(since),stale=new Set(),seen=new Set();
    if(!Number.isFinite(start)||start<=0)return {ok:false,staleWorks:0,totalWorks:packet.payload.works.length};
    for(const fact of Object.values(packet.evidence || {})){
      if(fact.kind!=='work'||fact.source==='history'||!/^W\d+$/.test(fact.workRef || '')||fact.numerator!==undefined)continue;
      seen.add(fact.workRef);
      if(!Number.isFinite(Date.parse(fact.capturedAt))||Date.parse(fact.capturedAt)<start)stale.add(fact.workRef);
    }
    for(const work of packet.payload.works)if(!seen.has(work.ref))stale.add(work.ref);
    return {ok:stale.size===0,staleWorks:stale.size,totalWorks:packet.payload.works.length};
  }
  const api={readable,matches,snapshot,brief,freshness};
  if(typeof module==='object' && module.exports)module.exports=api;
  else globalThis.WorkbenchReviewText=api;
})();
