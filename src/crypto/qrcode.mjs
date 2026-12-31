/**
 * Pure-JS ISO/IEC 18004 QR Code encoder (Byte mode, versions 1–40, ECC L & M).
 * Zero external dependencies. Optimized for WireGuard config QR rendering.
 */

const ECC_LEVEL_FORMAT_BITS = {
  L: 1, // 01
  M: 0, // 00
};

// Index 0 unused; indices 1..40 match QR version numbers.
const ECC_CODEWORDS_PER_BLOCK = {
  L: [
    -1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18,
    20, 24, 26, 30, 22, 24, 28, 30, 28, 28,
    28, 28, 30, 30, 26, 28, 30, 30, 30, 30,
    30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
  M: [
    -1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26,
    30, 22, 22, 24, 24, 28, 28, 26, 26, 26,
    26, 28, 28, 28, 28, 28, 28, 28, 28, 28,
    28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
  ],
};

const NUM_ERROR_CORRECTION_BLOCKS = {
  L: [
    -1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4,
    4, 4, 4, 4, 6, 6, 6, 6, 7, 8,
    8, 9, 9, 10, 12, 12, 12, 13, 14, 15,
    16, 17, 18, 19, 19, 20, 21, 22, 24, 25,
  ],
  M: [
    -1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5,
    5, 8, 9, 9, 10, 10, 11, 13, 14, 16,
    17, 17, 18, 20, 21, 23, 25, 26, 28, 29,
    31, 33, 35, 37, 38, 40, 43, 45, 47, 49,
  ],
};

const PENALTY_N1 = 3;
const PENALTY_N2 = 3;
const PENALTY_N3 = 40;
const PENALTY_N4 = 10;

export class QrCapacityError extends Error {
  constructor(message, byteLength, maxBytes, ecc) {
    super(message);
    this.name = 'QrCapacityError';
    this.byteLength = byteLength;
    this.maxBytes = maxBytes;
    this.ecc = ecc;
  }
}

// ---------- GF(256) arithmetic with primitive polynomial 0x11d ----------

function gfMultiply(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}

function gfPow(base, exp) {
  let result = 1;
  let b = base;
  let e = exp;
  while (e > 0) {
    if (e & 1) result = gfMultiply(result, b);
    b = gfMultiply(b, b);
    e >>>= 1;
  }
  return result;
}

export function rsComputeDivisor(degree) {
  const result = new Uint8Array(degree);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMultiply(result[j], root);
      if (j + 1 < degree) {
        result[j] ^= result[j + 1];
      }
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}

export function rsComputeRemainder(data, divisor) {
  const result = new Uint8Array(divisor.length);
  for (const b of data) {
    const factor = b ^ result[0];
    result.copyWithin(0, 1);
    result[result.length - 1] = 0;
    for (let i = 0; i < divisor.length; i++) {
      result[i] ^= gfMultiply(divisor[i], factor);
    }
  }
  return result;
}

/**
 * Evaluate Reed-Solomon syndromes for a full codeword (data || ecc).
 * All returned syndromes are 0 if and only if the codeword is valid.
 */
export function gfVerifySyndromes(codeword, eccLen) {
  const syndromes = new Uint8Array(eccLen);
  for (let i = 0; i < eccLen; i++) {
    const root = gfPow(2, i);
    let sum = 0;
    for (const byte of codeword) {
      sum = gfMultiply(sum, root) ^ byte;
    }
    syndromes[i] = sum;
  }
  return syndromes;
}

// ---------- Bit buffer ----------

function appendBits(arr, value, length) {
  if (length < 0 || length > 31 || value >>> length !== 0) {
    throw new RangeError('Value out of range for appendBits');
  }
  for (let i = length - 1; i >= 0; i--) {
    arr.push((value >>> i) & 1);
  }
}

function getBit(value, index) {
  return ((value >>> index) & 1) !== 0;
}

// ---------- QR metadata helpers ----------

function getNumRawDataModules(version) {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const numAlign = Math.floor(version / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (version >= 7) {
      result -= 36;
    }
  }
  return result;
}

export function getNumDataCodewords(version, ecc = 'L') {
  return (
    Math.floor(getNumRawDataModules(version) / 8) -
    ECC_CODEWORDS_PER_BLOCK[ecc][version] * NUM_ERROR_CORRECTION_BLOCKS[ecc][version]
  );
}

function getAlignmentPatternPositions(version) {
  if (version === 1) return [];
  const numAlign = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (numAlign * 2 - 2)) * 2;
  const result = [6];
  for (let pos = version * 4 + 10; result.length < numAlign; pos -= step) {
    result.splice(1, 0, pos);
  }
  return result;
}

function byteCharCountBits(version) {
  if (version <= 9) return 8;
  return 16;
}

export function getMaxByteCapacity(version, ecc = 'L') {
  const dataBits = getNumDataCodewords(version, ecc) * 8;
  const headerBits = 4 + byteCharCountBits(version);
  return Math.floor((dataBits - headerBits) / 8);
}

function selectVersion(byteLength, ecc) {
  for (let version = 1; version <= 40; version++) {
    if (byteLength <= getMaxByteCapacity(version, ecc)) {
      return version;
    }
  }
  const maxBytes = getMaxByteCapacity(40, ecc);
  throw new QrCapacityError(
    `Data (${byteLength} bytes) exceeds QR ECC-${ecc} capacity (${maxBytes} bytes).`,
    byteLength,
    maxBytes,
    ecc
  );
}

// ---------- Data encoding & interleaving ----------

export function buildDataCodewords(bytes, version, ecc = 'L') {
  const dataCapacityBits = getNumDataCodewords(version, ecc) * 8;
  const bits = [];

  // Byte mode indicator = 0100
  appendBits(bits, 0b0100, 4);
  appendBits(bits, bytes.length, byteCharCountBits(version));
  for (const b of bytes) {
    appendBits(bits, b, 8);
  }

  // Terminator (up to 4 zero bits)
  appendBits(bits, 0, Math.min(4, dataCapacityBits - bits.length));
  // Byte-align
  appendBits(bits, 0, (8 - (bits.length % 8)) % 8);

  // Pad bytes alternating 0xEC, 0x11
  for (let padByte = 0xec; bits.length < dataCapacityBits; padByte ^= 0xec ^ 0x11) {
    appendBits(bits, padByte, 8);
  }

  const codewords = new Uint8Array(bits.length / 8);
  for (let i = 0; i < bits.length; i++) {
    codewords[i >>> 3] |= bits[i] << (7 - (i & 7));
  }
  return codewords;
}

export function splitAndAddEccBlocks(data, version, ecc = 'L') {
  const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[ecc][version];
  const blockEccLen = ECC_CODEWORDS_PER_BLOCK[ecc][version];
  const rawCodewords = Math.floor(getNumRawDataModules(version) / 8);
  const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
  const shortBlockLen = Math.floor(rawCodewords / numBlocks);

  const rsDiv = rsComputeDivisor(blockEccLen);
  const blocks = [];
  const eccBlocks = [];
  let offset = 0;

  for (let i = 0; i < numBlocks; i++) {
    const datLen = shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1);
    const dat = data.subarray(offset, offset + datLen);
    offset += datLen;
    const eccBytes = rsComputeRemainder(dat, rsDiv);
    blocks.push(dat);
    eccBlocks.push(eccBytes);
  }

  return { blocks, eccBlocks, blockEccLen, numShortBlocks, shortBlockLen, numBlocks };
}

function interleaveCodewords(data, version, ecc) {
  const { blocks, eccBlocks, blockEccLen, shortBlockLen, numBlocks } =
    splitAndAddEccBlocks(data, version, ecc);
  const rawCodewords = Math.floor(getNumRawDataModules(version) / 8);
  const maxDataLen = shortBlockLen - blockEccLen + 1;
  const result = new Uint8Array(rawCodewords);
  let idx = 0;

  for (let i = 0; i < maxDataLen; i++) {
    for (let j = 0; j < numBlocks; j++) {
      if (i < blocks[j].length) {
        result[idx++] = blocks[j][i];
      }
    }
  }
  for (let i = 0; i < blockEccLen; i++) {
    for (let j = 0; j < numBlocks; j++) {
      result[idx++] = eccBlocks[j][i];
    }
  }

  return result;
}

// ---------- Matrix construction & masking ----------

function createMatrix(size) {
  const modules = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunction = Array.from({ length: size }, () => new Uint8Array(size));
  return { modules, isFunction, size };
}

function setFunctionModule(mat, x, y, isDark) {
  mat.modules[y][x] = isDark ? 1 : 0;
  mat.isFunction[y][x] = 1;
}

function drawFinderPattern(mat, cx, cy) {
  const { size } = mat;
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      const xx = cx + dx;
      const yy = cy + dy;
      if (xx >= 0 && xx < size && yy >= 0 && yy < size) {
        setFunctionModule(mat, xx, yy, dist !== 2 && dist !== 4);
      }
    }
  }
}

function drawAlignmentPattern(mat, cx, cy) {
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      setFunctionModule(mat, cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }
}

function drawFormatBits(mat, ecc, mask) {
  const { size } = mat;
  const data = (ECC_LEVEL_FORMAT_BITS[ecc] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  const bits = ((data << 10) | rem) ^ 0x5412;

  for (let i = 0; i <= 5; i++) setFunctionModule(mat, 8, i, getBit(bits, i));
  setFunctionModule(mat, 8, 7, getBit(bits, 6));
  setFunctionModule(mat, 8, 8, getBit(bits, 7));
  setFunctionModule(mat, 7, 8, getBit(bits, 8));
  for (let i = 9; i < 15; i++) setFunctionModule(mat, 14 - i, 8, getBit(bits, i));

  for (let i = 0; i < 8; i++) setFunctionModule(mat, size - 1 - i, 8, getBit(bits, i));
  for (let i = 8; i < 15; i++) setFunctionModule(mat, 8, size - 15 + i, getBit(bits, i));
  setFunctionModule(mat, 8, size - 8, true);
}

function drawVersionBits(mat, version) {
  if (version < 7) return;
  const { size } = mat;
  let rem = version;
  for (let i = 0; i < 12; i++) {
    rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  }
  const bits = (version << 12) | rem;
  for (let i = 0; i < 18; i++) {
    const color = getBit(bits, i);
    const a = size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    setFunctionModule(mat, a, b, color);
    setFunctionModule(mat, b, a, color);
  }
}

function drawFunctionPatterns(mat, version, ecc) {
  const { size } = mat;
  // Timing patterns
  for (let i = 0; i < size; i++) {
    setFunctionModule(mat, 6, i, i % 2 === 0);
    setFunctionModule(mat, i, 6, i % 2 === 0);
  }
  // Finder patterns
  drawFinderPattern(mat, 3, 3);
  drawFinderPattern(mat, size - 4, 3);
  drawFinderPattern(mat, 3, size - 4);
  // Alignment patterns
  const alignPos = getAlignmentPatternPositions(version);
  const numAlign = alignPos.length;
  for (let i = 0; i < numAlign; i++) {
    for (let j = 0; j < numAlign; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === numAlign - 1) || (i === numAlign - 1 && j === 0)) {
        continue;
      }
      drawAlignmentPattern(mat, alignPos[i], alignPos[j]);
    }
  }
  // Reserve format info (drawn with dummy mask 0 first) and version info
  drawFormatBits(mat, ecc, 0);
  drawVersionBits(mat, version);
}

function drawCodewords(mat, codewords) {
  const { size, modules, isFunction } = mat;
  const totalBits = codewords.length * 8;
  let bitIdx = 0;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunction[y][x] && bitIdx < totalBits) {
          modules[y][x] = getBit(codewords[bitIdx >>> 3], 7 - (bitIdx & 7)) ? 1 : 0;
          bitIdx++;
        }
      }
    }
  }
}

function shouldInvert(mask, x, y) {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    case 7: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    default: throw new Error(`Invalid mask: ${mask}`);
  }
}

function applyMask(mat, mask) {
  const { size, modules, isFunction } = mat;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!isFunction[y][x] && shouldInvert(mask, x, y)) {
        modules[y][x] ^= 1;
      }
    }
  }
}

function finderPenaltyCountPatterns(runHistory, size) {
  const n = runHistory[1];
  const core =
    n > 0 &&
    runHistory[2] === n &&
    runHistory[3] === n * 3 &&
    runHistory[4] === n &&
    runHistory[5] === n;
  return (
    (core && runHistory[0] >= n * 4 && runHistory[6] >= n ? 1 : 0) +
    (core && runHistory[6] >= n * 4 && runHistory[0] >= n ? 1 : 0)
  );
  // size reserved for clarity with spec helper signature
}

function finderPenaltyTerminateAndCount(currentRunColor, currentRunLength, runHistory, size) {
  if (currentRunColor) {
    finderPenaltyAddHistory(currentRunLength, runHistory, size);
    currentRunLength = 0;
  }
  currentRunLength += size;
  finderPenaltyAddHistory(currentRunLength, runHistory, size);
  return finderPenaltyCountPatterns(runHistory, size);
}

function finderPenaltyAddHistory(currentRunLength, runHistory, size) {
  if (runHistory[0] === 0) currentRunLength += size;
  runHistory.pop();
  runHistory.unshift(currentRunLength);
}

function getPenaltyScore(mat) {
  const { size, modules } = mat;
  let result = 0;

  // Adjacent modules in row having same color, and finder-like patterns
  for (let y = 0; y < size; y++) {
    let runColor = 0;
    let runX = 0;
    const runHistory = [0, 0, 0, 0, 0, 0, 0];
    for (let x = 0; x < size; x++) {
      if (modules[y][x] === runColor) {
        runX++;
        if (runX === 5) result += PENALTY_N1;
        else if (runX > 5) result++;
      } else {
        finderPenaltyAddHistory(runX, runHistory, size);
        if (!runColor) result += finderPenaltyCountPatterns(runHistory, size) * PENALTY_N3;
        runColor = modules[y][x];
        runX = 1;
      }
    }
    result += finderPenaltyTerminateAndCount(runColor, runX, runHistory, size) * PENALTY_N3;
  }

  // Adjacent modules in column having same color, and finder-like patterns
  for (let x = 0; x < size; x++) {
    let runColor = 0;
    let runY = 0;
    const runHistory = [0, 0, 0, 0, 0, 0, 0];
    for (let y = 0; y < size; y++) {
      if (modules[y][x] === runColor) {
        runY++;
        if (runY === 5) result += PENALTY_N1;
        else if (runY > 5) result++;
      } else {
        finderPenaltyAddHistory(runY, runHistory, size);
        if (!runColor) result += finderPenaltyCountPatterns(runHistory, size) * PENALTY_N3;
        runColor = modules[y][x];
        runY = 1;
      }
    }
    result += finderPenaltyTerminateAndCount(runColor, runY, runHistory, size) * PENALTY_N3;
  }

  // 2x2 blocks of same color
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const color = modules[y][x];
      if (
        color === modules[y][x + 1] &&
        color === modules[y + 1][x] &&
        color === modules[y + 1][x + 1]
      ) {
        result += PENALTY_N2;
      }
    }
  }

  // Balance of dark and light modules
  let dark = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      dark += modules[y][x];
    }
  }
  const total = size * size;
  const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
  result += Math.max(0, k) * PENALTY_N4;
  return result;
}

// ---------- Public API ----------

export function encodeQr(text, { ecc = 'L' } = {}) {
  if (ecc !== 'L' && ecc !== 'M') {
    throw new RangeError(`Unsupported ECC level "${ecc}". Use "L" or "M".`);
  }
  const bytes = Buffer.from(String(text), 'utf8');
  const version = selectVersion(bytes.length, ecc);
  const size = version * 4 + 17;

  const dataCodewords = buildDataCodewords(bytes, version, ecc);
  const allCodewords = interleaveCodewords(dataCodewords, version, ecc);

  const mat = createMatrix(size);
  drawFunctionPatterns(mat, version, ecc);
  drawCodewords(mat, allCodewords);

  let bestMask = 0;
  let minPenalty = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    applyMask(mat, mask);
    drawFormatBits(mat, ecc, mask);
    const penalty = getPenaltyScore(mat);
    if (penalty < minPenalty) {
      minPenalty = penalty;
      bestMask = mask;
    }
    applyMask(mat, mask); // undo (XOR)
  }

  applyMask(mat, bestMask);
  drawFormatBits(mat, ecc, bestMask);

  return {
    version,
    size,
    ecc,
    mask: bestMask,
    byteLength: bytes.length,
    modules: mat.modules.map((row) => Array.from(row, (v) => v === 1)),
  };
}

export function renderQrSvg(
  text,
  { ecc = 'L', border = 4, darkColor = '#0f172a', lightColor = '#ffffff' } = {}
) {
  const qr = encodeQr(text, { ecc });
  const total = qr.size + border * 2;
  const parts = [];
  for (let y = 0; y < qr.size; y++) {
    const row = qr.modules[y];
    let x = 0;
    while (x < qr.size) {
      if (!row[x]) {
        x++;
        continue;
      }
      const startX = x;
      while (x < qr.size && row[x]) x++;
      const runLen = x - startX;
      parts.push(`M${startX + border},${y + border}h${runLen}v1h-${runLen}z`);
    }
  }

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" ` +
    `shape-rendering="crispEdges" role="img" aria-label="WireGuard configuration QR code">` +
    `<rect width="100%" height="100%" fill="${lightColor}"/>` +
    `<path d="${parts.join('')}" fill="${darkColor}"/>` +
    `</svg>`;

  return {
    svg,
    version: qr.version,
    size: qr.size,
    ecc: qr.ecc,
    mask: qr.mask,
    byteLength: qr.byteLength,
  };
}
