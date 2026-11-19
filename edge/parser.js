(function () {
  function decode(quote, value) {
    return quote === '"' ? JSON.parse('"' + value + '"')
      : value.replace(/\\u([a-f\d]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
        .replace(/\\x([a-f\d]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
        .replace(/\\(['"\\/])/g, '$1').replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t');
  }
  function embeddedPayloads(script) {
    const payloads = [];
    if (script.type === 'application/json') {
      try { payloads.push(JSON.parse(script.textContent)); } catch {}
    }
    const text = script.textContent;
    const fields = /\b(?:cgiData|publish_page|publish_info|appmsg_info|publish_list|appmsg_list|appmsgList|sent_list|masssend_list)["']?\s*[:=]\s*/g;
    let match;
    while ((match = fields.exec(text)) && payloads.length < 40) {
      let start = fields.lastIndex;
      const wrapped = /^JSON\.parse\(\s*/.exec(text.slice(start));
      if (wrapped) start += wrapped[0].length;
      const quote = text[start];
      if (quote === '"' || quote === "'") {
        let end = start + 1;
        for (; end < text.length; end++) {
          if (text[end] === '\\') { end++; continue; }
          if (text[end] === quote) break;
        }
        try { payloads.push(JSON.parse(decode(quote, text.slice(start + 1, end)))); } catch {}
      } else if (quote === '{' || quote === '[') {
        let depth = 0, string = '', end = start;
        for (; end < text.length; end++) {
          const character = text[end];
          if (string) {
            if (character === '\\') end++;
            else if (character === string) string = '';
          } else if (character === '"' || character === "'") string = character;
          else if (character === '{' || character === '[') depth++;
          else if (character === '}' || character === ']') { if (--depth === 0) break; }
        }
        try { payloads.push(JSON.parse(text.slice(start, end + 1))); } catch {}
      }
    }
    return payloads;
  }
  function parse(html, address) {
    // This is text extraction, not HTML rendering. In particular don't pass the
    // platform page to DOMParser: resource/event attributes must never activate.
    const scripts = [];
    for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
      if (scripts.length >= 200) break;
      const type = /\btype\s*=\s*["']([^"']*)["']/i.exec(match[1])?.[1] || '';
      scripts.push({ type, textContent: match[2] });
    }
    const fields = {};
    const embedded = [];
    const declarations = [];
    const keys = ['fakeid', 'original_username', 'bizuin', 'uin', 'user_name', 'nick_name', 'nickname'];
    for (const script of scripts) {
      for (const match of script.textContent.matchAll(/(?:\b(?:var|let|const)\s+|\bwindow\.)([a-z_$][\w$]{0,45})\s*=/gi)) {
        if (declarations.length < 60 && !declarations.includes(match[1])) declarations.push(match[1]);
      }
      embedded.push(...embeddedPayloads(script));
      for (const key of keys) {
        const pattern = new RegExp('\\b' + key + '["\u0027]?\\s*[:=]\\s*(["\u0027])((?:\\\\.|(?!\\1)[^\\\\]){1,300})\\1');
        const match = pattern.exec(script.textContent);
        if (!match) continue;
        try {
          fields[key] = decode(match[1], match[2]);
        } catch {}
      }
    }
    const identity = WorkbenchAdapters.extract('wechat', '/cgi-bin/home', fields);
    const items = [];
    for (const payload of embedded) items.push(...(WorkbenchAdapters.extract('wechat', '/cgi-bin/appmsgpublish', payload)?.items || []));
    if (identity?.account?.id === '0') return { items: [] };
    return { ...identity, items, address: new URL(address).pathname,
      diagnostics: { declarations, scripts: scripts.length, embedded: embedded.length, items: items.length } };
  }
  if (typeof module === 'object' && module.exports) module.exports = { parse };
  else globalThis.WorkbenchDocumentParser = { parse };
})();
