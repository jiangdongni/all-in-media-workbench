(function () {
  const platform = Object.keys(WorkbenchPlatforms).find(key => WorkbenchPlatforms[key].host === location.hostname);
  if (!platform) return;
  if (globalThis.workbenchContentActive) return;
  globalThis.workbenchContentActive = true;
  const taskId = new URLSearchParams(location.search).get('allin_task') || '';
  let account = null;
  let pending = [];
  let timer;
  let observed = false;
  let complete = false;
  let requested = false;
  let flushing = false;
  let rerun = false;
  let lastVisible = '';
  const savedIds = new Set();
  const metricIds = new Set();
  const publishedDates = new Map();
  const coverCandidates = new Map();
  const videoRoutes = new Set();
  let pagination = {};
  let videoNavigation;
  let historyYear = 0;
  const publicationYear = date => new Date(Date.parse(date) + 28800000).getUTCFullYear();
  function state() {
    if (/\/login(?:[/?]|$)/i.test(location.pathname)
      || (platform === 'wechat' && location.pathname === '/')) return 'login';
    const challenges = document.querySelectorAll('iframe[src*="captcha"], [id*="captcha"][role="dialog"]');
    if ([...challenges].some(node => {
      const box = node.getBoundingClientRect();
      const style = typeof getComputedStyle === 'function' ? getComputedStyle(node) : null;
      return !node.hidden && box.width > 0 && box.height > 0 && style?.display !== 'none'
        && style?.visibility !== 'hidden' && style?.opacity !== '0';
    })) return 'verification';
    return account && observed ? (complete ? 'synced' : 'partial') : 'waiting';
  }
  async function flush() {
    if (flushing) { rerun = true; return { ok: true, state: 'busy', count: 0 }; }
    flushing = true;
    let items = [];
    const capturedAccount = account;
    try {
      if (platform === 'wechat' && /^\/cgi-bin\/(?:home|appmsgpublish)\/?$/.test(location.pathname)) {
        const visible = WorkbenchAdapters.wechatPublished(document);
        const fingerprint = JSON.stringify(visible);
        if (visible.length && fingerprint !== lastVisible) {
          lastVisible = fingerprint;
          pending = [...pending, ...visible].slice(-4000);
          observed = true;
        }
      }
      if (coverCandidates.size) {
        for (const cover of WorkbenchAdapters.visibleCovers(platform, document, coverCandidates.values())) {
          pending.push(cover);
          coverCandidates.delete(cover.id);
        }
      }
      const current = state();
      const available = pending.length;
      const blocked = current === 'login' || current === 'verification';
      items = account && !blocked ? pending.splice(0, 400) : [];
      const captured = historyYear ? items.filter(item =>
        publicationYear(item.publishedAt || publishedDates.get(item.id)) === historyYear) : items;
      const result = await chrome.runtime.sendMessage({
        type: 'capture', taskId, platform, account: blocked ? null : capturedAccount, items: captured, state: current,
        dataKind: captured.length && !metricIds.size && !captured.some(item => Object.values(item.metrics || {}).some(metric => Number.isFinite(metric?.value)))
          ? 'metadata-only' : 'metrics'
      });
      if (!result?.ok) throw new Error(result?.error || '采集未保存');
      if (account?.id === capturedAccount?.id) {
        for (const item of items) {
          savedIds.add(item.id);
          if (Object.values(item.metrics || {}).some(metric => Number.isFinite(metric?.value))) metricIds.add(item.id);
          if (item.publishedAt) publishedDates.set(item.id, item.publishedAt);
        }
      }
      if (items.length && pending.length) rerun = true;
      return { ok: true, state: current, count: savedIds.size, saved: !blocked && (savedIds.size > 0 || current === 'synced'),
        drained: pending.length === 0, coverPending: coverCandidates.size,
        account: !blocked && Boolean(capturedAccount), metricWorks: metricIds.size, available, videoRoutes: [...videoRoutes] };
    } catch (error) {
      if (account?.id === capturedAccount?.id) pending = [...items, ...pending].slice(0, 4000);
      return { ok: false, error: error.message };
    } finally {
      flushing = false;
      if (rerun) { rerun = false; timer = setTimeout(flush, 250); }
    }
  }
  window.addEventListener('message', event => {
    if (event.origin !== location.origin || event.data?.source !== 'creator-workbench') return;
    if (event.source !== window && (platform !== 'channels' || !event.source || event.source.top !== window)) return;
    const result = event.data.result;
    if (!result || typeof result !== 'object') return;
    if (platform === 'channels' && videoNavigation && videoNavigation.id === result.videoNext) {
      videoNavigation.reply(true);
      return;
    }
    if (platform === 'channels' && Array.isArray(result.videoRoutes)) {
      for (const route of result.videoRoutes.slice(0, 8)) {
        if (/^\w{1,36}\/\w{1,48}$/.test(route) && videoRoutes.size < 8) videoRoutes.add(route);
      }
      return;
    }
    if (result.account) {
      if (account && account.id !== result.account.id) {
        pending = []; observed = false; complete = false; lastVisible = ''; pagination = {};
        savedIds.clear(); metricIds.clear(); publishedDates.clear(); coverCandidates.clear();
      }
      account = result.account;
    }
    if (Array.isArray(result.items)) {
      if (result.pagination) pagination = result.pagination;
      if (platform === 'channels' || platform === 'xiaohongshu') {
        for (const item of result.items) {
          if (item.coverUrl) coverCandidates.delete(item.id);
          else if (item.title && coverCandidates.size < 400) coverCandidates.set(item.id, item);
        }
      }
      pending = [...pending, ...result.items].slice(-4000);
      observed = true;
      complete ||= result.complete === true;
      if (!account && !requested) {
        requested = true;
        window.postMessage({ source: 'workbench-identity-request' }, location.origin);
      }
    }
    clearTimeout(timer);
    timer = setTimeout(flush, 500);
  });
  function pageControls() {
    const documents = [document];
    if (platform === 'channels') for (let i = 0; i < documents.length && i < 12; i++) {
      for (const frame of documents[i].querySelectorAll('iframe')) {
        try { if (frame.contentDocument) documents.push(frame.contentDocument); } catch {}
      }
    }
    let total = pagination.total ?? null;
    let next, disabled = false;
    for (const doc of documents) {
      const text = doc.body?.innerText || '';
      const match = platform === 'wechat' ? /共发表了\s*([\d,]+)\s*篇/.exec(text)
        : platform === 'channels' ? /(?:^|\n)\s*视频\s*[（(]([\d,]+)[)）]/.exec(text)
        : platform === 'xiaohongshu' ? /(?:^|\n)\s*全部\s*[（(]?([\d,]+)(?!\d)/.exec(text)
        : /(?:共计|共)\s*([\d,]+)\s*(?:条|篇)(?:作品|笔记)?/.exec(text);
      if (match && total === null) total = Number(match[1].replaceAll(',', ''));
      const selectors = 'button, a, [role="button"], .weui-desktop-pagination__num, [class*="pagination"][class*="next"], [class*="Pagination"][class*="next"]';
      for (const action of doc.querySelectorAll(selectors)) {
        if (!action.getClientRects().length) continue;
        const label = (action.getAttribute('aria-label') || action.title || action.textContent || '').trim();
        const controlsNext = /^(?:下一页|下页|加载更多|next|next page)$/i.test(label) || action.rel === 'next'
          || /(?:pagination|pager)[\w-]*next|(?:^|\s)btn-next(?:\s|$)/i.test(String(action.className));
        if (!controlsNext) continue;
        if (action.matches(':disabled, [aria-disabled="true"]') || /disabled/.test(String(action.className))) disabled = true;
        else { next = action; break; }
      }
      if (next) break;
      const active = doc.querySelector('.weui-desktop-pagination__num_current, [aria-current="page"]');
      const number = Number(active?.textContent.trim());
      if (number > 0) {
        next = [...doc.querySelectorAll('.weui-desktop-pagination__num')]
          .find(label => label.getClientRects().length && Number(label.textContent.trim()) === number + 1);
      }
      if (next) break;
    }
    return { total, next, disabled, hasMore: pagination.hasMore ?? null };
  }
  async function scrollDouyinWorks() {
    if (!document.body) return false;
    const root = document.scrollingElement;
    const containsWorkDate = /20\d\d\s*(?:年|[-.])\s*\d{1,2}\s*(?:月|[-.])\s*\d{1,2}/;
    const regions = [...document.querySelectorAll('main, [role="main"], section, div')]
      .filter(node => node !== root && node.clientHeight >= 140 && node.scrollHeight > node.clientHeight + 20
        && /auto|scroll|overlay/.test(getComputedStyle(node).overflowY)
        && containsWorkDate.test(node.textContent || ''))
      .sort((first, second) => second.clientHeight - first.clientHeight)
      .slice(0, 3);
    if (root && root.scrollHeight > root.clientHeight + 5) regions.push(root);
    if (!regions.length) return false;
    const atEnd = [];
    for (const viewport of regions) {
      const edge = viewport.scrollHeight - viewport.clientHeight;
      const step = Math.max(100, Math.floor(viewport.clientHeight * 0.85));
      if (viewport.scrollTop >= edge - 5) {
        viewport.scrollTop = Math.max(0, edge - Math.min(150, step));
        atEnd.push(viewport);
      } else {
        viewport.scrollTop = Math.min(edge, viewport.scrollTop + step);
      }
    }
    if (atEnd.length) {
      await new Promise(resolve => setTimeout(resolve, 120));
      for (const viewport of atEnd) viewport.scrollTop = viewport.scrollHeight;
    }
    return true;
  }
  async function historyPage(move, expectedAccount, year) {
    if (platform === 'douyin' && year === 2026) historyYear = year;
    const result = await flush();
    const controls = pageControls();
    if (move && expectedAccount === account?.id && result.saved && result.drained) {
      if (platform === 'douyin' && controls.hasMore !== false) {
        return { ...result, moved: await scrollDouyinWorks(), scrolling: true };
      }
      if (controls.next && controls.hasMore !== false && platform !== 'douyin') {
        controls.next.click();
        return { ...result, moved: true };
      }
      const scrollList = controls.hasMore === true ||
        (platform === 'xiaohongshu' && controls.hasMore === null && (!controls.total || savedIds.size < controls.total));
      if (scrollList && !controls.disabled) {
        const containers = [document.scrollingElement, ...document.querySelectorAll('main, [role="main"], section, div')]
          .filter(node => node && node.clientHeight > 120 && node.scrollHeight > node.clientHeight + 100)
          .sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight)).slice(0, 8);
        for (const node of containers) {
          node.scrollTop = Math.max(0, node.scrollHeight - node.clientHeight * 2);
        }
        if (containers.length) {
          await new Promise(resolve => setTimeout(resolve, 250));
          for (const node of containers) node.scrollTop = node.scrollHeight;
          return { ...result, moved: true };
        }
      }
      if (platform === 'channels' && !controls.disabled) {
        const id = Date.now();
        const moved = await new Promise(resolve => {
          videoNavigation = { id, reply: resolve };
          const documents = [document];
          for (let index = 0; index < documents.length && index < 12; index++) {
            const doc = documents[index];
            doc.defaultView?.postMessage({ source: 'workbench-video-next', requestId: id }, location.origin);
            for (const frame of doc.querySelectorAll('iframe')) {
              try { if (frame.contentDocument) documents.push(frame.contentDocument); } catch {}
            }
          }
          setTimeout(() => resolve(false), 650);
        });
        videoNavigation = undefined;
        if (moved) return { ...result, moved: true };
      }
    }
    return { ...result, accountId: account?.id || '', ids: [...savedIds],
      dates: Object.fromEntries(publishedDates), total: controls.total,
      hasNext: platform === 'douyin' ? controls.hasMore !== false : Boolean(controls.next) || controls.hasMore === true,
      ended: controls.hasMore === false || (platform !== 'douyin' && !controls.next && controls.disabled) };
  }
  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message.type === 'history-page') {
      historyPage(message.move, message.accountId, message.year).then(reply, error => reply({ ok: false, error: error.message }));
      return true;
    }
    if (message.type !== 'flush') return;
    flush().then(reply);
    return true;
  });
  if (platform === 'wechat') window.postMessage({ source: 'workbench-wechat-identity' }, location.origin);
  setTimeout(flush, 6000);
  if (platform === 'wechat') document.addEventListener('DOMContentLoaded', () => {
    if (!/^\/cgi-bin\/(?:home|appmsgpublish)\/?$/.test(location.pathname)) return;
    new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(flush, 600);
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  }, { once: true });
})();
