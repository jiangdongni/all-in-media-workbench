(function () {
  const common = { likes: '点赞', comments: '评论', shares: '分享', favorites: '收藏' };
  const platforms = {
    douyin: { name: '抖音', host: 'creator.douyin.com', metrics: { plays: '播放量', ...common } },
    xiaohongshu: { name: '小红书', host: 'creator.xiaohongshu.com', metrics: {
      impressions: '曝光量', noteViews: '笔记浏览量', reads: '阅读量', plays: '播放量', ...common
    } },
    channels: { name: '视频号', host: 'channels.weixin.qq.com', metrics: {
      plays: '播放量', ...common, recommendations: '推荐次数', forwards: '转发次数'
    } },
    wechat: { name: '微信公众号', host: 'mp.weixin.qq.com', metrics: {
      readCount: '阅读次数', readUsers: '阅读人数', publishedViews: '发表记录阅读量',
      shares: '分享次数', shareUsers: '分享人数', publishedShares: '发表记录分享量',
      likes: '点赞', wow: '在看', messages: '留言', underlines: '划线'
    } }
  };
  if (typeof location !== 'undefined') globalThis.WorkbenchPlatforms = platforms;
  else if (typeof module === 'object' && module.exports) module.exports = platforms;
})();
