import { GIFEncoder, quantize, applyPalette } from './lib/gifenc.js';
import { readMp4 } from './mp4.js';

// Colour differences this small are compression noise. Reusing the pixel already on
// screen keeps still areas clean and the file much smaller.
const TOLERANCE = 6;

export async function mp4ToGif(buffer, onProgress = () => {}) {
  const track = readMp4(buffer);

  // GIF timing is in hundredths of a second, and browsers slow down anything under 2.
  const times = track.samples.map((s) => s.time).sort((a, b) => a - b);
  const toCs = (t) => Math.round(((t - times[0]) * 100) / track.timescale);
  const end = toCs(times[times.length - 1] + track.samples[track.samples.length - 1].duration);
  const keep = [];
  for (const t of times) {
    if (!keep.length || toCs(t) - toCs(keep[keep.length - 1]) >= 2) keep.push(t);
  }
  const toMicros = (t) => Math.round(((t - times[0]) * 1e6) / track.timescale);
  const delays = new Map(keep.map((t, i) => {
    const next = i + 1 < keep.length ? toCs(keep[i + 1]) : end;
    return [toMicros(t), Math.max(2, next - toCs(t))];
  }));

  const writer = frameWriter();
  let done = 0;
  let failure = null;
  const decoder = new VideoDecoder({
    output(frame) {
      try {
        const delay = delays.get(frame.timestamp);
        if (delay && !failure) writer.add(frame, delay);
        onProgress(++done / times.length);
      } catch (error) {
        failure = error;
      } finally {
        frame.close();
      }
    },
    error(error) { failure = error; }
  });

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
  decoder.configure(support?.supported ? software : config);

  for (const s of track.samples) {
    decoder.decode(new EncodedVideoChunk({
      type: s.key ? 'key' : 'delta',
      timestamp: toMicros(s.time),
      data: new Uint8Array(buffer, s.offset, s.size)
    }));
  }
  await decoder.flush().catch((error) => { failure ??= error; });
  if (decoder.state !== 'closed') decoder.close();
  if (failure) throw failure;
  if (writer.count !== keep.length) throw new Error(`only ${writer.count} of ${keep.length} frames decoded`);
  return writer.finish();
}

// Picking a palette from many thousands of distinct colours takes seconds per frame.
// Grouping them more coarsely first is about 20 times faster and looks the same.
const seen = new Uint32Array(65536);
let stamp = 0;
function isBusy(rgba) {
  stamp++;
  let distinct = 0;
  for (let p = 0; p < rgba.length; p += 4) {
    const key = ((rgba[p] & 0xf8) << 8) | ((rgba[p + 1] & 0xfc) << 3) | (rgba[p + 2] >> 3);
    if (seen[key] !== stamp) {
      seen[key] = stamp;
      if (++distinct > 2500) return true;
    }
  }
  return false;
}

// A large frame doesn't need every pixel to choose its palette.
function thin(rgba, count, limit = 120000) {
  if (count <= limit) return rgba;
  const step = count / limit;
  const from = new Uint32Array(rgba.buffer);
  const to = new Uint32Array(limit);
  for (let i = 0; i < limit; i++) to[i] = from[Math.floor(i * step)];
  return new Uint8Array(to.buffer);
}

function frameWriter() {
  const gif = GIFEncoder();
  let context, width, height, shown;
  let count = 0;

  return {
    get count() { return count; },
    finish() { gif.finish(); return gif.bytes(); },
    add(frame, delayCs) {
      if (!context) {
        width = frame.displayWidth;
        height = frame.displayHeight;
        context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
        shown = new Uint8Array(width * height * 3);
      }
      context.drawImage(frame, 0, 0, width, height);
      const rgba = context.getImageData(0, 0, width, height).data;
      const first = count === 0;
      const total = width * height;

      // Pixels that visibly differ from what the GIF is already showing
      const changed = new Uint32Array(total);
      let n = 0;
      for (let i = 0, p = 0, q = 0; i < total; i++, p += 4, q += 3) {
        if (first
          || Math.abs(rgba[p] - shown[q]) > TOLERANCE
          || Math.abs(rgba[p + 1] - shown[q + 1]) > TOLERANCE
          || Math.abs(rgba[p + 2] - shown[q + 2]) > TOLERANCE) changed[n++] = i;
      }

      let palette = [];
      const pixels = new Uint8Array(total);
      if (n) {
        const colours = new Uint8Array(n * 4);
        for (let k = 0; k < n; k++) {
          const p = changed[k] * 4;
          colours[k * 4] = rgba[p];
          colours[k * 4 + 1] = rgba[p + 1];
          colours[k * 4 + 2] = rgba[p + 2];
          colours[k * 4 + 3] = 255;
        }
        const sample = thin(colours, n);
        palette = quantize(sample, first ? 256 : 255, { format: isBusy(sample) ? 'rgb444' : 'rgb565' });
        const indexes = applyPalette(colours, palette, 'rgb565');
        if (n < total) pixels.fill(palette.length);
        for (let k = 0; k < n; k++) {
          const i = changed[k];
          const colour = palette[indexes[k]];
          pixels[i] = indexes[k];
          shown[i * 3] = colour[0];
          shown[i * 3 + 1] = colour[1];
          shown[i * 3 + 2] = colour[2];
        }
      }
      const transparentIndex = palette.length;
      const transparent = n < total;
      if (transparent) palette.push([0, 0, 0]);
      while (palette.length < 2) palette.push([0, 0, 0]);

      gif.writeFrame(pixels, width, height, {
        palette, transparent, transparentIndex: transparent ? transparentIndex : 0,
        delay: delayCs * 10, dispose: 1, repeat: 0
      });
      count++;
    }
  };
}
