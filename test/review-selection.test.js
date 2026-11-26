const test=require('node:test');
const assert=require('node:assert/strict');
const {snapshot,matches}=require('../ui/ai-report-text');
test('review charts follow Beijing publication dates and preserve zero and missing metrics',()=>{
  const account={items:{a:{id:'a',title:'教程 A',publishedAt:'2026-10-31T16:00:00Z',metrics:{plays:{value:0},likes:{value:2}}},
    b:{id:'b',title:'教程 B',publishedAt:'2026-11-01T15:59:59Z',metrics:{likes:{value:0}}},
    c:{id:'c',title:'教程 C',publishedAt:'2026-11-01T16:00:00Z',metrics:{plays:{value:900}}},
    d:{id:'d',title:'未知日期',metrics:{plays:{value:800}}}}};
  const packet=snapshot(account,{metrics:{plays:'播放量',likes:'点赞'}},{platform:'douyin',from:'2026-11-01',to:'2026-11-01',search:'教程'});
  assert.equal(packet.payload.works.length,2);
  assert.equal(packet.payload.statistics[0].total,0);
  assert.equal(packet.payload.statistics[0].covered,1);
  assert.equal(packet.payload.statistics[1].median,1);
  assert.equal(packet.payload.works[1].metrics.plays,undefined);
  assert.equal(snapshot(account,{metrics:{plays:'播放量'}},{platform:'douyin',from:'2020-01-01',to:'2020-01-02'}).payload.statistics.length,0);
});
test('AI reports only match the same platform, account, date and search scope',()=>{
  const selection={platform:'douyin',accountKey:'own',from:'2026-11-01',to:'2026-11-07',search:'教程'};
  assert(matches(selection,{...selection}));
  for(const field of Object.keys(selection))assert(!matches(selection,{...selection,[field]:''}));
  assert(matches({platform:'douyin',accountKey:'own'},{platform:'douyin',accountKey:'own',from:'',to:'',search:''}));
});
