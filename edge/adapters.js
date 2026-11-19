(function () {
  const adapters = {
    douyin: {
      identity: /^\/aweme\/v1\/creator\/user\/info\/?$/i,
      works: /\/janus\/douyin\/creator\/(?:pc\/work_list|data\/item)|\/web\/api\/creator\/item\/|\/aweme\/v1\/creator\/(?:data|stat|analysis)\//i,
      account: ['sec_uid', 'secUid', 'secret_id', 'creator_id', 'creatorId', 'account_id', 'accountId', 'uid', 'user_id', 'userId'],
      work: ['aweme_id', 'awemeId', 'item_id', 'itemId'],
      fields: { plays: ['play_count', 'playCount', 'play_cnt'], likes: ['digg_count', 'diggCount', 'like_count'],
        comments: ['comment_count', 'commentCount'], shares: ['share_count', 'shareCount'],
        favorites: ['collect_count', 'collectCount', 'favorite_count'] }
    },
    xiaohongshu: {
      identity: /^\/(?:api\/galaxy\/user\/info|creator\/home\/personal_info)\/?$/i,
      works: /\/creator\/(?:note\/user\/posted|datacenter\/(?:note|content)|data\/note)/i,
      account: ['user_id', 'userId', 'account_id', 'accountId', 'id'],
      work: ['note_id', 'noteId', 'content_id', 'contentId'],
      fields: { impressions: ['impression_count', 'impressionCount', 'exposure_count', 'exposureCount'],
        reads: ['read_count', 'readCount', 'read_num'], plays: ['play_count', 'playCount'],
        likes: ['like_count', 'likeCount', 'liked_count', 'likedCount', 'likes'],
        comments: ['comment_count', 'commentCount', 'comments_count'],
        shares: ['share_count', 'shareCount', 'shared_count'],
        favorites: ['collect_count', 'collectCount', 'collected_count', 'collectedCount'] }
    },
    channels: {
      identity: /\/mmfinderassistant-bin\/(?:auth|account|user|profile)\/(?!.*(?:search|recommend|rank|list|detail))/i,
      works: /\/mmfinderassistant-bin\/(?:post\/post_list|statistic\/)/i,
      account: ['finderUserName', 'finderUsername', 'finder_username', 'finderUserId', 'finder_user_id', 'finderId', 'finder_id'],
      work: ['objectId', 'object_id', 'contentId', 'content_id'],
      fields: { plays: ['playCount', 'play_count', 'play_cnt', 'viewCount', 'view_count', 'view_num',
        'watchCount', 'watch_count', 'browseCount', 'browse_count'], likes: ['likeCount', 'like_count'],
        comments: ['commentCount', 'comment_count'],
        shares: ['shareCount', 'share_count', 'shareNum', 'share_num', 'forwardAggregationCount', 'forward_aggregation_count'],
        favorites: ['favCount', 'favoriteCount', 'collectCount'], recommendations: ['recommendCount', 'recommend_count'],
        forwards: ['forwardCount', 'forward_count'] }
    },
    wechat: {
      identity: /^\/(?:cgi-bin\/(?:home|settingpage|accountinfo)|acct\/)/i,
      works: /^\/(?:cgi-bin\/(?:appmsg|appmsgpublish|publish)|misc\/(?:appmsganalysis|appmsgstat|appmsgstat_batch)|datacube)(?:\/|$)/i,
      account: ['fakeid', 'fake_id', 'original_username', 'original_id', 'bizuin', 'uin', 'user_name'],
      work: ['appmsgid', 'appmsg_id', 'appMsgId', 'mid', 'msgid', 'appmsgId'],
      fields: { readCount: ['int_page_read_count', 'intPageReadCount', 'read_count', 'readCount'],
        readUsers: ['int_page_read_user', 'intPageReadUser', 'read_user', 'readUserCount'],
        shares: ['share_count', 'shareCount'], shareUsers: ['share_user', 'shareUserCount'],
        likes: ['like_count', 'likeCount'], wow: ['wow_count', 'wowCount', 'looking_count', 'haokan_count'],
        messages: ['comment_count', 'commentCount', 'comment_num', 'messageCount'], underlines: ['underline_count'] }
    }
  };
  const names = ['nickname', 'nick_name', 'nickName', 'account_name', 'accountName', 'user_name', 'userName',
    'finderNickname', 'finderUserName', 'finder_username'];
  const videoNames = ['nickname', 'nick_name', 'nickName', 'finderNickname', 'finderNickName',
    'finder_nickname', 'finder_nick_name', 'account_name', 'accountName', 'user_name', 'userName'];
  const titleKeys = ['title', 'desc', 'description', 'display_title', 'displayTitle', 'noteTitle', 'note_title', 'caption'];
  function value(record, keys) {
    return keys.map(key => record[key]).find(value => value !== undefined && value !== null && value !== '');
  }
  function id(candidate) {
    return typeof candidate === 'string' && /^[\w:/.-]{1,160}$/.test(candidate) ? candidate
      : Number.isSafeInteger(candidate) && candidate > 0 ? String(candidate) : '';
  }
  function accountId(platform, record, keys) {
    if (platform === 'channels') {
      const finder = [...keys, 'username', 'userName', 'user_name']
        .map(key => record[key])
        .find(candidate => typeof candidate === 'string' && /^[\w.-]{1,152}@finder$/.test(candidate));
      if (finder) return finder;
    }
    return keys.map(key => id(record[key])).find(Boolean) || '';
  }
  function count(candidate) {
    if (typeof candidate === 'string' && /^\d+$/.test(candidate)) candidate = Number(candidate);
    return Number.isSafeInteger(candidate) && candidate >= 0 ? candidate : null;
  }
  function date(candidate) {
    if (typeof candidate === 'string' && /^\d{8}$/.test(candidate)) return candidate.replace(/^(....)(..)(..)$/, '$1-$2-$3');
    return typeof candidate === 'string' && /^\d{4}-\d\d-\d\d$/.test(candidate) ? candidate : '';
  }
  function published(candidate) {
    if (typeof candidate === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d(?::\d\d)?$/.test(candidate)) {
      candidate = candidate.replace(' ', 'T') + '+08:00';
    }
    if (typeof candidate === 'string' && /^\d{10,13}$/.test(candidate)) candidate = Number(candidate);
    if (typeof candidate === 'number') candidate *= candidate < 1e12 ? 1000 : 1;
    const time = new Date(candidate);
    return candidate && Number.isFinite(+time) ? time.toISOString() : '';
  }
  function publicLink(platform, row, workId) {
    if (platform === 'douyin' && /^\d{15,24}$/.test(workId)) return 'https://www.douyin.com/video/' + workId;
    if (platform === 'xiaohongshu' && /^[a-f0-9]{24}$/i.test(workId)) return 'https://www.xiaohongshu.com/explore/' + workId;
    if (platform === 'wechat') {
      try {
        const url = new URL(value(row, ['content_url', 'contentUrl', 'link', 'url']));
        if (url.origin === 'https://mp.weixin.qq.com' && /^\/s(?:\/[-\w]+)?$/.test(url.pathname)) {
          for (const key of [...url.searchParams.keys()]) if (!['__biz', 'mid', 'idx', 'sn'].includes(key)) url.searchParams.delete(key);
          url.hash = '';
          return url.href;
        }
      } catch {}
    }
    return '';
  }
  const coverKeys = ['cover_url', 'coverUrl', 'cover_uri', 'coverUri', 'cover_image', 'coverImage',
    'cover_info', 'coverInfo', 'display_image', 'displayImage', 'display_img', 'cover_image_url',
    'image_list', 'imageList', 'images', 'thumb_url',
    'thumbnail', 'thumb', 'poster', 'cover', 'cdn_url'];
  function imageUrl(candidate, depth = 0) {
    if (!candidate || depth > 5) return '';
    if (typeof candidate === 'string') {
      try {
        const url = new URL(candidate.startsWith('//') ? 'https:' + candidate : candidate);
        return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
      } catch { return ''; }
    }
    if (typeof candidate !== 'object') return '';
    const children = Array.isArray(candidate) ? candidate.slice(0, 8)
      : [...coverKeys, 'url_list', 'urlList', 'url_default', 'url', 'src', 'thumbUrl'].map(key => candidate[key]);
    for (const child of children) {
      const url = imageUrl(child, depth + 1);
      if (url) return url;
    }
    return '';
  }
  function workCover(row) {
    for (const source of [row, row.video, row.desc, row.note, row.item, row.content]) {
      if (!source || typeof source !== 'object') continue;
      for (const key of coverKeys) {
        const url = imageUrl(source[key]);
        if (url) return url;
      }
    }
    return '';
  }
  function visibleCovers(platform, document, works) {
    const titles = new Map();
    const normalize = text => String(text || '').replace(/\s+/g, ' ').trim();
    for (const item of works) {
      const title = normalize(item.title);
      if (title) titles.set(title, titles.has(title) ? null : item);
    }
    const documents = [document];
    for (const frame of document.querySelectorAll('iframe')) {
      try { if (frame.contentDocument) documents.push(frame.contentDocument); } catch {}
    }
    const matches = new Map();
    function record(item, container) {
      if (!item || item.coverUrl || !container) return;
      const urls = new Set();
      for (const node of container.querySelectorAll('img, [style*="background"]')) {
        const box = node.getBoundingClientRect();
        if (box.width < 36 || box.height < 36) continue;
        const styleUrl = node.style.backgroundImage?.match(/^url\(["']?(.*?)["']?\)$/)?.[1];
        const url = imageUrl(node.currentSrc || node.src || styleUrl);
        if (!url) continue;
        const host = new URL(url).hostname;
        const imageHost = platform === 'xiaohongshu' ? /(^|\.)xhscdn\.com$/ : /(^|\.)(qpic\.cn|qq\.com|qlogo\.cn)$/;
        if (imageHost.test(host) && !/(avatar|headimg|head_image)/i.test(url)) urls.add(url);
      }
      if (urls.size !== 1) return;
      const [url] = urls;
      matches.set(item.id, matches.has(item.id) && matches.get(item.id) !== url ? '' : url);
    }
    for (const doc of documents) {
      if (platform === 'channels') {
        for (const card of doc.querySelectorAll('.post-feed-item')) {
          record(titles.get(normalize(card.querySelector('.post-title')?.textContent)), card);
        }
      } else if (doc.body) {
        const walker = doc.createTreeWalker(doc.body, 4);
        for (let text = walker.nextNode(); text; text = walker.nextNode()) {
          const title = normalize(text.nodeValue);
          const item = titles.get(title);
          if (!item) continue;
          let card = text.parentElement;
          for (let depth = 0; card && depth < 5; depth++, card = card.parentElement) {
            const visibleWords = normalize(card.innerText);
            if ([...titles.keys()].some(other => other !== title && visibleWords.includes(other))) break;
            record(item, card);
            if (matches.has(item.id)) break;
          }
        }
      }
    }
    return [...matches].flatMap(([id, coverUrl]) => coverUrl ? [{ id, coverUrl }] : []);
  }
  function wechatPublished(document) {
    const selectors = {
      publishedViews: 'view', likes: 'like', publishedShares: 'share',
      wow: 'haokan', messages: 'comment', underlines: 'underline'
    };
    const items = [];
    for (const row of document.querySelectorAll('.weui-desktop-mass-appmsg__bd_container')) {
      const title = row.querySelector('a.weui-desktop-mass-appmsg__title');
      const underline = row.querySelector('a.appmsg-underline[href]');
      if (!title || !underline) continue;
      const url = publicLink('wechat', { url: title.href });
      if (!url) continue;
      const params = new URL(underline.href).searchParams;
      const article = id(params.get('appmsg_id'));
      const index = id(params.get('item_idx'));
      if (!article || !index) continue;
      const metrics = {};
      for (const [field, marker] of Object.entries(selectors)) {
        const shown = row.querySelector('.appmsg-' + marker + ' .weui-desktop-mass-media__data__inner')?.textContent.trim();
        const normalized = shown && /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(shown) ? shown.replaceAll(',', '') : null;
        const metric = count(normalized);
        if (metric !== null) metrics[field] = { value: metric, sourceField: 'appmsg-' + marker, scope: 'cumulative' };
      }
      const cover = row.closest?.('.weui-desktop-mass-appmsg')?.querySelector('.appmsg-cover');
      const coverImage = cover?.matches('img') ? cover : cover?.querySelector('img');
      const background = [cover, cover?.querySelector('[style*="background"]')].find(node => node?.style?.backgroundImage);
      const backgroundUrl = background?.style.backgroundImage.match(/^url\(["']?(.*?)["']?\)$/)?.[1];
      const coverUrl = imageUrl(coverImage?.currentSrc || coverImage?.src) || imageUrl(backgroundUrl);
      items.push({ id: article + ':' + index, title: title.textContent.trim().slice(0, 600),
        url, coverUrl, publishedAt: published(params.get('send_time')), metrics });
    }
    return items;
  }
  function records(payload, depth = 0, output = []) {
    if (!payload || typeof payload !== 'object' || depth > 11 || output.length >= 15000) return output;
    if (!Array.isArray(payload)) output.push(payload);
    for (const child of Object.values(payload)) records(child, depth + 1, output);
    return output;
  }
  function extract(platform, pathname, payload) {
    const adapter = adapters[platform];
    const isIdentity = adapter.identity.test(pathname);
    const isWorks = adapter.works.test(pathname);
    if (!isIdentity && !isWorks) return null;
    const list = records(payload);
    if (isIdentity) {
      const candidates = list.map(row => {
        const key = accountId(platform, row, adapter.account);
        if (platform !== 'channels') return { key, name: value(row, names) };
        const name = videoNames.map(field => typeof row[field] === 'string' ? row[field].trim() : '')
          .find(label => label && label !== key && !/@finder$/i.test(label));
        return { key, name };
      }).filter(candidate => candidate.key);
      const record = candidates.find(candidate => candidate.key.endsWith('@finder') && typeof candidate.name === 'string')
        || candidates.find(candidate => candidate.key.endsWith('@finder'))
        || candidates.find(candidate => typeof candidate.name === 'string')
        || (['douyin', 'channels'].includes(platform) && candidates[0]);
      if (record) {
        const { key, name } = record;
        return { account: { id: key, name: typeof name === 'string' ? name.slice(0, 200) : key } };
      }
    }
    if (!isWorks) return null;
    if (platform === 'wechat') {
      // The publisher list can package article records as JSON-encoded fields.
      let decodedBytes = 0;
      for (let index = 0; index < list.length && decodedBytes < 8000000; index++) {
        const row = list[index];
        for (const field of ['publish_page', 'publish_info', 'appmsg_info']) {
          if (typeof row[field] !== 'string' || row[field].length > 2000000) continue;
          decodedBytes += row[field].length;
          try { records(JSON.parse(row[field]), 0, list); } catch {}
        }
      }
      const batches = [];
      for (const row of list) {
        const batchId = id(value(row, adapter.work));
        if (!batchId || !Array.isArray(row.appmsg_info)) continue;
        for (const article of row.appmsg_info) {
          if (!article || typeof article !== 'object') continue;
          const index = value(article, ['idx', 'itemidx', 'item_index', 'itemIndex']);
          if (id(index)) batches.push({ appmsgid: batchId, ...article, idx: index });
        }
      }
      list.push(...batches);
    }
    const items = [];
    const postedNote = platform === 'xiaohongshu' && /\/creator\/note\/user\/posted\/?$/i.test(pathname);
    for (const row of list) {
      const exportId = platform === 'channels' && /^export\/[\w-]{20,120}$/.test(row.id) ? row.id : '';
      const postedNoteId = postedNote && /^[a-f0-9]{24}$/i.test(row.id) ? row.id : '';
      let workId = id(value(row, adapter.work)) || exportId || postedNoteId;
      let articleIndex = platform === 'wechat' ? id(value(row, ['idx', 'itemidx', 'item_index', 'itemIndex'])) : '';
      if (platform === 'wechat') {
        const link = publicLink(platform, row, workId);
        if (link) {
          const params = new URL(link).searchParams;
          workId ||= id(params.get('mid'));
          articleIndex ||= id(params.get('idx'));
        }
      }
      if (!workId) continue;
      if (platform === 'wechat' && !articleIndex) continue;
      const itemDate = date(value(row, ['ref_date', 'stat_date', 'statDate']));
      if (!itemDate && value(row, ['begin_date', 'end_date', 'startDate', 'endDate'])) continue;
      const nested = [row, row.statistics, row.stats, row.metrics, row.interactInfo, row.data];
      if (platform === 'channels') nested.push(row.stat, row.interaction, row.data_info, row.core_data);
      const metrics = {};
      let fields = postedNote ? { ...adapter.fields, noteViews: ['view_count'] } : adapter.fields;
      if (platform === 'wechat' && /^\/cgi-bin\/appmsgpublish\/?$/.test(pathname)) {
        fields = { ...fields, readCount: ['int_page_read_count', 'intPageReadCount'], shares: [],
          publishedViews: ['read_count', 'readCount', 'read_num'], publishedShares: ['share_count', 'shareCount'] };
      }
      if (platform === 'channels' && /\/post\/post_list\/?$/i.test(pathname)) {
        // Older video-list responses expose the same count under read/watch aliases.
        fields = { ...fields, plays: [...fields.plays, 'readCount', 'read_count', 'read_num', 'vv'] };
        for (const carrier of nested.slice(1)) {
          if (carrier && typeof carrier === 'object') {
            nested.push(carrier.stats, carrier.stat, carrier.statistics, carrier.metrics);
          }
        }
      }
      for (const [name, aliases] of Object.entries(fields)) {
        for (const carrier of nested) {
          if (!carrier || typeof carrier !== 'object') continue;
          const field = aliases.find(alias => count(carrier[alias]) !== null);
          if (!field) continue;
          metrics[name] = { value: count(carrier[field]), sourceField: field, scope: itemDate ? 'daily' : 'cumulative', date: itemDate };
          break;
        }
      }
      const title = platform === 'channels' && typeof row.desc?.description === 'string'
        ? row.desc.description : value(row, titleKeys);
      if (typeof title !== 'string' && !Object.keys(metrics).length) continue;
      items.push({
        id: articleIndex ? workId + ':' + articleIndex : workId,
        title: typeof title === 'string' ? title.slice(0, 600) : '',
        url: publicLink(platform, row, workId),
        coverUrl: workCover(row),
        publishedAt: published(value(row, ['create_time', 'createTime', 'publish_time', 'publishTime', 'publish_timestamp',
          'publishedAt', 'postTime', ...(postedNote ? ['time'] : [])])),
        metrics
      });
    }
    const primary = /(?:pc\/work_list|post\/post_list|note\/user\/posted)$/i.test(pathname.replace(/\/$/, ''));
    const page = primary && list.find(row => value(row, ['has_more', 'hasMore', 'total', 'totalCount', 'total_count']) !== undefined);
    const total = page ? count(value(page, ['total', 'totalCount', 'total_count'])) : null;
    const more = page && value(page, ['has_more', 'hasMore']);
    const hasMore = page && [true, false, 0, 1].includes(more) ? Boolean(more) : null;
    const complete = hasMore === false && total !== null && total === new Set(items.map(row => row.id)).size;
    return items.length || complete ? { items, complete, pagination: page ? { total, hasMore } : null } : null;
  }
  const api = { adapters, extract, wechatPublished, visibleCovers };
  if (typeof location !== 'undefined') globalThis.WorkbenchAdapters = api;
  else if (typeof module === 'object' && module.exports) module.exports = api;
})();
