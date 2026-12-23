// Turns the changed pixels of one picture into a finished GIF frame.
// Pixels arrive as 32-bit RGBA values, with 0 meaning "same as before".

const slotOf = new Uint32Array(1 << 18);     // colour -> bin number + 1
const slotsUsed = new Uint32Array(1 << 16);
const MOST_BINS = 6000;                      // more than this and colours are grouped more coarsely
const totals = new Uint32Array((1 << 16) * 4); // pixel count, then summed red, green and blue
let binOf = new Uint16Array(0);              // bin number of every pixel
let indexes = new Uint8Array(0);
let output = new Uint8Array(0);

export function encodeFrame(pixels, width, height, delayCs, maxColours) {
  const total = width * height;
  if (binOf.length < total) {
    binOf = new Uint16Array(total);
    indexes = new Uint8Array(total);
    output = new Uint8Array(total * 2 + 4096);
  }

  // Fine colour groups suit simple pictures. Busy ones get coarser groups, which look
  // the same there and are much quicker to work through.
  let area = countColours(pixels, width, height, 6, MOST_BINS);
  if (!area) area = countColours(pixels, width, height, 5, Infinity);
  let { bins, left, right, top, bottom } = area;
  if (!bins) left = right = top = bottom = 0; // nothing changed: one see-through pixel

  // Map every pixel in that rectangle to a palette entry.
  const w = right - left + 1;
  const h = bottom - top + 1;
  const { palette, entryOf } = choosePalette(bins, maxColours);
  const clear = palette.length / 3;
  let hasClear = false;
  for (let y = top, o = 0; y <= bottom; y++) {
    for (let x = left, i = y * width + left; x <= right; x++, i++) {
      if (pixels[i] === 0) { indexes[o++] = clear; hasClear = true; } else indexes[o++] = entryOf[binOf[i]];
    }
  }

  const bits = Math.max(1, 32 - Math.clz32(clear + (hasClear ? 1 : 0) - 1));
  let at = 0;
  const put = (...bytes) => { for (const b of bytes) output[at++] = b; };
  put(0x21, 0xf9, 4, 0x04 | (hasClear ? 1 : 0), delayCs & 255, delayCs >> 8, hasClear ? clear : 0, 0);
  put(0x2c, left & 255, left >> 8, top & 255, top >> 8, w & 255, w >> 8, h & 255, h >> 8, 0x80 | (bits - 1));
  output.fill(0, at, at + 3 * (1 << bits));
  output.set(palette, at);
  at += 3 * (1 << bits);
  at = compress(w * h, Math.max(2, bits), at);
  return output.slice(0, at);
}

// Sorts pixels into groups of similar colour, and finds the rectangle that changed.
function countColours(pixels, width, height, bits, most) {
  let bins = 0;
  let left = width, right = -1, top = height, bottom = -1;
  let last = 0, bin = 0, at = 0;
  const drop = 8 - bits, mask = (1 << bits) - 1;
  for (let y = 0, i = 0; y < height; y++) {
    let x0 = -1, x1 = -1;
    for (let x = 0; x < width; x++, i++) {
      const p = pixels[i];
      if (p === 0) continue;
      if (x0 < 0) x0 = x;
      x1 = x;
      const r = p & 255, g = (p >> 8) & 255, b = (p >> 16) & 255;
      if (p !== last) {
        last = p;
        const key = ((((r >> drop) << bits) | (g >> drop)) << bits) | ((b >> drop) & mask);
        bin = slotOf[key];
        if (bin === 0) {
          slotsUsed[bins] = key;
          slotOf[key] = bin = ++bins;
          at = (bin - 1) * 4;
          totals[at] = totals[at + 1] = totals[at + 2] = totals[at + 3] = 0;
        }
        at = --bin * 4;
      }
      binOf[i] = bin;
      totals[at]++;
      totals[at + 1] += r;
      totals[at + 2] += g;
      totals[at + 3] += b;
    }
    if (x0 >= 0) {
      if (x0 < left) left = x0;
      if (x1 > right) right = x1;
      if (y < top) top = y;
      bottom = y;
    }
    if (bins > most) break;
  }
  for (let b = 0; b < bins; b++) slotOf[slotsUsed[b]] = 0;
  return bins > most ? null : { bins, left, right, top, bottom };
}

// ---------- palette ----------

// Repeatedly splits the group of colours with the most variation, then gives every
// colour its nearest palette entry.
function choosePalette(bins, maxColours) {
  const entryOf = new Uint8Array(bins);
  if (bins <= maxColours) {
    const palette = new Uint8Array(bins * 3);
    for (let b = 0; b < bins; b++) {
      entryOf[b] = b;
      palette[b * 3] = Math.round(totals[b * 4 + 1] / totals[b * 4]);
      palette[b * 3 + 1] = Math.round(totals[b * 4 + 2] / totals[b * 4]);
      palette[b * 3 + 2] = Math.round(totals[b * 4 + 3] / totals[b * 4]);
    }
    return { palette, entryOf };
  }

  const r = new Float32Array(bins), g = new Float32Array(bins), b = new Float32Array(bins), weight = new Float32Array(bins);
  const order = new Uint32Array(bins);
  for (let i = 0; i < bins; i++) {
    order[i] = i;
    r[i] = totals[i * 4 + 1] / totals[i * 4];
    g[i] = totals[i * 4 + 2] / totals[i * 4];
    b[i] = totals[i * 4 + 3] / totals[i * 4];
    // Softened so a small but distinct object still gets colours of its own.
    weight[i] = Math.pow(totals[i * 4], 0.75);
  }

  const measure = (start, end) => {
    let n = 0, sr = 0, sg = 0, sb = 0, rr = 0, gg = 0, bb = 0;
    for (let k = start; k < end; k++) {
      const i = order[k], wt = weight[i], x = r[i], y = g[i], z = b[i];
      n += wt; sr += wt * x; sg += wt * y; sb += wt * z;
      rr += wt * x * x; gg += wt * y * y; bb += wt * z * z;
    }
    const vr = rr - (sr * sr) / n, vg = gg - (sg * sg) / n, vb = bb - (sb * sb) / n;
    const spread = Math.max(vr, vg, vb);
    const axis = spread === vg ? g : spread === vr ? r : b;
    const middle = (axis === g ? sg : axis === r ? sr : sb) / n;
    return { start, end, spread: end - start > 1 ? vr + vg + vb : 0, axis, middle };
  };

  const boxes = [measure(0, bins)];
  while (boxes.length < maxColours) {
    let worst = 0;
    for (let i = 1; i < boxes.length; i++) if (boxes[i].spread > boxes[worst].spread) worst = i;
    const { start, end, spread, axis, middle } = boxes[worst];
    if (spread <= 0.01) break;
    let lo = start, hi = end - 1;
    while (lo <= hi) {
      if (axis[order[lo]] <= middle) lo++;
      else { const t = order[lo]; order[lo] = order[hi]; order[hi--] = t; }
    }
    if (lo === start || lo === end) { boxes[worst].spread = 0; continue; }
    boxes[worst] = measure(start, lo);
    boxes.push(measure(lo, end));
  }

  // Sorted by green, so the nearest entry can be found by searching outwards.
  const size = boxes.length;
  const centres = boxes.map(({ start, end }) => {
    let n = 0, x = 0, y = 0, z = 0;
    for (let k = start; k < end; k++) { const i = order[k]; n += totals[i * 4]; x += totals[i * 4 + 1]; y += totals[i * 4 + 2]; z += totals[i * 4 + 3]; }
    return [x / n, y / n, z / n];
  }).sort((p, q) => p[1] - q[1]);
  const cr = Float32Array.from(centres, (c) => c[0]);
  const cg = Float32Array.from(centres, (c) => c[1]);
  const cb = Float32Array.from(centres, (c) => c[2]);
  const startAt = new Uint8Array(256);
  for (let v = 0, e = 0; v < 256; v++) { while (e < size - 1 && cg[e] < v) e++; startAt[v] = e; }

  const sums = new Float64Array(size * 4);
  for (let i = 0; i < bins; i++) {
    const x = r[i], y = g[i], z = b[i];
    let best = Infinity, pick = 0;
    const from = startAt[y | 0];
    for (let e = from; e < size; e++) {
      const dy = cg[e] - y;
      if (dy > 0 && dy * dy >= best) break;
      const dx = cr[e] - x, dz = cb[e] - z, d = dx * dx + dy * dy + dz * dz;
      if (d < best) { best = d; pick = e; }
    }
    for (let e = from - 1; e >= 0; e--) {
      const dy = cg[e] - y;
      if (dy * dy >= best) break;
      const dx = cr[e] - x, dz = cb[e] - z, d = dx * dx + dy * dy + dz * dz;
      if (d < best) { best = d; pick = e; }
    }
    entryOf[i] = pick;
    sums[pick * 4] += totals[i * 4];
    sums[pick * 4 + 1] += totals[i * 4 + 1];
    sums[pick * 4 + 2] += totals[i * 4 + 2];
    sums[pick * 4 + 3] += totals[i * 4 + 3];
  }

  const palette = new Uint8Array(size * 3);
  for (let e = 0; e < size; e++) {
    const n = sums[e * 4];
    palette[e * 3] = Math.round(n ? sums[e * 4 + 1] / n : cr[e]);
    palette[e * 3 + 1] = Math.round(n ? sums[e * 4 + 2] / n : cg[e]);
    palette[e * 3 + 2] = Math.round(n ? sums[e * 4 + 3] / n : cb[e]);
  }
  return { palette, entryOf };
}

// ---------- LZW, the compression GIF uses ----------

const next = new Uint16Array(4096 * 256);    // (code, following pixel) -> longer code
const touched = new Uint32Array(4096);

function compress(length, bits, at) {
  output[at++] = bits;
  const clear = 1 << bits;
  let size = bits + 1, code = clear + 2, dirty = 0;
  let buffer = 0, held = 0, block = at++;    // each block starts with its length

  const emit = (value) => {
    buffer |= value << held;
    held += size;
    while (held >= 8) {
      output[at++] = buffer & 255;
      buffer >>>= 8;
      held -= 8;
      if (at - block === 256) { output[block] = 255; block = at++; }
    }
  };

  emit(clear);
  let prefix = indexes[0];
  for (let i = 1; i < length; i++) {
    const pixel = indexes[i];
    const slot = (prefix << 8) | pixel;
    const longer = next[slot];
    if (longer !== 0) { prefix = longer; continue; }
    emit(prefix);
    prefix = pixel;
    if (code < 4096) {
      next[slot] = code;
      touched[dirty++] = slot;
      if (code === 1 << size && size < 12) size++;
      code++;
    } else {
      emit(clear);
      while (dirty) next[touched[--dirty]] = 0;
      size = bits + 1;
      code = clear + 2;
    }
  }
  emit(prefix);
  if (code === 1 << size && size < 12) size++;
  emit(clear + 1);
  if (held > 0) output[at++] = buffer & 255;
  while (dirty) next[touched[--dirty]] = 0;

  output[block] = at - block - 1;
  if (at - block > 1) output[at++] = 0;      // an empty last block already ends the data
  return at;
}
