// A small QR Code encoder (ISO/IEC 18004) for the Spot's browser panel: byte mode, versions 1–10, enough for
// any LAN address with a pairing code. Returns rows of '0'/'1', the same shape as the shell's QR_MATRIX.
const LEVELS = { L: [0, 1], M: [1, 0], Q: [2, 3], H: [3, 2] }; // [table row, format bits]
const ECC_PER_BLOCK = [
  [7, 10, 15, 20, 26, 18, 20, 24, 30, 18], [10, 16, 26, 18, 24, 16, 18, 22, 22, 26],
  [13, 22, 18, 26, 18, 24, 18, 22, 20, 24], [17, 28, 22, 16, 22, 28, 26, 26, 24, 28],
];
const BLOCKS = [[1, 1, 1, 1, 1, 2, 2, 2, 2, 4], [1, 1, 1, 2, 2, 4, 4, 4, 5, 5], [1, 1, 2, 2, 4, 4, 6, 6, 8, 8], [1, 1, 2, 4, 4, 4, 5, 6, 8, 8]];
const MAX_VERSION = 10;

function rawModules(version) {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const align = Math.floor(version / 7) + 2;
    result -= (25 * align - 10) * align - 55;
    if (version >= 7) result -= 36;
  }
  return result;
}
const dataCodewords = (version, row) => Math.floor(rawModules(version) / 8) - ECC_PER_BLOCK[row][version - 1] * BLOCKS[row][version - 1];

function multiply(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; }
  return z;
}
function divisor(degree) {
  const result = new Array(degree - 1).fill(0).concat([1]);
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) { result[j] = multiply(result[j], root); if (j + 1 < result.length) result[j] ^= result[j + 1]; }
    root = multiply(root, 2);
  }
  return result;
}
function remainder(data, div) {
  const result = div.map(() => 0);
  for (const byte of data) {
    const factor = byte ^ result.shift(); result.push(0);
    div.forEach((coefficient, i) => { result[i] ^= multiply(coefficient, factor); });
  }
  return result;
}
function interleave(data, version, row) {
  const count = BLOCKS[row][version - 1], eccLength = ECC_PER_BLOCK[row][version - 1], raw = Math.floor(rawModules(version) / 8);
  const short = count - raw % count, shortLength = Math.floor(raw / count), div = divisor(eccLength), blocks = [];
  for (let i = 0, k = 0; i < count; i++) {
    const block = data.slice(k, k + shortLength - eccLength + (i < short ? 0 : 1)); k += block.length;
    const ecc = remainder(block, div);
    if (i < short) block.push(0);
    blocks.push(block.concat(ecc));
  }
  const result = [];
  for (let i = 0; i < blocks[0].length; i++) blocks.forEach((block, j) => { if (i !== shortLength - eccLength || j >= short) result.push(block[i]); });
  return result;
}

export const alignmentPositions = (version) => {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2, size = version * 4 + 17, step = Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2, result = [6];
  for (let position = size - 7; result.length < count; position -= step) result.splice(1, 0, position);
  return result;
};

/** The function patterns of a version: modules[y][x] values and which modules they reserve. */
export function functionPatterns(version) {
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const reserved = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, dark) => { modules[y][x] = dark; reserved[y][x] = true; };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy, distance = Math.max(Math.abs(dx), Math.abs(dy));
      if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, distance !== 2 && distance !== 4);
    }
  }
  const align = alignmentPositions(version), last = align.length - 1;
  align.forEach((ax, i) => align.forEach((ay, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  formatBits(set, size, 0, 0);
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) !== 0, a = size - 11 + (i % 3), b = Math.floor(i / 3);
      set(a, b, dark); set(b, a, dark);
    }
  }
  return { size, modules, reserved };
}

function formatBits(set, size, levelBits, mask) {
  const data = (levelBits << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const bits = ((data << 10) | rem) ^ 0x5412, bit = (i) => ((bits >>> i) & 1) !== 0;
  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
  set(8, size - 8, true);
}

export const MASKS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** Visits the data modules in placement order: the two-column zigzag from the bottom right, skipping the timing column. */
export function placementOrder(size, reserved, visit) {
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vertical = 0; vertical < size; vertical++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - vertical : vertical;
      if (!reserved[y][x]) visit(x, y);
    }
  }
}

function penalty(modules, size) {
  let score = 0;
  const lines = (get) => {
    for (let a = 0; a < size; a++) {
      let color = false, run = 0; const history = [0, 0, 0, 0, 0, 0, 0];
      const add = (length) => { if (history[0] === 0) length += size; history.pop(); history.unshift(length); };
      const patterns = () => {
        const n = history[1], core = n > 0 && history[2] === n && history[3] === n * 3 && history[4] === n && history[5] === n;
        return (core && history[0] >= n * 4 && history[6] >= n ? 1 : 0) + (core && history[6] >= n * 4 && history[0] >= n ? 1 : 0);
      };
      for (let b = 0; b < size; b++) {
        if (get(a, b) === color) { run++; if (run === 5) score += 3; else if (run > 5) score++; }
        else { add(run); if (!color) score += patterns() * 40; color = get(a, b); run = 1; }
      }
      if (color) { add(run); run = 0; }
      run += size; add(run); score += patterns() * 40;
    }
  };
  lines((y, x) => modules[y][x]); lines((x, y) => modules[y][x]);
  let dark = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (modules[y][x]) dark++;
    if (x < size - 1 && y < size - 1) { const c = modules[y][x]; if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) score += 3; }
  }
  const total = size * size;
  return score + (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
}

/**
 * Encodes text (UTF-8, byte mode). level is the minimum error correction (raised when it fits for free);
 * mask -1 picks the lowest-penalty mask.
 */
export function qrMatrix(text, { level = 'M', mask = -1, boost = true } = {}) {
  const bytes = [...new TextEncoder().encode(String(text))];
  let version = 1, row = LEVELS[level]?.[0];
  if (row === undefined) throw new Error(`Unknown error correction level ${level}.`);
  const needed = (v) => 4 + (v < 10 ? 8 : 16) + bytes.length * 8;
  while (version <= MAX_VERSION && needed(version) > dataCodewords(version, row) * 8) version++;
  if (version > MAX_VERSION) throw new Error('Text is too long for the QR panel.');
  let name = level;
  if (boost) for (const next of ['M', 'Q', 'H']) if (LEVELS[next][0] > row && needed(version) <= dataCodewords(version, LEVELS[next][0]) * 8) { row = LEVELS[next][0]; name = next; }
  const capacity = dataCodewords(version, row) * 8, bits = [];
  const push = (value, length) => { for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  push(4, 4); push(bytes.length, version < 10 ? 8 : 16); bytes.forEach((byte) => push(byte, 8));
  push(0, Math.min(4, capacity - bits.length)); push(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) push(pad, 8);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((byte, bit) => (byte << 1) | bit, 0));
  const codewords = interleave(data, version, row);
  const { size, modules, reserved } = functionPatterns(version);
  let index = 0;
  placementOrder(size, reserved, (x, y) => { modules[y][x] = index < codewords.length * 8 && ((codewords[index >>> 3] >>> (7 - (index & 7))) & 1) === 1; index++; });
  const apply = (m) => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!reserved[y][x] && MASKS[m](x, y)) modules[y][x] = !modules[y][x]; };
  const setFormat = (m) => formatBits((x, y, dark) => { modules[y][x] = dark; }, size, LEVELS[name][1], m);
  let chosen = mask;
  if (chosen < 0) {
    let best = Infinity;
    for (let m = 0; m < 8; m++) {
      apply(m); setFormat(m);
      const score = penalty(modules, size);
      if (score < best) { best = score; chosen = m; }
      apply(m);
    }
  }
  apply(chosen); setFormat(chosen);
  return modules.map((line) => line.map((dark) => (dark ? '1' : '0')).join(''));
}
