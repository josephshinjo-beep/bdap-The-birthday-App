"use client";
// Lightweight ISO/IEC 18004 QR payload decoder (fallback for browsers without
// BarcodeDetector, such as iOS Safari and Firefox).

export interface QrPoint {
  x: number;
  y: number;
}

const CODEWORDS_COUNT = [
  0,
  26, 44, 70, 100, 134, 172, 196, 242, 292, 346,
  404, 466, 532, 581, 655, 733, 815, 901, 991, 1085,
  1156, 1258, 1364, 1474, 1588, 1706, 1828, 1921, 2051, 2185,
  2323, 2465, 2611, 2761, 2876, 3034, 3196, 3362, 3532, 3706,
];

// Indexed as (version - 1) * 4 + [L, M, Q, H]
const EC_BLOCKS_TABLE = [
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 1, 2, 2, 4, 1, 2, 4, 4,
  2, 4, 4, 4, 2, 4, 6, 5, 2, 4, 6, 6, 2, 5, 8, 8, 4, 5, 8, 8,
  4, 5, 8, 11, 4, 8, 10, 11, 4, 9, 12, 16, 4, 9, 16, 16, 6, 10, 12, 18,
  6, 10, 17, 16, 6, 11, 16, 19, 6, 13, 18, 21, 7, 14, 21, 25, 8, 16, 20, 25,
  8, 17, 23, 25, 9, 17, 23, 34, 9, 18, 25, 30, 10, 20, 27, 32, 12, 21, 29, 35,
  12, 23, 34, 37, 12, 25, 34, 40, 13, 26, 35, 42, 14, 28, 38, 45, 15, 29, 40, 48,
  16, 31, 43, 51, 17, 33, 45, 54, 18, 35, 48, 57, 19, 37, 51, 60, 19, 38, 53, 63,
  20, 40, 56, 66, 21, 43, 59, 70, 22, 45, 62, 74, 24, 47, 65, 77, 25, 49, 68, 81,
];

const EC_CODEWORDS_TABLE = [
  7, 10, 13, 17, 10, 16, 22, 28, 15, 26, 36, 44, 20, 36, 52, 64, 26, 48, 72, 88,
  36, 64, 96, 112, 40, 72, 108, 130, 48, 88, 132, 156, 60, 110, 160, 192, 72, 130, 192, 224,
  80, 150, 224, 264, 96, 176, 260, 308, 104, 198, 288, 352, 120, 216, 320, 384, 132, 240, 360, 432,
  144, 280, 408, 480, 168, 308, 448, 532, 180, 338, 504, 588, 196, 364, 546, 650, 224, 416, 600, 700,
  224, 442, 644, 750, 252, 476, 690, 816, 270, 504, 750, 900, 300, 560, 810, 960, 312, 588, 870, 1050,
  336, 644, 952, 1110, 360, 700, 1020, 1200, 390, 728, 1050, 1260, 420, 784, 1140, 1350, 450, 812, 1200, 1440,
  480, 868, 1290, 1530, 510, 924, 1350, 1620, 540, 980, 1440, 1710, 570, 1036, 1530, 1800, 570, 1064, 1590, 1890,
  600, 1120, 1680, 1980, 630, 1204, 1770, 2100, 660, 1260, 1860, 2220, 720, 1316, 1950, 2310, 750, 1372, 2040, 2430,
];

// Format info BCH(15, 5) encoded table (masked with 0x5412).
const FORMAT_LOOKUP = (() => {
  const G15 = 0x537;
  const MASK = 0x5412;
  const entries: { encoded: number; ecIndex: number; mask: number }[] = [];
  // QR format bits: 01 -> L (ecIndex 0), 00 -> M (1), 11 -> Q (2), 10 -> H (3)
  const bitToIndex = [1, 0, 3, 2];
  for (let ecBit = 0; ecBit < 4; ecBit++) {
    for (let mask = 0; mask < 8; mask++) {
      const data = (ecBit << 3) | mask;
      let d = data << 10;
      for (let shift = 14; shift >= 10; shift--) {
        if ((d >> shift) & 1) d ^= G15 << (shift - 10);
      }
      entries.push({ encoded: ((data << 10) | d) ^ MASK, ecIndex: bitToIndex[ecBit]!, mask });
    }
  }
  return entries;
})();

// GF(256) with primitive polynomial 0x11d (QR standard).
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]!;
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function gfInv(a: number): number {
  return GF_EXP[255 - GF_LOG[a]!]!;
}

function polyEval(poly: number[], x: number): number {
  let y = poly[0] ?? 0;
  for (let i = 1; i < poly.length; i++) y = gfMul(y, x) ^ poly[i]!;
  return y;
}

function rsCorrect(block: Uint8Array, ecLen: number): boolean {
  const n = block.length;
  // Syndromes S_i = R(alpha^i) for i = 0 .. ecLen - 1
  const syndromes = new Array<number>(ecLen);
  let hasError = false;
  for (let i = 0; i < ecLen; i++) {
    const x = GF_EXP[i]!;
    let s = 0;
    for (let j = 0; j < n; j++) s = gfMul(s, x) ^ block[j]!;
    syndromes[i] = s;
    if (s !== 0) hasError = true;
  }
  if (!hasError) return true;

  // Euclidean algorithm to find error locator (sigma) and evaluator (omega)
  let rPrev: number[] = new Array(ecLen + 1).fill(0);
  rPrev[0] = 1; // x^ecLen
  let rCurr: number[] = [...syndromes].reverse();
  while (rCurr.length > 1 && rCurr[0] === 0) rCurr.shift();

  let tPrev: number[] = [0];
  let tCurr: number[] = [1];
  const half = Math.floor(ecLen / 2);

  while (rCurr.length - 1 >= half && !(rCurr.length === 1 && rCurr[0] === 0)) {
    const rLast = rPrev;
    const tLast = tPrev;
    rPrev = rCurr;
    tPrev = tCurr;

    if (rPrev[0] === 0) return false;
    const q: number[] = [];
    const rWork = [...rLast];
    const leadInv = gfInv(rPrev[0]!);
    const degDiff = rWork.length - rPrev.length;
    for (let i = 0; i <= degDiff; i++) {
      const coef = gfMul(rWork[i]!, leadInv);
      q.push(coef);
      if (coef !== 0) {
        for (let j = 0; j < rPrev.length; j++) {
          rWork[i + j] = rWork[i + j]! ^ gfMul(rPrev[j]!, coef);
        }
      }
    }
    const rem = rWork.slice(Math.max(0, degDiff + 1));
    while (rem.length > 1 && rem[0] === 0) rem.shift();
    rCurr = rem;

    // tCurr = q * tPrev + tLast
    const prod = new Array<number>(q.length + tPrev.length - 1).fill(0);
    for (let i = 0; i < q.length; i++) {
      for (let j = 0; j < tPrev.length; j++) {
        prod[i + j] = prod[i + j]! ^ gfMul(q[i]!, tPrev[j]!);
      }
    }
    const outLen = Math.max(prod.length, tLast.length);
    const nextT = new Array<number>(outLen).fill(0);
    for (let i = 0; i < prod.length; i++) nextT[outLen - prod.length + i] ^= prod[i]!;
    for (let i = 0; i < tLast.length; i++) nextT[outLen - tLast.length + i] ^= tLast[i]!;
    while (nextT.length > 1 && nextT[0] === 0) nextT.shift();
    tCurr = nextT;
  }

  const sigma = tCurr;
  const omega = rCurr;
  const sigmaConst = sigma[sigma.length - 1] ?? 0;
  if (sigmaConst === 0) return false;
  const scale = gfInv(sigmaConst);
  for (let i = 0; i < sigma.length; i++) sigma[i] = gfMul(sigma[i]!, scale);
  for (let i = 0; i < omega.length; i++) omega[i] = gfMul(omega[i]!, scale);

  const numErrors = sigma.length - 1;
  if (numErrors <= 0 || numErrors > half) return false;

  // Chien search: roots of sigma(x) at x = alpha^-k -> error at position k from end
  const errXInv: number[] = [];
  const errX: number[] = [];
  const errPositions: number[] = [];
  for (let k = 0; k < n; k++) {
    const xInv = GF_EXP[(255 - (k % 255)) % 255]!;
    if (polyEval(sigma, xInv) === 0) {
      errXInv.push(xInv);
      errX.push(GF_EXP[k % 255]!);
      errPositions.push(n - 1 - k);
    }
  }
  if (errPositions.length !== numErrors) return false;

  // Formal derivative of sigma: odd-degree terms (in ascending powers)
  const sigmaPrime: number[] = [];
  for (let i = 0; i < sigma.length - 1; i++) {
    const deg = sigma.length - 1 - i;
    if (deg % 2 === 1) sigmaPrime.push(sigma[i]!);
    else sigmaPrime.push(0);
  }
  while (sigmaPrime.length > 1 && sigmaPrime[0] === 0) sigmaPrime.shift();

  for (let i = 0; i < errPositions.length; i++) {
    const xInv = errXInv[i]!;
    const denom = polyEval(sigmaPrime, xInv);
    if (denom === 0) return false;
    const num = polyEval(omega, xInv);
    const mag = gfMul(errX[i]!, gfMul(num, gfInv(denom)));
    block[errPositions[i]!] ^= mag;
  }

  // Verify syndromes are all zero after correction.
  for (let i = 0; i < ecLen; i++) {
    const x = GF_EXP[i]!;
    let s = 0;
    for (let j = 0; j < n; j++) s = gfMul(s, x) ^ block[j]!;
    if (s !== 0) return false;
  }
  return true;
}

function alignmentPositions(version: number): number[] {
  if (version === 1) return [];
  const posCount = Math.floor(version / 7) + 2;
  const size = version * 4 + 17;
  const intervals = size === 145 ? 26 : Math.ceil((size - 13) / (2 * posCount - 2)) * 2;
  const pos = [size - 7];
  for (let i = 1; i < posCount - 1; i++) pos[i] = pos[i - 1]! - intervals;
  pos.push(6);
  return pos.reverse();
}

function buildReservedMask(version: number): Uint8Array {
  const size = version * 4 + 17;
  const res = new Uint8Array(size * size);
  const markRect = (r0: number, c0: number, h: number, w: number) => {
    for (let r = Math.max(0, r0); r < Math.min(size, r0 + h); r++) {
      for (let c = Math.max(0, c0); c < Math.min(size, c0 + w); c++) {
        res[r * size + c] = 1;
      }
    }
  };
  // Three 7x7 finders + 1-module separators + format info areas
  markRect(0, 0, 9, 9);
  markRect(0, size - 8, 9, 8);
  markRect(size - 8, 0, 8, 9);
  // Timing patterns
  markRect(6, 0, 1, size);
  markRect(0, 6, size, 1);
  // Alignment patterns
  const align = alignmentPositions(version);
  for (let i = 0; i < align.length; i++) {
    for (let j = 0; j < align.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === align.length - 1) || (i === align.length - 1 && j === 0)) continue;
      markRect(align[i]! - 2, align[j]! - 2, 5, 5);
    }
  }
  // Version info blocks for version >= 7
  if (version >= 7) {
    markRect(0, size - 11, 6, 3);
    markRect(size - 11, 0, 3, 6);
  }
  return res;
}

function maskBit(mask: number, r: number, c: number): number {
  switch (mask) {
    case 0: return (r + c) % 2 === 0 ? 1 : 0;
    case 1: return r % 2 === 0 ? 1 : 0;
    case 2: return c % 3 === 0 ? 1 : 0;
    case 3: return (r + c) % 3 === 0 ? 1 : 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0 ? 1 : 0;
    case 5: return ((r * c) % 2 + (r * c) % 3) === 0 ? 1 : 0;
    case 6: return (((r * c) % 2 + (r * c) % 3) % 2) === 0 ? 1 : 0;
    case 7: return (((r * c) % 3 + (r + c) % 2) % 2) === 0 ? 1 : 0;
    default: return 0;
  }
}

function hamming15(a: number, b: number): number {
  let x = a ^ b;
  let c = 0;
  while (x) {
    c += x & 1;
    x >>= 1;
  }
  return c;
}

function decodeFormat(fmt1: number, fmt2: number): { ecIndex: number; mask: number } | null {
  let bestDist = 4;
  let best: { ecIndex: number; mask: number } | null = null;
  for (const entry of FORMAT_LOOKUP) {
    const d1 = hamming15(fmt1, entry.encoded);
    const d2 = hamming15(fmt2, entry.encoded);
    const d = Math.min(d1, d2);
    if (d < bestDist) {
      bestDist = d;
      best = { ecIndex: entry.ecIndex, mask: entry.mask };
    }
  }
  return best;
}

class BitReader {
  private pos = 0;
  constructor(private bytes: Uint8Array) {}
  available(): number {
    return this.bytes.length * 8 - this.pos;
  }
  read(n: number): number {
    let val = 0;
    for (let i = 0; i < n; i++) {
      const b = this.bytes[this.pos >> 3]!;
      const bit = (b >> (7 - (this.pos & 7))) & 1;
      val = (val << 1) | bit;
      this.pos++;
    }
    return val;
  }
}

const ALNUM = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";

function decodePayloadBytes(data: Uint8Array, version: number): string | null {
  const reader = new BitReader(data);
  const outBytes: number[] = [];

  const ccLen = (mode: number): number => {
    const tier = version <= 9 ? 0 : version <= 26 ? 1 : 2;
    if (mode === 1) return [10, 12, 14][tier]!;
    if (mode === 2) return [9, 11, 13][tier]!;
    if (mode === 4) return [8, 16, 16][tier]!;
    return 0;
  };

  while (reader.available() >= 4) {
    const mode = reader.read(4);
    if (mode === 0) break;
    if (mode === 7) {
      // ECI mode: consume assignment number (8, 16, or 24 bits)
      if (reader.available() < 8) return null;
      const first = reader.read(8);
      if ((first & 0x80) === 0) continue;
      if ((first & 0xc0) === 0x80) {
        if (reader.available() < 8) return null;
        reader.read(8);
      } else {
        if (reader.available() < 16) return null;
        reader.read(16);
      }
      continue;
    }

    const lenBits = ccLen(mode);
    if (!lenBits || reader.available() < lenBits) return null;
    const count = reader.read(lenBits);

    if (mode === 4) {
      if (reader.available() < count * 8) return null;
      for (let i = 0; i < count; i++) outBytes.push(reader.read(8));
    } else if (mode === 2) {
      for (let i = 0; i + 1 < count; i += 2) {
        if (reader.available() < 11) return null;
        const v = reader.read(11);
        outBytes.push(ALNUM.charCodeAt(Math.floor(v / 45)), ALNUM.charCodeAt(v % 45));
      }
      if (count % 2 === 1) {
        if (reader.available() < 6) return null;
        outBytes.push(ALNUM.charCodeAt(reader.read(6)));
      }
    } else if (mode === 1) {
      let rem = count;
      while (rem >= 3) {
        if (reader.available() < 10) return null;
        const v = reader.read(10);
        const s = String(v).padStart(3, "0");
        outBytes.push(s.charCodeAt(0), s.charCodeAt(1), s.charCodeAt(2));
        rem -= 3;
      }
      if (rem === 2) {
        if (reader.available() < 7) return null;
        const s = String(reader.read(7)).padStart(2, "0");
        outBytes.push(s.charCodeAt(0), s.charCodeAt(1));
      } else if (rem === 1) {
        if (reader.available() < 4) return null;
        outBytes.push(String(reader.read(4)).charCodeAt(0));
      }
    } else {
      return null;
    }
  }

  try {
    return new TextDecoder("utf-8", { fatal: false }).decode(new Uint8Array(outBytes));
  } catch {
    return String.fromCharCode(...outBytes);
  }
}

function tryDecodeVersion(
  bits: Uint8Array,
  width: number,
  height: number,
  tl: QrPoint,
  tr: QrPoint,
  bl: QrPoint,
  version: number,
): string | null {
  if (version < 1 || version > 40) return null;
  const size = version * 4 + 17;
  const span = size - 7;
  const grid = new Uint8Array(size * size);

  const sample = (r: number, c: number): number => {
    const u = (c - 3.5) / span;
    const v = (r - 3.5) / span;
    const px = Math.round(tl.x + u * (tr.x - tl.x) + v * (bl.x - tl.x));
    const py = Math.round(tl.y + u * (tr.y - tl.y) + v * (bl.y - tl.y));
    if (px < 0 || px >= width || py < 0 || py >= height) return 0;
    return bits[py * width + px]!;
  };

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      grid[r * size + c] = sample(r, c);
    }
  }

  // Format copy 1 (around top-left finder)
  let fmt1 = 0;
  for (let c = 0; c <= 5; c++) fmt1 = (fmt1 << 1) | grid[8 * size + c]!;
  fmt1 = (fmt1 << 1) | grid[8 * size + 7]!;
  fmt1 = (fmt1 << 1) | grid[8 * size + 8]!;
  fmt1 = (fmt1 << 1) | grid[7 * size + 8]!;
  for (let r = 5; r >= 0; r--) fmt1 = (fmt1 << 1) | grid[r * size + 8]!;

  // Format copy 2 (bottom-left + top-right)
  let fmt2 = 0;
  for (let r = size - 1; r >= size - 7; r--) fmt2 = (fmt2 << 1) | grid[r * size + 8]!;
  for (let c = size - 8; c < size; c++) fmt2 = (fmt2 << 1) | grid[8 * size + c]!;

  const fmt = decodeFormat(fmt1, fmt2);
  if (!fmt) return null;

  const reserved = buildReservedMask(version);
  const totalCodewords = CODEWORDS_COUNT[version]!;
  const codewords = new Uint8Array(totalCodewords);
  let byteIdx = 0;
  let bitCount = 0;
  let curByte = 0;
  let dirUp = true;

  for (let rightCol = size - 1; rightCol > 0; rightCol -= 2) {
    if (rightCol === 6) rightCol--;
    for (let step = 0; step < size; step++) {
      const r = dirUp ? size - 1 - step : step;
      for (let off = 0; off < 2; off++) {
        const c = rightCol - off;
        const idx = r * size + c;
        if (reserved[idx]) continue;
        const val = grid[idx]! ^ maskBit(fmt.mask, r, c);
        curByte = (curByte << 1) | val;
        bitCount++;
        if (bitCount === 8) {
          if (byteIdx < totalCodewords) codewords[byteIdx++] = curByte;
          curByte = 0;
          bitCount = 0;
        }
      }
    }
    dirUp = !dirUp;
  }
  if (byteIdx !== totalCodewords) return null;

  const tableIdx = (version - 1) * 4 + fmt.ecIndex;
  const ecTotal = EC_CODEWORDS_TABLE[tableIdx]!;
  const numBlocks = EC_BLOCKS_TABLE[tableIdx]!;
  const dataTotal = totalCodewords - ecTotal;
  const ecPerBlock = Math.floor(ecTotal / numBlocks);
  const shortData = Math.floor(dataTotal / numBlocks);
  const longBlocks = dataTotal % numBlocks;
  const shortBlocks = numBlocks - longBlocks;

  const dataBlocks: Uint8Array[] = [];
  const fullBlocks: Uint8Array[] = [];
  for (let b = 0; b < numBlocks; b++) {
    const dLen = b < shortBlocks ? shortData : shortData + 1;
    dataBlocks.push(new Uint8Array(dLen));
    fullBlocks.push(new Uint8Array(dLen + ecPerBlock));
  }

  let cwIdx = 0;
  const maxDataLen = shortData + (longBlocks > 0 ? 1 : 0);
  for (let i = 0; i < maxDataLen; i++) {
    for (let b = 0; b < numBlocks; b++) {
      if (i < dataBlocks[b]!.length) fullBlocks[b]![i] = codewords[cwIdx++]!;
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (let b = 0; b < numBlocks; b++) {
      fullBlocks[b]![dataBlocks[b]!.length + i] = codewords[cwIdx++]!;
    }
  }

  const correctedData = new Uint8Array(dataTotal);
  let outPos = 0;
  for (let b = 0; b < numBlocks; b++) {
    const blk = fullBlocks[b]!;
    if (!rsCorrect(blk, ecPerBlock)) return null;
    const dLen = dataBlocks[b]!.length;
    correctedData.set(blk.subarray(0, dLen), outPos);
    outPos += dLen;
  }

  return decodePayloadBytes(correctedData, version);
}

/**
 * Attempt to decode a QR payload string from binarized pixel data and its 3
 * finder-pattern centers `(TL, TR/BL, BL/TR)`. Tests both orientations of B/C
 * and nearby QR version sizes so slight module-estimate drift still decodes.
 */
export function decodeQrFromTriplet(
  bits: Uint8Array,
  width: number,
  height: number,
  tl: QrPoint,
  b: QrPoint,
  c: QrPoint,
  avgUnit: number,
): string | null {
  const avgLeg = (Math.hypot(b.x - tl.x, b.y - tl.y) + Math.hypot(c.x - tl.x, c.y - tl.y)) / 2;
  const estModules = Math.round(avgLeg / avgUnit) + 7;
  const estVersion = Math.max(1, Math.min(40, Math.round((estModules - 17) / 4)));

  // Determine canonical TR vs BL using 2D cross product (TL->TR x TL->BL > 0 in screen coords).
  const cross = (b.x - tl.x) * (c.y - tl.y) - (b.y - tl.y) * (c.x - tl.x);
  const tr = cross > 0 ? b : c;
  const bl = cross > 0 ? c : b;

  const candidates = [estVersion, estVersion - 1, estVersion + 1];
  for (const v of candidates) {
    const text = tryDecodeVersion(bits, width, height, tl, tr, bl, v);
    if (text !== null) return text;
  }
  return null;
}
