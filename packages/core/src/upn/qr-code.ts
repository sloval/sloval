// The QR code symbol of a UPN QR code (standard v1.1, §5.1): version 15 (77×77 modules), error
// correction level M, an ECI 000004 header for ISO 8859-2, then the bytes in byte mode. The rest
// follows ISO/IEC 18004: Reed–Solomon error correction over GF(256), the function patterns, the
// codeword placement, and the mask with the lowest penalty. Only what version 15 at level M needs is
// here. Tests decode every symbol with an independent decoder.

const VERSION = 15;
const SIZE = VERSION * 4 + 17;
// Version 15 at level M: 10 blocks of 24 error correction codewords; 5 blocks hold 41 data codewords
// and 5 hold 42, so 415 data codewords and 655 in all.
const ECC_PER_BLOCK = 24;
const SHORT_BLOCKS = 5;
const LONG_BLOCKS = 5;
const SHORT_BLOCK_DATA = 41;
const DATA_CODEWORDS = SHORT_BLOCKS * SHORT_BLOCK_DATA + LONG_BLOCKS * (SHORT_BLOCK_DATA + 1);
const ALIGNMENT_CENTRES = [6, 26, 48, 70];
// Level M's two format bits are 00.
const LEVEL_M = 0;
// The ECI and byte mode headers: mode indicators of 4 bits, the ECI designator in 8 bits, and a byte
// count of 16 bits, as in versions 10 to 26. That leaves room for 411 bytes, the standard's limit.
const ECI_MODE = 0b0111;
const ECI_ISO_8859_2 = 4;
const BYTE_MODE = 0b0100;
export const QR_BYTE_CAPACITY = Math.floor((DATA_CODEWORDS * 8 - 4 - 8 - 4 - 16) / 8);

/** A QR code symbol: dark modules are true, indexed by row, then column. No quiet zone is included. */
export interface QrSymbol {
  readonly size: number;
  readonly modules: readonly (readonly boolean[])[];
}

// GF(256) with the primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11D).
const EXP = new Array<number>(512).fill(0);
const LOG = new Array<number>(256).fill(0);
for (let index = 0, value = 1; index < 255; index++) {
  EXP[index] = value;
  LOG[value] = index;
  value <<= 1;
  if (value & 0x100) value ^= 0x11d;
}
for (let index = 255; index < 512; index++) EXP[index] = EXP[index - 255] ?? 0;

const multiply = (a: number, b: number): number => (a === 0 || b === 0 ? 0 : (EXP[(LOG[a] ?? 0) + (LOG[b] ?? 0)] ?? 0));

/** The coefficients of the Reed–Solomon generator polynomial, highest degree first, without its leading 1. */
function generator(degree: number): number[] {
  let polynomial = [1];
  for (let index = 0; index < degree; index++) {
    // Multiply by (x + α^index).
    const next = new Array<number>(polynomial.length + 1).fill(0);
    for (const [at, coefficient] of polynomial.entries()) {
      next[at] = (next[at] ?? 0) ^ coefficient;
      next[at + 1] = (next[at + 1] ?? 0) ^ multiply(coefficient, EXP[index] ?? 0);
    }
    polynomial = next;
  }
  return polynomial.slice(1);
}

const GENERATOR = generator(ECC_PER_BLOCK);

/** The error correction codewords of a block: the remainder of its data times x^24, divided by the generator. */
function errorCorrection(data: readonly number[]): number[] {
  const remainder = new Array<number>(ECC_PER_BLOCK).fill(0);
  for (const codeword of data) {
    const factor = codeword ^ (remainder.shift() ?? 0);
    remainder.push(0);
    for (const [at, coefficient] of GENERATOR.entries()) remainder[at] = (remainder[at] ?? 0) ^ multiply(coefficient, factor);
  }
  return remainder;
}

/** The data codewords: the ECI and byte mode segments, the terminator, and the pad codewords. */
function dataCodewords(bytes: Uint8Array): number[] {
  const bits: number[] = [];
  const push = (value: number, length: number): void => {
    for (let bit = length - 1; bit >= 0; bit--) bits.push((value >>> bit) & 1);
  };
  push(ECI_MODE, 4);
  push(ECI_ISO_8859_2, 8);
  push(BYTE_MODE, 4);
  push(bytes.length, 16);
  for (const byte of bytes) push(byte, 8);
  const capacity = DATA_CODEWORDS * 8;
  push(0, Math.min(4, capacity - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) push(pad, 8);
  return Array.from({ length: DATA_CODEWORDS }, (_, index) => bits.slice(index * 8, index * 8 + 8).reduce((byte, bit) => (byte << 1) | bit, 0));
}

/** The final codeword sequence: the blocks' data codewords interleaved, then their error correction codewords. */
function interleave(data: readonly number[]): number[] {
  const blocks: number[][] = [];
  for (let block = 0, start = 0; block < SHORT_BLOCKS + LONG_BLOCKS; block++) {
    const length = SHORT_BLOCK_DATA + (block < SHORT_BLOCKS ? 0 : 1);
    blocks.push(data.slice(start, start + length));
    start += length;
  }
  const corrections = blocks.map(errorCorrection);
  const result: number[] = [];
  for (let index = 0; index <= SHORT_BLOCK_DATA; index++) for (const block of blocks) if (index < block.length) result.push(block[index] ?? 0);
  for (let index = 0; index < ECC_PER_BLOCK; index++) for (const correction of corrections) result.push(correction[index] ?? 0);
  return result;
}

const bit = (value: number, index: number): boolean => ((value >>> index) & 1) !== 0;

class Matrix {
  readonly modules: boolean[][] = Array.from({ length: SIZE }, () => new Array<boolean>(SIZE).fill(false));
  readonly reserved: boolean[][] = Array.from({ length: SIZE }, () => new Array<boolean>(SIZE).fill(false));

  get(x: number, y: number): boolean {
    return this.modules[y]?.[x] ?? false;
  }

  /** Sets a module of a function pattern, which data never covers and the mask leaves alone. */
  setFunction(x: number, y: number, dark: boolean): void {
    const row = this.modules[y];
    const reservedRow = this.reserved[y];
    if (row === undefined || reservedRow === undefined || x < 0 || x >= SIZE) return;
    row[x] = dark;
    reservedRow[x] = true;
  }

  isFunction(x: number, y: number): boolean {
    return this.reserved[y]?.[x] ?? true;
  }

  flip(x: number, y: number): void {
    const row = this.modules[y];
    if (row !== undefined) row[x] = !(row[x] ?? false);
  }
}

function drawFunctionPatterns(matrix: Matrix): void {
  for (let index = 0; index < SIZE; index++) {
    matrix.setFunction(6, index, index % 2 === 0);
    matrix.setFunction(index, 6, index % 2 === 0);
  }
  // The three finder patterns with their light separators.
  for (const [centreX, centreY] of [
    [3, 3],
    [SIZE - 4, 3],
    [3, SIZE - 4],
  ] as const) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        matrix.setFunction(centreX + dx, centreY + dy, distance !== 2 && distance !== 4);
      }
    }
  }
  // The alignment patterns, except the three that would overlap the finders.
  const last = ALIGNMENT_CENTRES.length - 1;
  for (const [i, centreX] of ALIGNMENT_CENTRES.entries()) {
    for (const [j, centreY] of ALIGNMENT_CENTRES.entries()) {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) matrix.setFunction(centreX + dx, centreY + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  }
  drawFormat(matrix, 0);
  drawVersion(matrix);
}

/** The format information: level and mask, protected by a BCH(15,5) code and masked with 0x5412. */
function drawFormat(matrix: Matrix, mask: number): void {
  const data = (LEVEL_M << 3) | mask;
  let remainder = data;
  for (let index = 0; index < 10; index++) remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
  const bits = ((data << 10) | remainder) ^ 0x5412;
  // Around the top left finder.
  for (let index = 0; index <= 5; index++) matrix.setFunction(8, index, bit(bits, index));
  matrix.setFunction(8, 7, bit(bits, 6));
  matrix.setFunction(8, 8, bit(bits, 7));
  matrix.setFunction(7, 8, bit(bits, 8));
  for (let index = 9; index < 15; index++) matrix.setFunction(14 - index, 8, bit(bits, index));
  // Split between the top right and bottom left finders, with the dark module.
  for (let index = 0; index < 8; index++) matrix.setFunction(SIZE - 1 - index, 8, bit(bits, index));
  for (let index = 8; index < 15; index++) matrix.setFunction(8, SIZE - 15 + index, bit(bits, index));
  matrix.setFunction(8, SIZE - 8, true);
}

/** The version information, protected by a BCH(18,6) code, next to the top right and bottom left finders. */
function drawVersion(matrix: Matrix): void {
  let remainder = VERSION;
  for (let index = 0; index < 12; index++) remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
  const bits = (VERSION << 12) | remainder;
  for (let index = 0; index < 18; index++) {
    const a = SIZE - 11 + (index % 3);
    const b = Math.floor(index / 3);
    matrix.setFunction(a, b, bit(bits, index));
    matrix.setFunction(b, a, bit(bits, index));
  }
}

/** Places the codewords in two-module columns from the bottom right, upwards and downwards in turn. */
function drawCodewords(matrix: Matrix, codewords: readonly number[]): void {
  let index = 0;
  for (let right = SIZE - 1; right >= 1; right -= 2) {
    // The vertical timing pattern takes column 6.
    if (right === 6) right = 5;
    for (let vertical = 0; vertical < SIZE; vertical++) {
      for (let offset = 0; offset < 2; offset++) {
        const x = right - offset;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? SIZE - 1 - vertical : vertical;
        // The modules left after the last codeword are remainder bits, which stay light.
        if (!matrix.isFunction(x, y) && index < codewords.length * 8) {
          if (bit(codewords[index >>> 3] ?? 0, 7 - (index & 7))) matrix.flip(x, y);
          index++;
        }
      }
    }
  }
}

const MASKS: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** Applies a mask to the data modules; applying it twice undoes it. */
function applyMask(matrix: Matrix, mask: number): void {
  const condition = MASKS[mask];
  if (condition === undefined) return;
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if (!matrix.isFunction(x, y) && condition(x, y)) matrix.flip(x, y);
}

// The penalty rules of ISO/IEC 18004 §7.8.3: runs of five or more, 2×2 blocks, finder-like patterns,
// and the balance of dark and light.
const PENALTY_RUN = 3;
const PENALTY_BLOCK = 3;
const PENALTY_FINDER = 40;
const PENALTY_BALANCE = 10;

/** Counts finder-like patterns (1:1:3:1:1 with four light modules on a side) in the last seven runs. */
function finderPatterns(history: readonly number[]): number {
  const [before = 0, n = 0, second = 0, third = 0, fourth = 0, fifth = 0, after = 0] = history;
  const core = n > 0 && second === n && third === n * 3 && fourth === n && fifth === n;
  return (core && before >= n * 4 && after >= n ? 1 : 0) + (core && after >= n * 4 && before >= n ? 1 : 0);
}

function addRun(length: number, history: number[]): void {
  // The first run is preceded by the light quiet zone.
  history.pop();
  history.unshift(history[0] === 0 ? length + SIZE : length);
}

function penalty(matrix: Matrix): number {
  let result = 0;
  for (const along of [(a: number, b: number) => matrix.get(b, a), (a: number, b: number) => matrix.get(a, b)]) {
    for (let a = 0; a < SIZE; a++) {
      let runDark = false;
      let runLength = 0;
      const history = [0, 0, 0, 0, 0, 0, 0];
      for (let b = 0; b < SIZE; b++) {
        if (along(a, b) === runDark) {
          runLength++;
          if (runLength === 5) result += PENALTY_RUN;
          else if (runLength > 5) result++;
        } else {
          addRun(runLength, history);
          if (!runDark) result += finderPatterns(history) * PENALTY_FINDER;
          runDark = along(a, b);
          runLength = 1;
        }
      }
      // The line ends in the light quiet zone.
      if (runDark) {
        addRun(runLength, history);
        runLength = 0;
      }
      addRun(runLength + SIZE, history);
      result += finderPatterns(history) * PENALTY_FINDER;
    }
  }
  let dark = 0;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const colour = matrix.get(x, y);
      if (colour) dark++;
      if (x < SIZE - 1 && y < SIZE - 1 && colour === matrix.get(x + 1, y) && colour === matrix.get(x, y + 1) && colour === matrix.get(x + 1, y + 1)) result += PENALTY_BLOCK;
    }
  }
  const total = SIZE * SIZE;
  return result + (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * PENALTY_BALANCE;
}

/** The QR code symbol for the bytes of a UPN QR code. Throws for more than the 411 bytes version 15 holds. */
export function upnQrSymbol(bytes: Uint8Array): QrSymbol {
  if (bytes.length > QR_BYTE_CAPACITY) throw new RangeError(`A UPN QR code holds at most ${String(QR_BYTE_CAPACITY)} bytes.`);
  const matrix = new Matrix();
  drawFunctionPatterns(matrix);
  drawCodewords(matrix, interleave(dataCodewords(bytes)));
  let best = 0;
  let lowest = Number.POSITIVE_INFINITY;
  for (let mask = 0; mask < MASKS.length; mask++) {
    applyMask(matrix, mask);
    drawFormat(matrix, mask);
    const score = penalty(matrix);
    if (score < lowest) {
      best = mask;
      lowest = score;
    }
    applyMask(matrix, mask);
  }
  applyMask(matrix, best);
  drawFormat(matrix, best);
  return { size: SIZE, modules: matrix.modules };
}
