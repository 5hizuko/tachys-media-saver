// Hidden page that turns X's MP4 "GIFs" back into real .gif files, one at a time.
import { mp4ToGif, warmUp } from './gif.js';

const IDLE = 2 * 60 * 1000;
const live = new Set();   // finished GIFs that Chrome hasn't saved yet
let queue = Promise.resolve();
let working = 0;
let idleTimer;

warmUp();
rest();

// Close when nothing has happened for a while, to give the memory back.
function rest() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => (working || live.size ? rest() : window.close()), IDLE);
}

async function convert({ url, tabId, options }) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('X returned error ' + response.status);
  let last = performance.now();
  let highest = 0;
  const gif = await mp4ToGif(await response.arrayBuffer(), options, (done) => {
    const now = performance.now();
    if (now - last < 300 || done <= highest) return;
    last = now;
    highest = done;
    chrome.runtime.sendMessage({ type: 'progress', tabId, percent: Math.round(done * 100) }).catch(() => {});
  });
  const blobUrl = URL.createObjectURL(new Blob([gif.bytes], { type: 'image/gif' }));
  live.add(blobUrl);
  return { url: blobUrl, size: gif.bytes.length, width: gif.width, height: gif.height, fps: gif.fps };
}

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message.type === 'convert') {
    working++;
    const job = queue.then(() => convert(message));
    queue = job.catch(() => {}).then(() => { working--; rest(); });
    job.then(reply, (error) => reply({ error: String(error?.message || error) }));
    return true;
  }
  if (message.type === 'release') {
    URL.revokeObjectURL(message.url);
    live.delete(message.url);
  }
});
