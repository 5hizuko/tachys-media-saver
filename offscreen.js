// Hidden page that turns X's MP4 "GIFs" back into real .gif files, one at a time.
import { mp4ToGif } from './gif.js';

const live = new Set();
let queue = Promise.resolve();

async function convert({ url, tabId }) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('X returned error ' + response.status);
  let last = 0;
  const bytes = await mp4ToGif(await response.arrayBuffer(), (done) => {
    const now = performance.now();
    if (now - last < 400) return;
    last = now;
    chrome.runtime.sendMessage({ type: 'progress', tabId, percent: Math.round(done * 100) }).catch(() => {});
  });
  const blobUrl = URL.createObjectURL(new Blob([bytes], { type: 'image/gif' }));
  live.add(blobUrl);
  return blobUrl;
}

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message.type === 'convert') {
    const job = queue.then(() => convert(message));
    queue = job.catch(() => {});
    job.then((url) => reply({ url }), (error) => reply({ error: String(error?.message || error) }));
    return true;
  }
  if (message.type === 'release') {
    URL.revokeObjectURL(message.url);
    live.delete(message.url);
  }
});
