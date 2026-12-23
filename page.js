// Runs inside X's own page. X already downloads the details of every post it shows,
// including direct links to each video quality. This keeps a note of those links as
// they arrive, so nothing extra is requested from X.
(() => {
  const FLAG = Symbol.for('x-media-saver');
  if (window[FLAG]) return;
  window[FLAG] = true;

  const LIMIT = 6000;
  const byKey = new Map();   // thumbnail key -> media entry
  const byPost = new Map();  // post id -> [media entries]

  // Every photo, GIF and video has a thumbnail, and its address identifies the media.
  function keyOf(url) {
    const m = /^https:\/\/(?:pbs|video)\.twimg\.com\/([^?#]+)/.exec(url || '');
    if (!m) return null;
    const path = m[1];
    let k;
    if ((k = /^(?:ext_tw_video|amplify_video)(?:_thumb)?\/(\d+)/.exec(path))) return 'v:' + k[1];
    if ((k = /^tweet_video(?:_thumb)?\/([\w-]+)/.exec(path))) return 'g:' + k[1];
    if ((k = /^media\/([\w-]+)/.exec(path))) return 'm:' + k[1];
    return 'p:' + path.replace(/\.\w+$/, '');
  }

  function remember(entry) {
    const keys = [keyOf(entry.thumb)];
    if (entry.type !== 'photo' && entry.id) keys.push('v:' + entry.id);
    for (const key of keys) {
      if (!key) continue;
      byKey.delete(key);
      byKey.set(key, entry);
    }
    if (entry.post) {
      const list = (byPost.get(entry.post) || []).filter((e) => e.thumb !== entry.thumb);
      list.push(entry);
      byPost.delete(entry.post);
      byPost.set(entry.post, list);
    }
    while (byKey.size > LIMIT) byKey.delete(byKey.keys().next().value);
    while (byPost.size > LIMIT) byPost.delete(byPost.keys().next().value);
  }

  const cleanVariants = (list) =>
    (list || [])
      .filter((v) => v && typeof v.url === 'string')
      .map((v) => ({ url: v.url, bitrate: v.bitrate ?? v.bit_rate ?? 0 }));

  function collect(node, post, depth) {
    if (!node || typeof node !== 'object' || depth > 60) return;

    if (Array.isArray(node)) {
      for (const item of node) collect(item, post, depth + 1);
      return;
    }

    if (node.rest_id && node.core && (node.legacy || node.__typename === 'Tweet')) {
      const user = node.core.user_results?.result;
      post = { id: String(node.rest_id), user: user?.core?.screen_name || user?.legacy?.screen_name };
    }

    if (typeof node.media_url_https === 'string') {
      // expanded_url points at the original post, even when this is a repost or a quote.
      const link = /\.com\/(\w+)\/status\/(\d+)(?:\/(?:photo|video)\/(\d+))?/.exec(node.expanded_url || '');
      remember({
        type: node.type || (node.video_info ? 'video' : 'photo'),
        id: node.id_str,
        thumb: node.media_url_https,
        user: link?.[1] || post?.user,
        post: link?.[2] || post?.id,
        n: link?.[3] ? +link[3] : undefined,
        variants: cleanVariants(node.video_info?.variants)
      });
    } else if (Array.isArray(node.variants) && node.preview_image?.original_img_url) {
      // Videos inside X Articles use a different layout.
      remember({
        type: 'video',
        thumb: node.preview_image.original_img_url,
        user: post?.user,
        post: post?.id,
        variants: cleanVariants(node.variants)
      });
    }

    for (const name in node) {
      const value = node[name];
      if (typeof value === 'string') {
        // Promoted posts tuck their media inside a JSON string.
        if (value.length > 100 && value[0] === '{' && value.includes('media_url_https')) {
          try { collect(JSON.parse(value), post, depth + 1); } catch {}
        }
      } else if (value) {
        collect(value, post, depth + 1);
      }
    }
  }

  function readText(text) {
    if (typeof text !== 'string' || !/media_url_https|preview_image/.test(text)) return;
    try { collect(JSON.parse(text), null, 0); } catch {}
  }

  const isApi = (url) => /\/graphql\/|\/i\/api\/|^https:\/\/api\.(x|twitter)\.com\//.test(url);

  window.fetch = new Proxy(window.fetch, {
    apply(target, self, args) {
      const result = Reflect.apply(target, self, args);
      result.then((res) => {
        const type = res.headers.get('content-type') || '';
        if (isApi(res.url) && type.includes('json')) res.clone().text().then(readText, () => {});
      }).catch(() => {});
      return result;
    }
  });

  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', () => {
      try {
        if (!isApi(this.responseURL)) return;
        if (this.responseType === '' || this.responseType === 'text') readText(this.responseText);
        else if (this.responseType === 'json') collect(this.response, null, 0);
      } catch {}
    });
    return send.apply(this, args);
  };

  // Some pages arrive with the first posts already baked in.
  const readInitial = () => { try { collect(window.__INITIAL_STATE__, null, 0); } catch {} };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', readInitial, { once: true });
  else readInitial();

  // The content script asks "what is this thumbnail?" and gets the answer synchronously.
  document.addEventListener('x-media-saver:ask', (event) => {
    let found = null;
    try {
      const q = JSON.parse(event.detail);
      for (const url of q.urls) found = found || byKey.get(keyOf(url));
      if (!found && q.post) {
        const list = (byPost.get(q.post) || []).filter((e) => (e.type === 'photo') === !q.moving);
        found = list.find((e) => e.n && e.n === q.n) || (list.length === 1 ? list[0] : null);
      }
    } catch {}
    document.dispatchEvent(new CustomEvent('x-media-saver:answer', { detail: JSON.stringify(found || null) }));
  });
})();
