(function () {
  const platform = Object.keys(WorkbenchPlatforms).find(key => WorkbenchPlatforms[key].host === location.hostname);
  if (!platform) return;
  const inVideoFrame = platform === 'channels' && window.top !== window && Boolean(window.top);
  const receiver = inVideoFrame ? window.top : window;
  if (!inVideoFrame && window.top && window.top !== window) return;
  const { identity, works } = WorkbenchAdapters.adapters[platform];
  if (globalThis.workbenchBridgeActive) return;
  globalThis.workbenchBridgeActive = true;
  const observedRoutes = new Set();
  function reportVideoRoutes() {
    if (platform !== 'channels') return;
    for (const entry of window.performance?.getEntriesByType('resource') || []) {
      if (!['fetch', 'xmlhttprequest'].includes(entry.initiatorType)) continue;
      try {
        const url = new URL(entry.name);
        const endpoint = /\/mmfinderassistant-bin\/(\w{1,36})\/(\w{1,48})(?:\/|$)/.exec(url.pathname);
        if (url.origin === location.origin && endpoint && observedRoutes.size < 8) {
          observedRoutes.add(endpoint[1] + '/' + endpoint[2]);
        }
      } catch {}
    }
    receiver.postMessage({ source: 'creator-workbench', result: { videoRoutes: [...observedRoutes] } }, location.origin);
  }
  if (platform === 'channels' && typeof window.setTimeout === 'function') {
    window.setTimeout(reportVideoRoutes, 1500);
    window.setTimeout(reportVideoRoutes, 4000);
  }
  if (platform === 'channels') window.addEventListener('message', event => {
    if (event.origin !== location.origin || event.source !== window.top
      || event.data?.source !== 'workbench-video-next') return;
    const labels = [...document.querySelectorAll('label.weui-desktop-pagination__num')];
    const active = labels.find(label => label.classList.contains('weui-desktop-pagination__num_current'));
    const next = active && labels.find(label => Number(label.textContent.trim()) === Number(active.textContent.trim()) + 1);
    if (next && document.querySelector('.post-feed-item')) {
      next.click();
      receiver.postMessage({ source: 'creator-workbench', result: { videoNext: event.data.requestId } }, location.origin);
    }
  });
  function route(address) {
    try {
      const url = new URL(address, location.href);
      return url.origin === location.origin && (identity.test(url.pathname) || works.test(url.pathname)
        || (platform === 'wechat' && /^\/(?:cgi-bin|misc)\/[a-z\d_/-]+$/i.test(url.pathname)))
        ? url.pathname : '';
    } catch { return ''; }
  }
  function receive(pathname, payload) {
    const result = WorkbenchAdapters.extract(platform, pathname, payload);
    if (result) receiver.postMessage({ source: 'creator-workbench', result }, location.origin);
  }
  const originalFetch = window.fetch;
  const identityPath = { douyin: '/aweme/v1/creator/user/info/', xiaohongshu: '/api/galaxy/user/info' }[platform];
  let checking = false;
  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== location.origin || event.data?.source !== 'workbench-identity-request'
      || !identityPath || checking) return;
    checking = true;
    originalFetch.call(window, identityPath, { cache: 'no-store' }).then(async res => {
      if (res.ok) receive(identityPath, await res.json());
    }).catch(() => {}).finally(() => { checking = false; });
  });
  window.fetch = function (...args) {
    const response = originalFetch.apply(this, args);
    response.then(res => {
      const requestAddress = typeof args[0] === 'string' ? args[0] : args[0]?.url;
      const pathname = route(requestAddress) || route(res.url);
      if (pathname && res.ok && (identity.test(pathname) || platform === 'channels' || platform === 'douyin'
        || /json/i.test(res.headers.get('content-type') || ''))) {
        res.clone().json().then(payload => receive(pathname, payload)).catch(() => {});
      }
    }, () => {});
    return response;
  };
  const originalOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (...args) {
    const requestedRoute = route(args[1]);
    this.addEventListener('load', () => {
      const pathname = requestedRoute || route(this.responseURL);
      if (!pathname || this.status < 200 || this.status >= 300) return;
      try {
        if (this.responseType === 'json') receive(pathname, this.response);
        else if (!this.responseType || this.responseType === 'text') receive(pathname, JSON.parse(this.responseText));
      } catch {}
    }, { once: true });
    return originalOpen.apply(this, args);
  };
  if (platform === 'wechat') {
    // Some account layouts populate a bootstrap object instead of fetching JSON.
    function bootstrap() {
      const common = window.wx?.commonData;
      const candidates = [common?.data, common, window.wx?.cgiData, window.cgiData];
      for (const data of candidates) {
        if (!data || typeof data !== 'object') continue;
        const identity = WorkbenchAdapters.extract('wechat', '/cgi-bin/home', {
          fakeid: data.fakeid, original_username: data.original_username,
          bizuin: data.bizuin, uin: data.uin, user_name: data.user_name,
          nick_name: data.nick_name || data.nickname
        });
        if (!identity?.account) continue;
        window.postMessage({ source: 'creator-workbench', result: identity }, location.origin);
        return;
      }
    }
    document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
    window.addEventListener('load', bootstrap, { once: true });
    window.addEventListener('message', event => {
      if (event.source === window && event.origin === location.origin
        && event.data?.source === 'workbench-wechat-identity') bootstrap();
    });
    bootstrap();
  }
})();
