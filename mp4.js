// Minimal MP4 reader: just enough to list the H.264 frames in the short clips X makes from GIFs.
export function readMp4(buffer) {
  const view = new DataView(buffer);
  const u32 = (at) => view.getUint32(at);
  const name = (at) => String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));

  function boxes(start, end) {
    const found = {};
    for (let at = start; at + 8 <= end;) {
      let size = u32(at);
      let head = 8;
      if (size === 1) { size = Number(view.getBigUint64(at + 8)); head = 16; }
      if (size === 0) size = end - at;
      if (size < head) break;
      (found[name(at + 4)] ??= []).push({ start: at + head, end: Math.min(at + size, end) });
      at += size;
    }
    return found;
  }
  const one = (parent, type) => {
    const box = parent[type]?.[0];
    if (!box) throw new Error(`no ${type} box`);
    return box;
  };
  const inside = (box) => boxes(box.start, box.end);

  const moov = inside(one(boxes(0, buffer.byteLength), 'moov'));
  for (const trak of moov.trak || []) {
    const mdia = inside(one(inside(trak), 'mdia'));
    if (name(one(mdia, 'hdlr').start + 8) !== 'vide') continue;

    const mdhd = one(mdia, 'mdhd').start;
    const timescale = u32(mdhd + (view.getUint8(mdhd) === 1 ? 20 : 12));
    const stbl = inside(one(inside(one(mdia, 'minf')), 'stbl'));

    const entry = one(stbl, 'stsd').start + 8;
    const type = name(entry + 4);
    if (type !== 'avc1' && type !== 'avc3') throw new Error(`unsupported codec ${type}`);
    const width = view.getUint16(entry + 32);
    const height = view.getUint16(entry + 34);
    const avcC = one(boxes(entry + 86, entry + u32(entry)), 'avcC');
    const description = new Uint8Array(buffer, avcC.start, avcC.end - avcC.start);
    const codec = 'avc1.' + [...description.subarray(1, 4)].map((b) => b.toString(16).padStart(2, '0')).join('');

    // Frame sizes
    const stsz = one(stbl, 'stsz').start;
    const fixed = u32(stsz + 4);
    const count = u32(stsz + 8);
    if (!count) throw new Error('no frames');
    const samples = Array.from({ length: count }, (_, i) => ({ size: fixed || u32(stsz + 12 + i * 4), key: true }));

    // Where each frame sits in the file
    const big = !stbl.stco;
    const stco = one(stbl, big ? 'co64' : 'stco').start;
    const chunks = u32(stco + 4);
    const stsc = one(stbl, 'stsc').start;
    const runs = u32(stsc + 4);
    let s = 0;
    for (let c = 0, r = 0; c < chunks && s < count; c++) {
      while (r + 1 < runs && c + 1 >= u32(stsc + 8 + (r + 1) * 12)) r++;
      let offset = big ? Number(view.getBigUint64(stco + 8 + c * 8)) : u32(stco + 8 + c * 4);
      for (let k = u32(stsc + 12 + r * 12); k > 0 && s < count; k--, s++) {
        samples[s].offset = offset;
        offset += samples[s].size;
      }
    }

    // When each frame is shown
    const stts = one(stbl, 'stts').start;
    let time = 0;
    s = 0;
    for (let i = 0; i < u32(stts + 4); i++) {
      const delta = u32(stts + 12 + i * 8);
      for (let k = u32(stts + 8 + i * 8); k > 0 && s < count; k--, s++) {
        samples[s].time = time;
        samples[s].duration = delta;
        time += delta;
      }
    }
    if (stbl.ctts) {
      const ctts = stbl.ctts[0].start;
      s = 0;
      for (let i = 0; i < u32(ctts + 4); i++) {
        const shift = view.getInt32(ctts + 12 + i * 8);
        for (let k = u32(ctts + 8 + i * 8); k > 0 && s < count; k--, s++) samples[s].time += shift;
      }
    }
    if (stbl.stss) {
      for (const sample of samples) sample.key = false;
      const stss = stbl.stss[0].start;
      for (let i = 0; i < u32(stss + 4); i++) samples[u32(stss + 8 + i * 4) - 1].key = true;
    }
    return { codec, description, width, height, timescale, samples, colourTagged: hasColourTags(description) };
  }
  throw new Error('no video track');
}

// Does the H.264 header say which colour standard was used? X's GIF clips don't.
function hasColourTags(avcC) {
  const length = (avcC[6] << 8) | avcC[7];
  const raw = avcC.subarray(9, 8 + length);
  const bytes = [];
  for (let i = 0, zeros = 0; i < raw.length; i++) {
    if (zeros >= 2 && raw[i] === 3) { zeros = 0; continue; }
    zeros = raw[i] === 0 ? zeros + 1 : 0;
    bytes.push(raw[i]);
  }
  let at = 0;
  const bit = () => {
    if (at >= bytes.length * 8) throw new Error('header ended early');
    const value = (bytes[at >> 3] >> (7 - (at & 7))) & 1;
    at++;
    return value;
  };
  const bits = (n) => { let v = 0; while (n--) v = v * 2 + bit(); return v; };
  const golomb = () => { let n = 0; while (!bit()) n++; return 2 ** n - 1 + bits(n); };

  try {
    const profile = bits(8);
    bits(16);
    golomb();
    if ([100, 110, 122, 244, 44, 83, 86, 118, 128].includes(profile)) {
      if (golomb() === 3) bit();
      golomb(); golomb(); bit();
      if (bit()) return true; // custom scaling lists: leave the colours to the decoder
    }
    golomb();
    const order = golomb();
    if (order === 0) golomb();
    else if (order === 1) { bit(); golomb(); golomb(); for (let n = golomb(); n > 0; n--) golomb(); }
    golomb(); bit(); golomb(); golomb();
    if (!bit()) bit();
    bit();
    if (bit()) { golomb(); golomb(); golomb(); golomb(); }
    if (!bit()) return false;
    if (bit() && bits(8) === 255) bits(32);
    if (bit()) bit();
    if (!bit()) return false;
    bits(4);
    return bit() === 1;
  } catch {
    return true;
  }
}
