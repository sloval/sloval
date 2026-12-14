import { constants, crc32, inflateSync } from 'node:zlib';

// Reads a PNG image into pixels, for finding the QR codes in it. Our own decoder, because an image is
// untrusted input: the image data is inflated with a hard limit on its size, the size its header
// gives, so a small file that would inflate to gigabytes is refused. Every colour type, bit depth and
// interlacing that PNG allows is read. Transparent pixels are laid over white, as a viewer shows them.

/** An image as RGBA pixels, four bytes to a pixel, row by row. A PNG's are shades of grey; a JPEG's keep their colour. */
export interface Pixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

/** A problem with an image, whose message is ours and quotes nothing from the image. */
export class ImageError extends Error {
  override readonly name = 'ImageError';
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const UNREADABLE = 'The PNG image could not be read.';
// Far more chunks than any real PNG has, so a file of empty chunks is refused early.
const MAX_CHUNKS = 100_000;

// The channels of each colour type, and the bit depths it allows.
const COLOUR_TYPES = new Map<number, { channels: number; depths: readonly number[] }>([
  [0, { channels: 1, depths: [1, 2, 4, 8, 16] }], // greyscale
  [2, { channels: 3, depths: [8, 16] }], // truecolour
  [3, { channels: 1, depths: [1, 2, 4, 8] }], // indexed
  [4, { channels: 2, depths: [8, 16] }], // greyscale with alpha
  [6, { channels: 4, depths: [8, 16] }], // truecolour with alpha
]);

type Pass = readonly [x0: number, y0: number, dx: number, dy: number];
// Adam7's seven passes: the first column and row, and the step between columns and rows.
const ADAM7: readonly Pass[] = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];
const SINGLE_PASS: readonly Pass[] = [[0, 0, 1, 1]];

/** The byte at `index`, or 0 past the end. */
export function byteAt(bytes: Uint8Array, index: number): number {
  return bytes[index] ?? 0;
}

function u32(bytes: Uint8Array, offset: number): number {
  return ((byteAt(bytes, offset) << 24) | (byteAt(bytes, offset + 1) << 16) | (byteAt(bytes, offset + 2) << 8) | byteAt(bytes, offset + 3)) >>> 0;
}

function ascii(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('latin1');
}

export function isPng(bytes: Uint8Array): boolean {
  return SIGNATURE.every((byte, i) => bytes[i] === byte);
}

interface Header {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly colourType: number;
  readonly channels: number;
  readonly interlaced: boolean;
}

/** The image's width and height from its header, before anything else is read. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.length < 33 || u32(bytes, 8) !== 13 || ascii(bytes.subarray(12, 16)) !== 'IHDR') throw new ImageError(UNREADABLE);
  return { width: u32(bytes, 16), height: u32(bytes, 20) };
}

export function tooManyPixels(width: number, height: number, maxPixels: number): string {
  return `The image is ${width} × ${height} pixels, over ${maxPixels / 1_000_000} million; scale it down.`;
}

function readHeader(data: Uint8Array): Header {
  const width = u32(data, 0);
  const height = u32(data, 4);
  const [depth, colourType, compression, filter, interlace] = [8, 9, 10, 11, 12].map((i) => byteAt(data, i)) as [number, number, number, number, number];
  const type = COLOUR_TYPES.get(colourType);
  if (width === 0 || height === 0 || type === undefined || !type.depths.includes(depth) || compression !== 0 || filter !== 0 || interlace > 1) throw new ImageError(UNREADABLE);
  return { width, height, depth, colourType, channels: type.channels, interlaced: interlace === 1 };
}

/** Decodes a PNG image, refusing one with more than `maxPixels` pixels before its data is inflated. */
export function decodePng(bytes: Uint8Array, maxPixels: number): Pixels {
  if (!isPng(bytes)) throw new ImageError(UNREADABLE);
  let header: Header | undefined;
  let palette: Uint8Array | undefined;
  let transparency: Uint8Array | undefined;
  const idat: Uint8Array[] = [];
  for (let offset = SIGNATURE.length, ended = false, chunks = 0; !ended; chunks++) {
    if (offset + 12 > bytes.length || chunks >= MAX_CHUNKS) throw new ImageError(UNREADABLE);
    const length = u32(bytes, offset);
    const end = offset + 8 + length;
    if (length > 0x7fffffff || end + 4 > bytes.length) throw new ImageError(UNREADABLE);
    if (crc32(bytes.subarray(offset + 4, end)) !== u32(bytes, end)) throw new ImageError(UNREADABLE);
    const type = ascii(bytes.subarray(offset + 4, offset + 8));
    if (!/^[A-Za-z]{4}$/.test(type)) throw new ImageError(UNREADABLE);
    const data = bytes.subarray(offset + 8, end);
    if (header === undefined && type !== 'IHDR') throw new ImageError(UNREADABLE);
    switch (type) {
      case 'IHDR':
        if (header !== undefined || length !== 13) throw new ImageError(UNREADABLE);
        header = readHeader(data);
        if (header.width * header.height > maxPixels) throw new ImageError(tooManyPixels(header.width, header.height, maxPixels));
        break;
      case 'PLTE':
        if (length % 3 !== 0 || length === 0 || length > 768) throw new ImageError(UNREADABLE);
        palette = data;
        break;
      case 'tRNS':
        // A colour key of one grey or one RGB value, or an alpha for each palette entry; images with an
        // alpha channel have no tRNS, and one there is ignored, as libpng does.
        if (header !== undefined && (header.colourType === 0 || header.colourType === 2 || header.colourType === 3)) {
          const fits = header.colourType === 0 ? length === 2 : header.colourType === 2 ? length === 6 : length <= 256;
          if (!fits) throw new ImageError(UNREADABLE);
          transparency = data;
        }
        break;
      case 'IDAT':
        idat.push(data);
        break;
      case 'IEND':
        ended = true;
        break;
      default:
        // An unknown critical chunk (its first letter a capital) changes how the image reads.
        if (/^[A-Z]/.test(type)) throw new ImageError(UNREADABLE);
    }
    offset = end + 4;
  }
  if (header === undefined || idat.length === 0 || (header.colourType === 3 && palette === undefined)) throw new ImageError(UNREADABLE);
  return toPixels(header, inflate(idat, header), palette, transparency);
}

function passes(header: Header): readonly Pass[] {
  return header.interlaced ? ADAM7 : SINGLE_PASS;
}

function passSize(header: Header, [x0, y0, dx, dy]: Pass): { columns: number; rows: number } {
  return { columns: Math.ceil((header.width - x0) / dx), rows: Math.ceil((header.height - y0) / dy) };
}

function rowBytes(header: Header, columns: number): number {
  return Math.ceil((columns * header.channels * header.depth) / 8);
}

/** Inflates the image data, which may be no larger than the header says. */
function inflate(idat: readonly Uint8Array[], header: Header): Uint8Array {
  let expected = 0;
  for (const pass of passes(header)) {
    const { columns, rows } = passSize(header, pass);
    if (columns > 0 && rows > 0) expected += rows * (1 + rowBytes(header, columns));
  }
  let raw: Uint8Array;
  try {
    // A stream cut short after the last row is read, as browsers do; one with more data is refused.
    raw = inflateSync(Buffer.concat(idat), { maxOutputLength: expected, finishFlush: constants.Z_SYNC_FLUSH });
  } catch {
    throw new ImageError(UNREADABLE);
  }
  if (raw.length !== expected) throw new ImageError(UNREADABLE);
  return raw;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Undoes a row's filter in place; `previous` is the row above, unfiltered, or undefined for the first. */
function unfilter(type: number, row: Uint8Array, previous: Uint8Array | undefined, bpp: number): void {
  if (type === 0) return;
  if (type > 4) throw new ImageError(UNREADABLE);
  for (let i = 0; i < row.length; i++) {
    const a = i >= bpp ? byteAt(row, i - bpp) : 0;
    const b = previous === undefined ? 0 : byteAt(previous, i);
    const c = previous === undefined || i < bpp ? 0 : byteAt(previous, i - bpp);
    const predictor = type === 1 ? a : type === 2 ? b : type === 3 ? (a + b) >> 1 : paeth(a, b, c);
    row[i] = byteAt(row, i) + predictor; // a Uint8Array wraps the sum modulo 256, as PNG asks
  }
}

function toPixels(header: Header, raw: Uint8Array, palette: Uint8Array | undefined, transparency: Uint8Array | undefined): Pixels {
  const { width, height, depth, colourType, channels } = header;
  const out = new Uint8ClampedArray(width * height * 4);
  const bpp = Math.max(1, (channels * depth) >> 3);
  const max = (1 << depth) - 1;
  const sample = (row: Uint8Array, index: number): number => {
    if (depth === 8) return byteAt(row, index);
    if (depth === 16) return (byteAt(row, index * 2) << 8) | byteAt(row, index * 2 + 1);
    const bit = index * depth;
    return (byteAt(row, bit >> 3) >> (8 - depth - (bit & 7))) & max;
  };
  const scale = (value: number): number => (depth === 16 ? value >> 8 : depth === 8 ? value : Math.round((value * 255) / max));
  // A transparent colour key (tRNS for greyscale and truecolour), at the image's bit depth.
  const key = transparency === undefined || colourType === 3 ? undefined : Array.from({ length: transparency.length >> 1 }, (_, i) => (byteAt(transparency, i * 2) << 8) | byteAt(transparency, i * 2 + 1));

  let offset = 0;
  for (const pass of passes(header)) {
    const [x0, y0, dx, dy] = pass;
    const { columns, rows } = passSize(header, pass);
    if (columns <= 0 || rows <= 0) continue;
    const length = rowBytes(header, columns);
    let previous: Uint8Array | undefined;
    for (let r = 0; r < rows; r++) {
      const row = raw.subarray(offset + 1, offset + 1 + length);
      unfilter(byteAt(raw, offset), row, previous, bpp);
      previous = row;
      offset += 1 + length;
      const y = y0 + r * dy;
      for (let c = 0; c < columns; c++) {
        let red: number;
        let green: number;
        let blue: number;
        let alpha = 255;
        const first = c * channels;
        if (palette !== undefined && colourType === 3) {
          const index = sample(row, c);
          if (index * 3 + 2 >= palette.length) throw new ImageError(UNREADABLE);
          [red, green, blue] = [byteAt(palette, index * 3), byteAt(palette, index * 3 + 1), byteAt(palette, index * 3 + 2)];
          if (transparency !== undefined && index < transparency.length) alpha = byteAt(transparency, index);
        } else if (colourType === 0 || colourType === 4) {
          const value = sample(row, first);
          red = green = blue = scale(value);
          if (colourType === 4) alpha = scale(sample(row, first + 1));
          else if (key?.[0] === value) alpha = 0;
        } else {
          const [r16, g16, b16] = [sample(row, first), sample(row, first + 1), sample(row, first + 2)];
          [red, green, blue] = [scale(r16), scale(g16), scale(b16)];
          if (colourType === 6) alpha = scale(sample(row, first + 3));
          else if (key !== undefined && key[0] === r16 && key[1] === g16 && key[2] === b16) alpha = 0;
        }
        const luma = (red * 299 + green * 587 + blue * 114) / 1000;
        const grey = Math.round((luma * alpha + 255 * (255 - alpha)) / 255);
        const o = (y * width + x0 + c * dx) * 4;
        out[o] = out[o + 1] = out[o + 2] = grey;
        out[o + 3] = 255;
      }
    }
  }
  return { width, height, data: out };
}
