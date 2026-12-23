// Converts the short MP4 that X serves for a "GIF" into a real .gif file.
//
// Frames are decoded once, compared with what is already on screen so only changed
// pixels are stored, then handed to a group of workers so every CPU core helps.
import { readMp4 } from './mp4.js';

// `tolerance` is how different a pixel must be before it is redrawn. Small differences
// are compression noise, and skipping them keeps still areas clean and files small.
const QUALITY = {
  high: { colours: 256, tolerance: 6 },
  medium: { colours: 128, tolerance: 12 },
  low: { colours: 64, tolerance: 20 }
};

export async function mp4ToGif(buffer, options = {}, onProgress = () => {}) {
  const track = readMp4(buffer);
  const source = await openDecoder(track, buffer);
  const recipe = { ...QUALITY[options.quality] || QUALITY.high, scale: 1, fps: options.fps || 0 };
  const limit = options.limitBytes || 0;

  const pixels = source.width * source.height * planFrames(source, recipe.fps).length;
  if (!limit || pixels * 0.6 < limit) { // short, small clips fit without any planning
    const { bytes } = await encode(source, recipe, onProgress);
    if (!limit || bytes.length <= limit) return describe(bytes, source, recipe);
  }
  return fitToLimit(source, recipe, limit, !options.fps, onProgress);
}

function describe(bytes, source, recipe) {
  const { width, height } = sizeAt(source, recipe.scale);
  const frames = planFrames(source, recipe.fps);
  return { bytes, width, height, fps: Math.round((frames.length * 100) / source.lengthCs) };
}

// ---------- staying under a size limit ----------

// A tiny version of the clip shows where it is busy and where it is still. Together with
// a few full-size samples that predicts the final size closely, so the right settings can
// be found without encoding the whole thing over and over.
async function fitToLimit(source, wanted, limit, mayDropFrames, onProgress) {
  const goal = limit * 0.95;
  const recipe = { ...wanted };
  let survey = await makeSurvey(source, recipe);
  let guess = await survey.predict(recipe);
  let power = 1.8; // file size grows a little slower than picture area

  if (guess > goal) {
    // Slightly flatter colour is much harder to notice than a smaller picture.
    const over = guess / goal;
    recipe.tolerance = Math.max(recipe.tolerance, over > 2.5 ? 16 : over > 1.4 ? 12 : 9);
    recipe.colours = Math.min(recipe.colours, over > 2.5 ? 128 : 192);
    guess = await survey.predict(recipe);

    // Losing some frames beats shrinking to a thumbnail. A frame rate the person
    // picked themselves is only lowered as a last resort.
    const needed = Math.pow(goal / guess, 1 / power);
    const rate = (planFrames(source, recipe.fps).length * 100) / source.lengthCs;
    const floor = mayDropFrames ? 0.6 : 0.3;
    if (needed < floor && rate > 12) {
      recipe.fps = Math.max(10, Math.min(24, Math.round(rate * Math.max(0.4, (needed / floor) ** 2))));
      survey.close();
      survey = await makeSurvey(source, recipe);
      guess = await survey.predict(recipe);
    }

    for (let i = 0; i < 3 && (guess > goal * 1.02 || (recipe.scale < 1 && guess < goal * 0.93)); i++) {
      const before = { scale: recipe.scale, guess };
      recipe.scale = clampScale(source, recipe.scale * Math.pow(goal / guess, 1 / power));
      if (recipe.scale === before.scale) break;
      guess = await survey.predict(recipe);
      const learned = Math.log(guess / before.guess) / Math.log(recipe.scale / before.scale);
      if (Math.abs(recipe.scale / before.scale - 1) > 0.05) power = Math.min(2.3, Math.max(1.2, learned));
    }
  }
  survey.close();

  let best = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const result = await encode(source, recipe, onProgress, { limit, weights: survey.weights });
    if (result.bytes && result.bytes.length <= limit) return describe(result.bytes, source, recipe);
    if (result.bytes) best = describe(result.bytes, source, recipe);
    const scale = clampScale(source, recipe.scale * Math.pow((limit * 0.93) / result.projected, 1 / power));
    if (scale === recipe.scale) break;
    recipe.scale = scale;
  }
  // As small as it sensibly gets, even though that is still over.
  return best || describe((await encode(source, recipe, onProgress)).bytes, source, recipe);
}

// Never shrink below about 120 pixels on the short side.
function clampScale(source, scale) {
  const least = Math.min(1, 120 / Math.min(source.width, source.height));
  return Math.min(1, Math.max(least, scale));
}

// A frame's size without its fixed-size header and palette
const overhead = (bytes) => 18 + 3 * (2 << (bytes[17] & 7));
const dataSize = (bytes) => bytes.length - overhead(bytes);

async function makeSurvey(source, recipe) {
  const frames = planFrames(source, recipe.fps);
  const RUNS = 6, LENGTH = 4;
  const wanted = new Map();
  const runs = [];
  for (let i = 0; i < RUNS; i++) {
    const start = Math.max(0, Math.round((i * (frames.length - LENGTH)) / (RUNS - 1)));
    if (wanted.has(start)) continue;
    const run = { start, pictures: [] };
    runs.push(run);
    for (let k = start; k < Math.min(frames.length, start + LENGTH); k++) wanted.set(k, run);
  }

  const small = sizeAt(source, Math.min(1, Math.sqrt(36000 / (source.width * source.height))));
  const canvas = makeCanvas(small.width, small.height);
  const differ = makeDiffer(small.width, small.height);
  const sizes = new Array(frames.length);
  await decode(source, frames, (frame, k) => {
    wanted.get(k)?.pictures.push(frame.clone());
    return readPixels(canvas, frame, small.width, small.height);
  }, (pixels, k) => {
    sizes[k] = submit({ pixels: differ(pixels, recipe.tolerance), ...small, delay: 4, colours: 64 });
  });
  const weights = (await Promise.all(sizes)).map((bytes) => bytes.length && dataSize(bytes) + 20);

  return {
    weights,
    close: () => runs.forEach((run) => run.pictures.splice(0).forEach((picture) => picture.close())),
    async predict({ scale, tolerance, colours }) {
      const { width, height } = sizeAt(source, scale);
      const canvas = makeCanvas(width, height);
      const jobs = [];
      for (const run of runs) {
        const differ = makeDiffer(width, height);
        run.pictures.forEach((picture, i) => {
          const pixels = differ(readPixels(canvas, picture, width, height), tolerance);
          if (i === 0 && run.start !== 0) return; // only there for the next one to be compared with
          const k = run.start + i;
          jobs.push(submit({ pixels, width, height, delay: 4, colours: Math.min(k ? 255 : 256, colours) })
            .then((bytes) => ({ k, size: dataSize(bytes), extra: overhead(bytes) })));
        });
      }
      const samples = await Promise.all(jobs);
      const opening = samples.find((sample) => sample.k === 0);
      const rest = samples.filter((sample) => sample.k !== 0);
      const sum = (list, value) => list.reduce((total, item) => total + value(item), 0);
      if (!rest.length) return opening.size + opening.extra;
      const ratio = sum(rest, (sample) => sample.size) / sum(rest, (sample) => weights[sample.k]);
      const extra = sum(rest, (sample) => sample.extra) / rest.length;
      const restWeight = weights.slice(1).reduce((total, weight) => total + weight, 0);
      // Samples start from a clean picture, so they come out a little smaller than the real thing.
      return opening.size + opening.extra + 1.12 * ratio * restWeight + extra * (frames.length - 1);
    }
  };
}

// ---------- encoding ----------

// With a limit, detail is eased off slightly whenever the file is heading over it. If it
// is far over, this stops early and reports the size it was heading for.
async function encode(source, recipe, onProgress, { limit = 0, weights } = {}) {
  const frames = planFrames(source, recipe.fps);
  const { width, height } = sizeAt(source, recipe.scale);
  const canvas = makeCanvas(width, height);
  const differ = makeDiffer(width, height);
  const parts = new Array(frames.length);
  const totalWeight = weights ? weights.reduce((sum, weight) => sum + weight, 0) : 0;
  let tolerance = recipe.tolerance;
  let finished = 0;
  let size = 0;
  let weight = 0;
  let projected = 0;
  let stopped = false;

  await decode(source, frames, (frame) => (
    recipe.scale === 1 ? readFullSize(canvas, frame, width, height) : readPixels(canvas, frame, width, height)
  ), (pixels, k) => {
    parts[k] = submit({
      pixels: differ(pixels, tolerance), width, height,
      delay: frames[k].delay,
      colours: Math.min(k ? 255 : 256, recipe.colours)
    }).then((bytes) => {
      finished++;
      size += bytes.length;
      if (limit) {
        weight += weights[k];
        projected = (size * totalWeight) / weight;
        const pressure = (projected - size) / Math.max(1, limit * 0.985 - size);
        tolerance = recipe.tolerance + Math.min(16, Math.max(0, Math.round((pressure - 0.98) * 60)));
        if (size > limit || (weight > totalWeight * 0.2 && projected > limit * 1.3)) stopped = true;
      }
      onProgress(finished / frames.length);
      return bytes;
    });
  }, () => stopped);

  const done = await Promise.all(parts.filter(Boolean));
  if (stopped) return { projected: Math.max(projected, limit * 1.02) };
  if (done.length !== frames.length) throw new Error(`only ${done.length} of ${frames.length} frames decoded`);

  const header = Uint8Array.of(
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61,                                  // GIF89a
    width & 255, width >> 8, height & 255, height >> 8, 0x70, 0, 0,
    0x21, 0xff, 11, ...new TextEncoder().encode('NETSCAPE2.0'), 3, 1, 0, 0, 0 // loop forever
  );
  const file = new Uint8Array(header.length + size + 1);
  file.set(header);
  let at = header.length;
  for (const bytes of done) { file.set(bytes, at); at += bytes.length; }
  file[at] = 0x3b;
  return { bytes: file, projected: file.length };
}

function sizeAt(source, scale) {
  return {
    width: Math.max(1, Math.round(source.width * scale)),
    height: Math.max(1, Math.round(source.height * scale))
  };
}

function makeCanvas(width, height) {
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true, alpha: false });
  context.imageSmoothingQuality = 'medium';
  return context;
}

function readPixels(context, picture, width, height) {
  context.drawImage(picture, 0, 0, width, height);
  return new Uint32Array(context.getImageData(0, 0, width, height).data.buffer);
}

// The same result as readPixels for a frame at its own size, but about 3 times faster.
let canCopy = true;
async function readFullSize(context, frame, width, height) {
  if (canCopy) {
    try {
      const pixels = new Uint32Array(width * height);
      await frame.copyTo(pixels, { format: 'RGBA', colorSpace: 'srgb' });
      return pixels;
    } catch {
      canCopy = false; // Chrome before version 127
    }
  }
  return readPixels(context, frame, width, height);
}

// Blanks out every pixel that is close enough to what the GIF is already showing.
function makeDiffer(width, height) {
  const shown = new Uint32Array(width * height);
  return (pixels, tolerance) => {
    for (let i = 0; i < pixels.length; i++) {
      const p = pixels[i], q = shown[i];
      if (p === q) { pixels[i] = 0; continue; }
      if (q !== 0) {
        const r = (p & 255) - (q & 255);
        const g = ((p >> 8) & 255) - ((q >> 8) & 255);
        const b = ((p >> 16) & 255) - ((q >> 16) & 255);
        if (r <= tolerance && r >= -tolerance && g <= tolerance && g >= -tolerance && b <= tolerance && b >= -tolerance) {
          pixels[i] = 0;
          continue;
        }
      }
      shown[i] = p;
    }
    return pixels;
  };
}

// ---------- timing ----------

// Chooses which video frames to keep and how long each one shows. GIF delays are whole
// hundredths of a second, and browsers slow down anything shorter than 2.
function planFrames(source, fps) {
  if (source.plans.has(fps)) return source.plans.get(fps);
  const { starts, lengthCs } = source;
  const sourceFps = (starts.length * 100) / lengthCs;
  let picks;
  // Above 50 fps GIFs can't keep up, so use every second frame for even motion.
  const rate = fps || (sourceFps > 50.5 ? sourceFps / 2 : 0);
  if (!rate || rate >= sourceFps - 0.5) {
    picks = starts.map((start, index) => ({ index, start }));
  } else {
    picks = [];
    const ticks = Math.max(1, Math.round((lengthCs * rate) / 100));
    for (let k = 0, index = 0; k < ticks; k++) {
      const start = (k * 100) / rate;
      while (index + 1 < starts.length && starts[index + 1] <= start + 0.05) index++;
      if (!picks.length || picks[picks.length - 1].index !== index) picks.push({ index, start });
    }
  }
  const frames = [];
  for (const { index, start } of picks) {
    const at = Math.round(start);
    if (frames.length && at - frames[frames.length - 1].at < 2) continue;
    frames.push({ index, at });
  }
  const end = Math.round(lengthCs);
  frames.forEach((frame, i) => {
    frame.delay = Math.min(65535, Math.max(2, (i + 1 < frames.length ? frames[i + 1].at : end) - frame.at));
  });
  source.plans.set(fps, frames);
  return frames;
}

// ---------- decoding ----------

async function openDecoder(track, buffer) {
  const config = {
    codec: track.codec,
    description: track.description,
    codedWidth: track.width,
    codedHeight: track.height
  };
  // Chrome's player treats untagged clips under 720p as standard-definition colour, but
  // the raw decoder doesn't. Say so explicitly, or greens and reds come out shifted.
  if (!track.colourTagged && track.height < 720) {
    config.colorSpace = { primaries: 'smpte170m', transfer: 'smpte170m', matrix: 'smpte170m', fullRange: false };
  }
  const software = { ...config, hardwareAcceleration: 'prefer-software' };
  const support = await VideoDecoder.isConfigSupported(software).catch(() => null);

  const times = track.samples.map((s) => s.time).sort((a, b) => a - b);
  const micros = (t) => Math.round(((t - times[0]) * 1e6) / track.timescale);
  const lastFrame = track.samples.find((s) => s.time === times[times.length - 1]);
  return {
    config: support?.supported ? software : config,
    width: track.width,
    height: track.height,
    starts: times.map((t) => ((t - times[0]) * 100) / track.timescale),
    lengthCs: ((times[times.length - 1] - times[0] + lastFrame.duration) * 100) / track.timescale,
    indexAt: new Map(times.map((t, i) => [micros(t), i])),
    chunks: track.samples.map((s) => new EncodedVideoChunk({
      type: s.key ? 'key' : 'delta',
      timestamp: micros(s.time),
      data: new Uint8Array(buffer, s.offset, s.size)
    })),
    plans: new Map()
  };
}

// Runs `read` on each wanted frame as soon as it is decoded, then `use` on the results
// strictly in order.
async function decode(source, frames, read, use, shouldStop = () => false) {
  const positions = new Map(frames.map((frame, k) => [frame.index, k]));
  let failure = null;
  let reading = 0;
  let line = Promise.resolve();
  const decoder = new VideoDecoder({
    output(frame) {
      const k = positions.get(source.indexAt.get(frame.timestamp));
      if (k === undefined || failure || shouldStop()) return frame.close();
      reading++;
      const result = (async () => read(frame, k))().finally(() => frame.close());
      line = line.then(async () => {
        const pixels = await result;
        if (!failure && !shouldStop()) use(pixels, k);
      }).catch((error) => { failure ??= error; }).finally(() => { reading--; });
    },
    error(error) { failure = error; }
  });
  decoder.configure(source.config);
  for (const chunk of source.chunks) {
    if (failure || shouldStop()) break;
    decoder.decode(chunk);
    // Don't get so far ahead of the workers that memory fills up.
    while (!failure && (decoder.decodeQueueSize > 8 || reading > 6 || waiting > pool.length * 2)) await pause();
  }
  if (!failure && !shouldStop()) await decoder.flush().catch((error) => { failure ??= error; });
  await line;
  if (decoder.state !== 'closed') decoder.close();
  if (failure) throw failure;
}

// Gives the decoder and workers a turn without setTimeout's built-in delay
const channel = new MessageChannel();
let wake = [];
channel.port1.onmessage = () => { const ready = wake; wake = []; ready.forEach((resolve) => resolve()); };
const pause = () => new Promise((resolve) => { wake.push(resolve); channel.port2.postMessage(0); });

// ---------- workers ----------

const pool = [];
const jobs = new Map();
let waiting = 0;
let nextId = 0;

export function warmUp() {
  const size = Math.min(12, Math.max(2, (navigator.hardwareConcurrency || 4) - 1));
  while (pool.length < size) {
    const worker = new Worker(new URL('./gif-worker.js', import.meta.url), { type: 'module' });
    const entry = { worker, load: 0 };
    worker.onmessage = ({ data }) => {
      entry.load--;
      waiting--;
      jobs.get(data.id).resolve(data.bytes);
      jobs.delete(data.id);
    };
    worker.onerror = (event) => {
      for (const job of jobs.values()) job.reject(new Error(event.message || 'worker failed'));
      jobs.clear();
      waiting = 0;
      pool.splice(0).forEach((other) => other.worker.terminate());
    };
    pool.push(entry);
  }
}

function submit(job) {
  warmUp();
  const entry = pool.reduce((least, other) => (other.load < least.load ? other : least));
  const id = nextId++;
  entry.load++;
  waiting++;
  return new Promise((resolve, reject) => {
    jobs.set(id, { resolve, reject });
    entry.worker.postMessage({ id, ...job }, [job.pixels.buffer]);
  });
}
