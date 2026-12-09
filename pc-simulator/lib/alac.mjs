// ALAC (Apple Lossless) decoding, for AirPlay (lib/airplay.mjs): each packet becomes 16-bit samples, channels interleaved.
// It follows the steps of Apple's open-source ALAC decoder (Apache License 2.0; see NOTICE in the APK): adaptive
// Golomb codes, the adaptive predictor, and stereo un-mixing. Its 32-bit arithmetic is kept exactly (Math.imul, >>> 0,
// Int16Array coefficients), because the predictor feeds on its own output and one wrong bit spreads.
const QBSHIFT = 9, QB = 1 << QBSHIFT, MMULSHIFT = 2, MDENSHIFT = QBSHIFT - MMULSHIFT - 1, MOFF = 1 << (MDENSHIFT - 2), BITOFF = 24;
const MAX_PREFIX = 9, ID_SCE = 0, ID_CPE = 1, ID_DSE = 4, ID_FIL = 6, ID_END = 7;

/** The decoder's settings, from AirPlay's fmtp line ("96 352 0 16 40 10 14 2 255 0 0 44100") or an ALAC cookie. */
export function alacConfig(source) {
  if (typeof source === 'string') {
    const [, frameLength, , bitDepth, pb, mb, kb, channels, maxRun, , , sampleRate] = source.trim().split(/\s+/).map(Number);
    return { frameLength, bitDepth, pb, mb, kb, channels, maxRun, sampleRate };
  }
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  return { frameLength: view.getUint32(0), bitDepth: source[5], pb: source[6], mb: source[7], kb: source[8], channels: source[9], maxRun: view.getUint16(10), sampleRate: view.getUint32(20) };
}

/** The n bits (up to 32) at bit position pos, as an unsigned number. The buffer has 8 spare bytes at its end. */
function bitsAt(buf, pos, n) {
  if (n === 0) return 0;
  const byte = pos >>> 3, off = pos & 7;
  const hi = ((buf[byte] << 24) | (buf[byte + 1] << 16) | (buf[byte + 2] << 8) | buf[byte + 3]) >>> 0;
  const word = off ? ((hi << off) | (buf[byte + 4] >>> (8 - off))) >>> 0 : hi;
  return n === 32 ? word : word >>> (32 - n);
}

class Bits {
  constructor(packet) { this.buf = new Uint8Array(packet.length + 8); this.buf.set(packet); this.pos = 0; this.end = packet.length * 8; }
  read(n) { const value = bitsAt(this.buf, this.pos, n); this.pos += n; return value; }
  signed(n) { const value = this.read(n); return (value << (32 - n)) >> (32 - n); }
}

// One residual: a prefix of ones, then k bits (or an escape to the raw value after 9 ones).
function get32(bits, m, k, maxBits) {
  const stream = bitsAt(bits.buf, bits.pos, 32);
  let result = Math.clz32(~stream >>> 0);
  if (result >= MAX_PREFIX) { result = bitsAt(bits.buf, bits.pos + MAX_PREFIX, maxBits); bits.pos += MAX_PREFIX + maxBits; return result; }
  bits.pos += result + 1;
  if (k !== 1) {
    const v = ((stream << (result + 1)) >>> 0) >>> (32 - k);
    bits.pos += k - 1;
    result *= m;
    if (v >= 2) { result += v - 1; bits.pos += 1; }
  }
  return result;
}
// The length of a run of zeros.
function get16(bits, m, k) {
  const stream = bitsAt(bits.buf, bits.pos, 32);
  const pre = Math.clz32(~stream >>> 0);
  if (pre >= MAX_PREFIX) { const result = bitsAt(bits.buf, bits.pos + MAX_PREFIX, 16); bits.pos += MAX_PREFIX + 16; return result; }
  bits.pos += pre + 1;
  const v = ((stream << (pre + 1)) >>> 0) >>> (32 - k);
  bits.pos += k;
  if (v < 2) { bits.pos -= 1; return pre * m; }
  return pre * m + v - 1;
}

/** Adaptive Golomb decoding of one channel's residuals into pc. */
function residuals(bits, pc, numSamples, chanBits, { mb0, pb, kb, maxRun }) {
  const wb = (1 << kb) - 1;
  let mb = mb0, zmode = 0, c = 0;
  while (c < numSamples) {
    if (bits.pos >= bits.end) throw new Error('ALAC packet ended early');
    let k = 31 - Math.clz32(((mb >>> QBSHIFT) + 3) >>> 0);
    k = Math.min(k, kb);
    const m = (1 << k) - 1;
    let n = get32(bits, m, k, chanBits);
    const nd = (n + zmode) >>> 0;
    pc[c++] = ((nd + 1) >>> 1) * (nd & 1 ? -1 : 1);
    mb = (Math.imul(pb, nd) + mb - ((Math.imul(pb, mb) >>> 0) >>> QBSHIFT)) >>> 0;
    if (n > 0xffff) mb = 0xffff;
    zmode = 0;
    if (((mb << MMULSHIFT) >>> 0) < QB && c < numSamples) {
      zmode = 1;
      k = Math.clz32(mb) - BITOFF + ((mb + MOFF) >>> MDENSHIFT);
      const mz = ((1 << k) - 1) & wb;
      n = get16(bits, mz, k);
      if (c + n > numSamples) throw new Error('ALAC zero run too long');
      for (let j = 0; j < n; j++) pc[c++] = 0;
      if (n >= 65535) zmode = 0;
      mb = 0;
    }
  }
  void maxRun;
}

const sign = (i) => (i > 0) - (i < 0);
/** The adaptive predictor: residuals (pc) back to samples (out). pc and out may be the same array when numActive is 31. */
function predict(pc, out, num, coefs, numActive, chanBits, denShift) {
  const shift = 32 - chanBits, denHalf = denShift ? 1 << (denShift - 1) : 0;
  out[0] = pc[0];
  if (numActive === 0) { if (pc !== out) for (let j = 1; j < num; j++) out[j] = pc[j]; return; }
  if (numActive === 31) {
    let prev = out[0];
    for (let j = 1; j < num; j++) { prev = ((pc[j] + prev) << shift) >> shift; out[j] = prev; }
    return;
  }
  for (let j = 1; j <= numActive; j++) out[j] = ((pc[j] + out[j - 1]) << shift) >> shift;
  const lim = numActive + 1;
  for (let j = lim; j < num; j++) {
    let sum = 0;
    const top = out[j - lim], last = j - 1;
    for (let k = 0; k < numActive; k++) sum = (sum + Math.imul(coefs[k], (out[last - k] - top) | 0)) | 0;
    let del = pc[j], del0 = del;
    const sg = sign(del);
    del = (del + top + ((sum + denHalf) >> denShift)) | 0;
    out[j] = (del << shift) >> shift;
    if (sg > 0) {
      for (let k = numActive - 1; k >= 0; k--) {
        const dd = (top - out[last - k]) | 0, sgn = sign(dd);
        coefs[k] -= sgn;
        del0 = (del0 - Math.imul(numActive - k, Math.imul(sgn, dd) >> denShift)) | 0;
        if (del0 <= 0) break;
      }
    } else if (sg < 0) {
      for (let k = numActive - 1; k >= 0; k--) {
        const dd = (top - out[last - k]) | 0, sgn = sign(dd);
        coefs[k] += sgn;
        del0 = (del0 - Math.imul(numActive - k, Math.imul(-sgn, dd) >> denShift)) | 0;
        if (del0 >= 0) break;
      }
    }
  }
}

/** A decoder: decode(packet) gives Int16Array samples, channels interleaved. Only 16-bit audio (what AirPlay sends). */
export function createAlac(config) {
  const { frameLength, bitDepth = 16, pb, mb, kb, channels = 2, maxRun = 255 } = config;
  if (bitDepth !== 16) throw new Error(`ALAC ${bitDepth}-bit is not supported`);
  const predictor = new Int32Array(frameLength), mixU = new Int32Array(frameLength), mixV = new Int32Array(frameLength);
  const coefsU = new Int16Array(32), coefsV = new Int16Array(32);

  // One channel's parameters, then (later) its residuals.
  const header = (bits, coefs) => {
    let byte = bits.read(8);
    const mode = byte >>> 4, denShift = byte & 15;
    byte = bits.read(8);
    const pbFactor = byte >>> 5, num = byte & 31;
    for (let i = 0; i < num; i++) coefs[i] = bits.signed(16);
    return { mode, denShift, pbFactor, num };
  };
  const channel = (bits, h, coefs, out, numSamples, chanBits) => {
    residuals(bits, predictor, numSamples, chanBits, { mb0: mb, pb: Math.floor((pb * h.pbFactor) / 4), kb, maxRun });
    if (h.mode !== 0) predict(predictor, predictor, numSamples, null, 31, chanBits, 0);
    predict(predictor, out, numSamples, coefs, h.num, chanBits, h.denShift);
  };

  return function decode(packet) {
    const bits = new Bits(packet);
    let output = null, index = 0, numSamples = frameLength;
    const take = (count) => { if (!output) { numSamples = count; output = new Int16Array(count * channels); } };
    while (index < channels) {
      const tag = bits.read(3);
      if (tag === ID_END) break;
      if (tag === ID_FIL) { let count = bits.read(4); if (count === 15) count += bits.read(8) - 1; bits.pos += count * 8; continue; }
      if (tag === ID_DSE) { bits.read(4); const align = bits.read(1); let count = bits.read(8); if (count === 255) count += bits.read(8); if (align) bits.pos = (bits.pos + 7) & ~7; bits.pos += count * 8; continue; }
      if (tag !== ID_SCE && tag !== ID_CPE) throw new Error(`ALAC element ${tag} is not supported`);
      const pair = tag === ID_CPE;
      bits.read(4); // element instance
      if (bits.read(12) !== 0) throw new Error('ALAC header is damaged');
      const flags = bits.read(4), partial = flags >>> 3, bytesShifted = (flags >>> 1) & 3, escape = flags & 1;
      if (bytesShifted) throw new Error('ALAC shifted samples are not supported at 16 bits');
      let count = numSamples;
      if (partial) count = (bits.read(16) * 65536) + bits.read(16);
      if (count > frameLength) throw new Error('ALAC frame too long');
      take(count);
      let mixBits = 0, mixRes = 0;
      if (!escape) {
        const chanBits = bitDepth + (pair ? 1 : 0);
        mixBits = bits.read(8); mixRes = bits.signed(8); // present for one channel too (and zero there)
        const hu = header(bits, coefsU), hv = pair ? header(bits, coefsV) : null;
        channel(bits, hu, coefsU, mixU, count, chanBits);
        if (pair) channel(bits, hv, coefsV, mixV, count, chanBits);
      } else {
        for (let i = 0; i < count; i++) { mixU[i] = bits.signed(bitDepth); if (pair) mixV[i] = bits.signed(bitDepth); }
      }
      if (pair) {
        for (let j = 0, o = index; j < count; j++, o += channels) {
          const u = mixU[j], v = mixV[j];
          const l = mixRes ? (u + v - (Math.imul(mixRes, v) >> mixBits)) | 0 : u;
          output[o] = l; output[o + 1] = mixRes ? l - v : v;
        }
        index += 2;
      } else {
        for (let j = 0, o = index; j < count; j++, o += channels) output[o] = mixU[j];
        index += 1;
      }
    }
    // A mono stream sent to a stereo receiver: the one channel goes to both sides.
    if (output && index === 1 && channels === 2) for (let o = 0; o < output.length; o += 2) output[o + 1] = output[o];
    return output || new Int16Array(0);
  };
}
