// A FLAC decoder, for Snapcast (lib/snapcast.mjs), whose servers send FLAC unless told otherwise. It takes the stream's
// header ("fLaC" and its metadata, which Snapcast sends once) and then whole frames, and gives 16-bit samples,
// interleaved. All of FLAC's frame kinds are here: constant, verbatim, fixed and LPC subframes, Rice residuals with
// escapes, wasted bits, and the left/side, side/right and mid/side channel pairs. 8 to 32-bit sources come out as 16-bit.

class Bits {
  constructor(bytes, at = 0) { this.bytes = bytes; this.pos = at * 8; }
  get byte() { return this.pos >> 3; }
  need(n) { if (this.pos + n > this.bytes.length * 8) throw new RangeError('frame runs past the data'); }
  read(n) {
    if (n === 0) return 0;
    this.need(n);
    let value = 0;
    while (n > 0) {
      const at = this.pos >> 3, used = this.pos & 7, take = Math.min(8 - used, n);
      const part = (this.bytes[at] >> (8 - used - take)) & ((1 << take) - 1);
      value = value * (1 << take) + part;
      this.pos += take; n -= take;
    }
    return value;
  }
  signed(n) { const v = this.read(n); return n && v >= 2 ** (n - 1) ? v - 2 ** n : v; }
  // Zeros up to the next one: the quotient of a Rice code.
  unary() {
    let count = 0;
    for (;;) {
      const at = this.pos >> 3;
      if (at >= this.bytes.length) throw new RangeError('frame runs past the data');
      const used = this.pos & 7, rest = (this.bytes[at] << used) & 0xff;
      if (rest) { const zeros = Math.clz32(rest) - 24; this.pos += zeros + 1; return count + zeros; }
      count += 8 - used; this.pos += 8 - used;
    }
  }
  align() { this.pos = (this.pos + 7) & ~7; }
}

const BLOCK = [0, 192, 576, 1152, 2304, 4608, -1, -2, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768];
const RATE = [0, 88200, 176400, 192000, 8000, 16000, 22050, 24000, 32000, 44100, 48000, 96000, -1, -2, -3, 0];
const SIZE = [0, 8, 12, 0, 16, 20, 24, 32];

/** The stream's facts from its header: { rate, channels, bits, blockMax }. Throws if it is not a FLAC header. */
export function flacInfo(header) {
  const bytes = header instanceof Uint8Array ? header : new Uint8Array(header);
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== 'fLaC') throw new Error('not a FLAC header');
  const bits = new Bits(bytes, 4);
  bits.read(1); const type = bits.read(7); bits.read(24);
  if (type !== 0) throw new Error('FLAC header without its stream info');
  bits.read(16); const blockMax = bits.read(16); bits.read(24); bits.read(24);
  const rate = bits.read(20), channels = bits.read(3) + 1, depth = bits.read(5) + 1;
  return { rate, channels, bits: depth, blockMax };
}

function residual(bits, out, order, size) {
  const method = bits.read(2);
  if (method > 1) throw new Error('unknown residual coding');
  const paramBits = method ? 5 : 4, escape = method ? 31 : 15;
  const partitionOrder = bits.read(4), partitions = 1 << partitionOrder;
  let at = order;
  for (let p = 0; p < partitions; p++) {
    const count = (size >> partitionOrder) - (p === 0 ? order : 0);
    if (count < 0) throw new Error('bad residual partition');
    const param = bits.read(paramBits);
    if (param === escape) {
      const raw = bits.read(5);
      for (let i = 0; i < count; i++) out[at++] = bits.signed(raw);
    } else {
      for (let i = 0; i < count; i++) {
        const v = bits.unary() * (2 ** param) + bits.read(param);
        out[at++] = v % 2 ? -(v + 1) / 2 : v / 2;
      }
    }
  }
}

function subframe(bits, size, depth) {
  if (bits.read(1)) throw new Error('bad subframe');
  const type = bits.read(6);
  let wasted = 0;
  if (bits.read(1)) wasted = bits.unary() + 1;
  const width = depth - wasted, out = new Float64Array(size);
  if (type === 0) { const v = bits.signed(width); out.fill(v); }
  else if (type === 1) { for (let i = 0; i < size; i++) out[i] = bits.signed(width); }
  else if (type >= 8 && type <= 12) {
    const order = type - 8;
    for (let i = 0; i < order; i++) out[i] = bits.signed(width);
    residual(bits, out, order, size);
    if (order === 1) for (let i = 1; i < size; i++) out[i] += out[i - 1];
    else if (order === 2) for (let i = 2; i < size; i++) out[i] += 2 * out[i - 1] - out[i - 2];
    else if (order === 3) for (let i = 3; i < size; i++) out[i] += 3 * out[i - 1] - 3 * out[i - 2] + out[i - 3];
    else if (order === 4) for (let i = 4; i < size; i++) out[i] += 4 * out[i - 1] - 6 * out[i - 2] + 4 * out[i - 3] - out[i - 4];
  } else if (type >= 32) {
    const order = type - 31;
    for (let i = 0; i < order; i++) out[i] = bits.signed(width);
    const precision = bits.read(4) + 1;
    if (precision === 16) throw new Error('bad LPC precision');
    const shift = bits.signed(5), scale = 2 ** Math.max(0, shift), coefs = new Float64Array(order);
    for (let j = 0; j < order; j++) coefs[j] = bits.signed(precision);
    residual(bits, out, order, size);
    for (let i = order; i < size; i++) {
      let sum = 0;
      for (let j = 0; j < order; j++) sum += coefs[j] * out[i - 1 - j];
      out[i] += Math.floor(sum / scale);
    }
  } else throw new Error(`unknown subframe kind ${type}`);
  if (wasted) for (let i = 0; i < size; i++) out[i] *= 2 ** wasted;
  return out;
}

/**
 * decodeFrame(bytes, at, info) decodes the frame starting at byte at: { samples: Int16Array (interleaved), frames,
 * channels, rate, end } where end is the byte after it. Throws RangeError when the frame is not all there yet.
 */
export function decodeFrame(bytes, at, info) {
  const bits = new Bits(bytes, at);
  const sync = bits.read(15);
  if (sync !== 0x7ffc) throw new Error('lost the FLAC frame sync');
  bits.read(1);
  const blockCode = bits.read(4), rateCode = bits.read(4), assignment = bits.read(4), sizeCode = bits.read(3);
  bits.read(1);
  // The frame or sample number, UTF-8 style.
  const first = bits.read(8);
  let extra = 0;
  for (let mask = 0x80; first & mask && mask > 1; mask >>= 1) extra++;
  for (let i = 1; i < extra; i++) bits.read(8);
  let size = BLOCK[blockCode];
  if (size === -1) size = bits.read(8) + 1; else if (size === -2) size = bits.read(16) + 1;
  let rate = RATE[rateCode];
  if (rate === -1) rate = bits.read(8) * 1000; else if (rate === -2) rate = bits.read(16); else if (rate === -3) rate = bits.read(16) * 10;
  if (!rate) rate = info.rate;
  const depth = SIZE[sizeCode] || info.bits;
  bits.read(8); // CRC-8 of the header
  if (!size) throw new Error('bad FLAC block size');
  const channels = assignment < 8 ? assignment + 1 : 2;
  if (assignment > 10) throw new Error('bad FLAC channel assignment');
  const chans = [];
  for (let c = 0; c < channels; c++) {
    const side = (assignment === 8 && c === 1) || (assignment === 9 && c === 0) || (assignment === 10 && c === 1);
    chans.push(subframe(bits, size, depth + (side ? 1 : 0)));
  }
  bits.align(); bits.read(16); // CRC-16 of the frame
  if (assignment === 8) for (let i = 0; i < size; i++) chans[1][i] = chans[0][i] - chans[1][i];
  else if (assignment === 9) for (let i = 0; i < size; i++) chans[0][i] += chans[1][i];
  else if (assignment === 10) for (let i = 0; i < size; i++) {
    // mid = (mid << 1) | (side & 1); left = (mid + side) >> 1; right = (mid - side) >> 1 (both sums are even).
    const side = chans[1][i], mid = chans[0][i] * 2 + (Math.abs(side) % 2);
    chans[0][i] = (mid + side) / 2; chans[1][i] = (mid - side) / 2;
  }
  const samples = new Int16Array(size * channels), down = 2 ** Math.max(0, depth - 16), up = 2 ** Math.max(0, 16 - depth);
  for (let c = 0; c < channels; c++) {
    const from = chans[c];
    for (let i = 0; i < size; i++) samples[i * channels + c] = depth > 16 ? Math.floor(from[i] / down) : from[i] * up;
  }
  return { samples, frames: size, channels, rate, end: bits.byte };
}

/**
 * createFlacDecoder(header) for a stream: decode(chunk) takes the next bytes (whole frames, or pieces of them: a
 * piece is kept until the rest comes) and gives { samples, frames, channels, rate } for what could be decoded.
 */
export function createFlacDecoder(header) {
  const info = flacInfo(header);
  let carry = new Uint8Array(0);
  return {
    info,
    decode(chunk) {
      const data = carry.length ? Buffer.concat([carry, chunk]) : (chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk));
      const parts = [];
      let at = 0, frames = 0, channels = info.channels, rate = info.rate;
      while (at < data.length) {
        try {
          const frame = decodeFrame(data, at, info);
          parts.push(frame.samples); frames += frame.frames; channels = frame.channels; rate = frame.rate; at = frame.end;
        } catch (error) {
          if (error instanceof RangeError) break;
          // Lost: look for the next frame start (0xFFF8 or 0xFFF9).
          let next = at + 1;
          while (next + 1 < data.length && !(data[next] === 0xff && (data[next + 1] & 0xfe) === 0xf8)) next++;
          at = next + 1 < data.length ? next : data.length;
        }
      }
      carry = data.slice(at);
      if (carry.length > 1 << 20) carry = new Uint8Array(0);
      const samples = new Int16Array(frames * channels);
      let put = 0;
      for (const part of parts) { samples.set(part, put); put += part.length; }
      return { samples, frames, channels, rate };
    },
    reset() { carry = new Uint8Array(0); },
  };
}
