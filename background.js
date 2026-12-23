importScripts('shared.js');

const SITES = ['https://*.x.com/*', 'https://*.twitter.com/*'];
const MENU = 'save';

// ---------- setup ----------

async function createMenu() {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({
    id: MENU,
    title: 'Save media',
    contexts: ['page', 'link', 'image', 'video', 'selection'],
    documentUrlPatterns: SITES
  });
}

async function addToTab(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['page.js'], world: 'MAIN' });
  await chrome.scripting.executeScript({ target: { tabId }, files: ['shared.js', 'content.js'] });
}

chrome.runtime.onStartup.addListener(createMenu);
chrome.runtime.onInstalled.addListener(async () => {
  await createMenu();
  // Start working in X tabs that were already open.
  for (const tab of await chrome.tabs.query({ url: SITES })) addToTab(tab.id).catch(() => {});
});

// ---------- saving ----------

// Small message on the page. `face` picks the picture: photo, gif, video, or report for problems.
const toast = (tabId, face, text, sticky) =>
  chrome.tabs.sendMessage(tabId, { type: 'toast', face, text, sticky }, { frameId: 0 }).catch(() => {});

function fileName(media, ext, settings) {
  const parts = [media.user || 'x'];
  if (media.kind === 'avatar') parts.push('profile');
  else if (media.kind === 'banner') parts.push('banner');
  else if (media.post) parts.push(media.post, media.n || 1);
  else parts.push(Date.now());
  const name = parts.join('-').replace(/[^\w-]/g, '_') + '.' + ext;
  const folder = (settings.folder || '')
    .split(/[\\/]+/)
    .map((p) => p.replace(/[<>:"|?*\x00-\x1f]/g, '').replace(/^[.\s]+|[.\s]+$/g, ''))
    .filter(Boolean)
    .join('/');
  return folder ? `${folder}/${name}` : name;
}

async function download(tabId, url, filename, settings) {
  const options = { url, filename, conflictAction: 'uniquify' };
  if (settings.askWhere) options.saveAs = true;
  try {
    const id = await chrome.downloads.download(options);
    await chrome.storage.session.set({ ['download-' + id]: tabId });
  } catch (error) {
    if (!/cancel/i.test(error.message)) throw error;
  }
}

// X often shows a WebP copy, but originals only exist as the JPG or PNG that was uploaded.
async function originalPhoto(media) {
  if (media.kind === 'avatar') {
    const full = media.image.replace(/_(normal|bigger|mini|reasonably_small|x96|\d+x\d+)(?=\.\w+$|$)/, '');
    return (await exists(full)) ? full : media.image;
  }
  if (media.kind === 'banner') return media.image.replace(/\/\d+x\d+$/, '') + '/1500x500';

  const shown = new URL(media.image);
  const base = shown.origin + shown.pathname.replace(/\.\w+$/, '');
  const formats = [
    /\.(\w+)$/.exec(media.original || '')?.[1],
    shown.searchParams.get('format'),
    /\.(\w+)$/.exec(shown.pathname)?.[1],
    'jpg', 'png', 'webp'
  ].filter(Boolean);
  for (const size of ['orig', '4096x4096']) {
    for (const format of new Set(formats)) {
      const url = `${base}?format=${format}&name=${size}`;
      if (await exists(url)) return url;
    }
  }
  return media.image;
}

const exists = (url) => fetch(url, { method: 'HEAD' }).then((r) => r.ok, () => false);

function imageExt(url) {
  const u = new URL(url);
  const ext = u.searchParams.get('format') || /\.(\w{3,4})$/.exec(u.pathname)?.[1] || 'jpg';
  return ext === 'jpeg' ? 'jpg' : ext;
}

// The GIF converter lives in a hidden page, because background workers can't decode video.
let converterReady;
async function openConverter() {
  const open = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (open.length) return;
  converterReady ??= chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['BLOBS'],
    justification: 'Turn the MP4 that X serves for a GIF back into a .gif file'
  }).finally(() => { converterReady = null; });
  await converterReady;
}

async function convertGif(url, tabId, settings) {
  await openConverter();
  const result = await chrome.runtime.sendMessage({
    type: 'convert',
    url,
    tabId,
    options: {
      fps: settings.gifFps,
      quality: settings.gifQuality,
      limitBytes: settings.gifLimitMb * 1e6
    }
  });
  if (!result?.url) throw new Error(result?.error || 'conversion failed');
  return result;
}

function gifSummary(gif, limitMb) {
  const mb = (gif.size / 1e6).toFixed(1);
  const details = `${gif.width}×${gif.height}, ${gif.fps} fps`;
  return limitMb && gif.size > limitMb * 1e6
    ? `Couldn't get this GIF under ${limitMb} MB. It's ${mb} MB (${details}).`
    : `GIF ready: ${mb} MB (${details})`;
}

async function save(tab, frameId) {
  const say = (face, text, sticky) => toast(tab.id, face, text, sticky);
  let media;
  try {
    media = await chrome.tabs.sendMessage(tab.id, { type: 'target' }, { frameId });
  } catch {
    await addToTab(tab.id).catch(() => {});
    return say('report', 'Refresh this page once, then try again.');
  }
  if (!media) return say('report', 'No photo, GIF or video there.');

  const settings = await XMS.getSettings();
  try {
    if (media.kind === 'video' || media.kind === 'gif') {
      const best = XMS.pickVariant(media.variants, media.kind === 'video' ? settings.maxQuality : 0);
      if (!best) {
        return say('report', "Couldn't find this video's file. Refresh the page and try again. Live streams can't be saved.");
      }
      if (media.kind === 'gif' && settings.gifFormat === 'gif') {
        say('gif', 'Making GIF…', true);
        try {
          const gif = await convertGif(best.url, tab.id, settings);
          say('gif', gifSummary(gif, settings.gifLimitMb));
          return await download(tab.id, gif.url, fileName(media, 'gif', settings), settings);
        } catch (error) {
          console.warn('GIF conversion failed', error);
          say('report', "Couldn't make a .gif from this one, so it was saved as MP4.");
        }
      } else {
        const p = XMS.height(best);
        say(media.kind, media.kind === 'gif' ? 'Saving GIF as MP4' : p ? `Saving video (${p}p)` : 'Saving video');
      }
      return await download(tab.id, best.url, fileName(media, 'mp4', settings), settings);
    }
    say('photo', { avatar: 'Saving profile photo', banner: 'Saving banner' }[media.kind] || 'Saving photo');
    const url = await originalPhoto(media);
    await download(tab.id, url, fileName(media, imageExt(url), settings), settings);
  } catch (error) {
    say('report', `Couldn't save that: ${error.message}`);
  }
}

// ---------- events ----------

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU && tab) save(tab, info.frameId || 0);
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message.type === 'menu') {
    chrome.contextMenus.update(MENU, { title: message.title, visible: message.visible }, () => {
      if (chrome.runtime.lastError) createMenu();
    });
    setFace(sender.tab?.id, message.face);
    if (message.face === 'gif') prepareForGif();
  } else if (message.type === 'progress') {
    toast(message.tabId, 'gif', `Making GIF… ${message.percent}%`, true);
  }
});

// The toolbar icon changes with what the pointer is over.
function setFace(tabId, face) {
  if (tabId === undefined) return;
  const name = face ? face + '-' : '';
  chrome.action.setIcon({ tabId, path: { 16: `icons/${name}16.png`, 32: `icons/${name}32.png` } }).catch(() => {});
}

// Starting the converter while the pointer is still on the GIF saves a moment later.
async function prepareForGif() {
  if ((await XMS.getSettings()).gifFormat === 'gif') openConverter().catch(() => {});
}

chrome.downloads.onChanged.addListener(async (change) => {
  const state = change.state?.current;
  if (state !== 'complete' && state !== 'interrupted') return;
  const key = 'download-' + change.id;
  const tabId = (await chrome.storage.session.get(key))[key];
  if (tabId === undefined) return;
  await chrome.storage.session.remove(key);

  const reason = change.error?.current || '';
  if (state === 'interrupted' && !reason.startsWith('USER_')) {
    toast(tabId, 'report', `Download failed (${reason.toLowerCase().replace(/_/g, ' ')}). Try again.`);
  }
  // Free the memory a finished GIF was using.
  const [item] = await chrome.downloads.search({ id: change.id });
  if (item?.url.startsWith('blob:')) {
    chrome.runtime.sendMessage({ type: 'release', url: item.url }).catch(() => {});
  }
});
