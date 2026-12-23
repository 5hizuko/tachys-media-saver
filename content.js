// Works out which photo, GIF or video is under the pointer and keeps the right-click
// menu item in step with it.
(() => {
  // If the extension was reloaded, the copy already in this tab steps aside.
  document.dispatchEvent(new CustomEvent('x-media-saver:stop'));
  const stop = new AbortController();
  document.addEventListener('x-media-saver:stop', () => stop.abort(), { once: true });
  const listen = (target, type, fn, options) =>
    target.addEventListener(type, fn, { ...options, signal: stop.signal });

  let settings = { ...XMS.DEFAULTS };
  XMS.getSettings().then((s) => { settings = s; });
  chrome.storage.onChanged.addListener(() => XMS.getSettings().then((s) => { settings = s; }));

  let target = null;     // what the last right-click landed on
  let lastTitle = 'Save media';
  let sent;              // last menu state sent from this tab

  // ---------- finding the media ----------

  const isTwimg = (url) => /^https:\/\/(pbs|video)\.twimg\.com\//.test(url || '');

  function ask(question) {
    let answer = null;
    const take = (event) => { try { answer = JSON.parse(event.detail); } catch {} };
    document.addEventListener('x-media-saver:answer', take, { once: true });
    document.dispatchEvent(new CustomEvent('x-media-saver:ask', { detail: JSON.stringify(question) }));
    document.removeEventListener('x-media-saver:answer', take);
    return answer;
  }

  // The post an element belongs to, read from the links around it.
  function postAround(el) {
    const read = (href) => {
      const m = /^\/(\w+)\/status\/(\d+)(?:\/(?:photo|video)\/(\d+))?/.exec(href || '');
      return m && { user: m[1], post: m[2], n: m[3] ? +m[3] : undefined };
    };
    const own = el.closest('a[href*="/status/"]');
    if (own) return read(own.getAttribute('href'));
    const article = el.closest('article');
    if (article) {
      for (const a of article.querySelectorAll('a[href*="/status/"]')) {
        const hit = read(a.getAttribute('href'));
        if (hit) return hit;
      }
    }
    return read(location.pathname);
  }

  function describe(el) {
    let urls;
    const isVideo = el.tagName === 'VIDEO';
    if (isVideo) urls = [el.poster, el.currentSrc || el.src];
    else if (el.tagName === 'IMG') urls = [el.currentSrc || el.src];
    else urls = [/url\("?(https:\/\/pbs\.twimg\.com\/[^")]+)/.exec(el.style?.backgroundImage || '')?.[1]];
    urls = urls.filter(isTwimg);
    if (!isVideo && !urls.length) return null;

    const all = urls.join(' ');
    const around = postAround(el) || {};
    const moving = isVideo || /_video(_thumb)?\//.test(all);
    const info = ask({ urls, moving, ...(moving ? { post: around.post, n: around.n } : {}) });

    let kind;
    if (/\/profile_images\//.test(all)) kind = 'avatar';
    else if (/\/profile_banners\//.test(all)) kind = 'banner';
    else if (/\/tweet_video(_thumb)?\//.test(all) || info?.type === 'animated_gif') kind = 'gif';
    else if (moving || info?.type === 'video') kind = 'video';
    else kind = 'photo';

    let variants = info?.variants || [];
    if (kind === 'gif' && !variants.length) {
      const id = /\/tweet_video(?:_thumb)?\/([\w-]+)/.exec(all)?.[1];
      if (id) variants = [{ url: `https://video.twimg.com/tweet_video/${id}.mp4`, bitrate: 0 }];
    }
    if (kind === 'video' && !variants.length) {
      variants = urls.filter((u) => /\.mp4(\?|$)/.test(u)).map((url) => ({ url, bitrate: 0 }));
    }

    const isPost = kind !== 'avatar' && kind !== 'banner';
    return {
      kind,
      image: urls.find((u) => u.includes('pbs.twimg.com')) || null,
      original: info?.thumb || null,
      variants,
      user: isPost ? info?.user || around.user : /^\/(\w+)/.exec(around.user ? '/' + around.user : location.pathname)?.[1],
      post: isPost ? info?.post || around.post : undefined,
      n: isPost ? info?.n || around.n : undefined
    };
  }

  // Players and photos sit under invisible buttons, so look through everything at the
  // point, but ignore media that merely happens to be behind a header, menu or dialog.
  function belongsTogether(hit, el) {
    if (hit === el || el.contains(hit)) return true;
    const layer = hit.closest('[role="dialog"], [role="menu"], [aria-modal="true"]');
    if (layer) return layer.contains(el);
    const article = hit.closest('article');
    if (article?.contains(el)) return true;
    let common = hit;
    while (common && !common.contains(el)) common = common.parentElement;
    if (!common) return false;
    const a = common.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    return a.width * a.height <= b.width * b.height * 2;
  }

  function mediaAt(x, y) {
    const stack = document.elementsFromPoint(x, y);
    const hit = stack[0];
    if (!hit) return null;
    for (const el of stack) {
      if (el === document.body) break;
      if (!belongsTogether(hit, el)) continue;
      const found = describe(el);
      if (found) return found;
    }

    // X makes some images (profile photos, for one) ignore the pointer, so they never
    // show up above. Look for one that is drawn at this spot instead.
    let box = hit;
    for (let i = 0; i < 10 && box && box !== document.body; i++) {
      for (const el of box.querySelectorAll('video, img')) {
        const r = el.getBoundingClientRect();
        if (x < r.left || x > r.right || y < r.top || y > r.bottom || !belongsTogether(hit, el)) continue;
        const found = describe(el);
        if (found) return found;
      }
      if (box.tagName === 'ARTICLE' || box.tagName === 'MAIN') break;
      box = box.parentElement;
    }
    return null;
  }

  // ---------- the menu item ----------

  function titleFor(media) {
    if (!media) return null;
    if (media.kind === 'avatar') return 'Save profile photo';
    if (media.kind === 'banner') return 'Save banner';
    if (media.kind === 'gif') return 'Save GIF';
    if (media.kind === 'photo') return 'Save photo (original size)';
    const best = XMS.pickVariant(media.variants, settings.maxQuality);
    const p = best && XMS.height(best);
    return p ? `Save video (${p}p)` : 'Save video';
  }

  // Which picture the toolbar icon should wear
  const faceFor = (media) => media && (media.kind === 'gif' || media.kind === 'video' ? media.kind : 'photo');

  function setMenu(change) {
    const key = JSON.stringify(change);
    if (key === sent) return;
    sent = key;
    try {
      chrome.runtime.sendMessage({ type: 'menu', ...change }).catch(() => {});
    } catch {
      stop.abort(); // the extension was removed or reloaded
    }
  }

  // Chrome draws the menu the instant it opens, so the item has to be right beforehand.
  // It stays available while hovering and is only hidden for a right-click on something
  // that has nothing to save. That way a very quick right-click never finds it missing.
  listen(window, 'pointerover', (e) => {
    const media = mediaAt(e.clientX, e.clientY);
    lastTitle = titleFor(media) || lastTitle;
    setMenu({ title: lastTitle, visible: true, face: faceFor(media) });
  }, { capture: true, passive: true });
  listen(window, 'pointerdown', (e) => {
    if (e.button !== 2) return;
    const media = mediaAt(e.clientX, e.clientY);
    lastTitle = titleFor(media) || lastTitle;
    sent = undefined;
    setMenu({ title: lastTitle, visible: !!media, face: faceFor(media) });
  }, { capture: true, passive: true });
  listen(window, 'focus', () => { sent = undefined; });

  // X swaps in its own menu on videos and GIFs. Stopping the event before X sees it
  // lets Chrome's normal menu open, which is where the save item lives.
  listen(window, 'contextmenu', (e) => {
    target = mediaAt(e.clientX, e.clientY);
    if (target) e.stopImmediatePropagation();
  }, { capture: true });

  // ---------- messages from the background worker ----------

  const onMessage = (message, _sender, reply) => {
    if (message.type === 'target') reply(target);
    else if (message.type === 'toast') toast(message);
  };
  chrome.runtime.onMessage.addListener(onMessage);
  stop.signal.addEventListener('abort', () => {
    try { chrome.runtime.onMessage.removeListener(onMessage); } catch {}
  });

  let toastEl, toastTimer;
  function toast({ text, face, sticky }) {
    clearTimeout(toastTimer);
    if (!text) return toastEl?.remove();
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.setAttribute('role', 'status');
      toastEl.style.cssText = `all:initial;position:fixed;left:50%;bottom:28px;transform:translateX(-50%);
        z-index:2147483647;pointer-events:none;box-sizing:border-box;display:flex;align-items:center;gap:14px;
        width:max-content;max-width:min(440px,88vw);min-height:60px;padding:10px 24px 10px 98px;
        border:3px solid #f2d5ce;border-radius:18px;background:#3b2023;color:#f2d5ce;
        box-shadow:0 6px 24px rgb(0 0 0/.4);font:600 15px/1.35 system-ui,"Segoe UI",sans-serif;
        font-variant-numeric:tabular-nums`;
      const image = document.createElement('img');
      image.alt = '';
      image.style.cssText = 'all:initial;position:absolute;left:10px;bottom:-3px;height:80px';
      toastEl.append(image, document.createElement('span'));
      toastEl.lastChild.style.cssText = 'all:unset';
    }
    const picture = chrome.runtime.getURL(`icons/${face === 'report' ? 'report' : face + '-face'}.png`);
    if (toastEl.firstChild.src !== picture) toastEl.firstChild.src = picture;
    toastEl.style.paddingLeft = face === 'report' ? '114px' : '98px'; // that picture is wider
    toastEl.lastChild.textContent = text;
    if (!toastEl.isConnected) document.documentElement.append(toastEl);
    toastTimer = setTimeout(() => toastEl.remove(), sticky ? 60000 : face === 'report' ? 6000 : 3000);
  }
})();
