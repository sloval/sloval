import { readFileSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import jpeg from 'jpeg-js';
import { createUpnQr, readUpnQr, upnQrSymbol } from '@sloval/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MAX_WAITING, readImageCodes } from './image-reader.ts';
import { decodeImage, ImageError, imageBytes, imageFile, isNetworkPath, MAX_FILES_READING, MAX_IMAGE_BYTES, MAX_JPEG_SCANS, MAX_PIXELS, type Pixels } from './image.ts';
import { decodePng } from './png-read.ts';
import { qrPng } from './png.ts';
import { readQrCodes } from './qr-read.ts';

// The images in fixtures/upn-qr-images/ were made with ImageMagick from our own codes and sample invoice
// (fixtures/README.md says how), so the PNG decoder is tested against an encoder other than ours.

const repo = new URL('../../../', import.meta.url);
const image = (name: string): Buffer => readFileSync(new URL(`fixtures/upn-qr-images/${name}`, repo));
const codeText = (name: string): string => readFileSync(new URL(`fixtures/upn-qr/${name}.txt`, repo), 'utf8');
const latin2 = new TextDecoder('iso-8859-2');

async function codesIn(bytes: Uint8Array): Promise<string[]> {
  return (await readQrCodes(decodeImage(bytes))).map((code) => latin2.decode(code));
}

/** The message of an ImageError a promise rejected with, caught as a value. */
function rejectionMessage(error: unknown): string {
  if (error instanceof ImageError) return error.message;
  throw new Error(`Expected an ImageError, got ${String(error)}.`);
}

function errorOf(work: () => unknown): string {
  try {
    work();
  } catch (error) {
    if (error instanceof ImageError) return error.message;
    throw error;
  }
  throw new Error('Expected an ImageError.');
}

/** A PNG of the given chunks, each with its length and CRC. */
function png(...chunks: [type: string, data: Uint8Array][]): Buffer {
  const parts = chunks.map(([type, data]) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  });
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ...parts]);
}

function ihdr(width: number, height: number, depth = 8, colourType = 0, interlace = 0): [string, Buffer] {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0);
  data.writeUInt32BE(height, 4);
  data.set([depth, colourType, 0, 0, interlace], 8);
  return ['IHDR', data];
}

const IEND: [string, Buffer] = ['IEND', Buffer.alloc(0)];

/** A JPEG segment: its marker, length and data. */
const segment = (marker: number, data: number[]): number[] => [0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 0xff, ...data];
/** A frame header with one component per sampling byte (H in the high half, V in the low), ids from 1. */
const frame = (width: number, height: number, sampling: number[], marker = 0xc2, precision = 8): number[] =>
  segment(marker, [precision, height >> 8, height & 0xff, width >> 8, width & 0xff, sampling.length, ...sampling.flatMap((hv, i) => [i + 1, hv, 0])]);
/** A scan header over the given component ids, by default a progressive DC scan, followed by a few bytes of data. */
const scan = (ids: number[], start = 0, end = 0, approximation = 0): number[] => [...segment(0xda, [ids.length, ...ids.flatMap((id) => [id, 0]), start, end, approximation]), 0, 0, 0, 0];
/** Tables and a progressive greyscale frame, then the given scans, as the reviewer's crafted files have them. */
const greyscale = (size: number): number[] => [
  ...segment(0xdb, [0x00, ...Array<number>(64).fill(1)]),
  ...frame(size, size, [0x11]),
  ...segment(0xc4, [0x00, 1, ...Array<number>(15).fill(0), 0x00]),
  ...segment(0xc4, [0x10, 1, ...Array<number>(15).fill(0), 0xe0]),
];
const jpegOf = (...parts: number[][]): Buffer => Buffer.from([0xff, 0xd8, ...parts.flat(), 0xff, 0xd9]);

/** A 2×2 greyscale image, its rows unfiltered (filter type 0) unless given. */
function smallPng(filter = 0): Buffer {
  return png(ihdr(2, 2), ['IDAT', deflateSync(Buffer.from([filter, 0, 255, filter, 0, 255]))], IEND);
}

/** Filters a row as an encoder does (PNG spec, section 7.3), from the unfiltered row and the one above. */
function filterRow(type: number, row: Uint8Array, above: Uint8Array | undefined, bpp: number): number[] {
  return Array.from(row, (x, i) => {
    const a = i >= bpp ? (row[i - bpp] ?? 0) : 0;
    const b = above?.[i] ?? 0;
    const c = i >= bpp ? (above?.[i - bpp] ?? 0) : 0;
    const p = a + b - c;
    const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
    const predictor = [0, a, b, Math.floor((a + b) / 2), paeth][type] ?? 0;
    return (x - predictor + 256) % 256;
  });
}

const greys = (pixels: Pixels): number[] => Array.from({ length: pixels.width * pixels.height }, (_, i) => pixels.data[i * 4] ?? -1);

// zxing-wasm downloads its WASM from a CDN unless told otherwise; these tests would then fail.
beforeAll(() => {
  vi.stubGlobal('fetch', () => {
    throw new Error('These tests must not use the network.');
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

describe('PNG images', () => {
  const blackAndWhite = ['annex-h-gray2.png', 'annex-h-gray8.png', 'annex-h-gray16.png', 'annex-h-interlaced.png'];
  // Light modules transparent black, so they read as white only when laid over white.
  const transparent = ['annex-h-gray-alpha.png', 'annex-h-rgba8-transparent.png', 'annex-h-rgba16-transparent.png', 'annex-h-palette-transparent.png'];
  const coloured = ['annex-h-rgb8.png', 'annex-h-rgb16.png', 'annex-h-rgb8-interlaced.png', 'annex-h-palette4.png'];
  const keyed = ['annex-h-gray-key.png', 'annex-h-rgb-key.png'];

  it.each([...blackAndWhite, ...transparent, ...coloured, ...keyed])('reads the code in %s', async (name) => {
    expect(await codesIn(image(name))).toEqual([codeText('annex-h-rf')]);
  });

  it('reads every bit depth, interlacing and transparency to the same pixels', () => {
    const reference = greys(decodePng(image('annex-h-gray8.png'), MAX_PIXELS));
    expect(new Set(reference)).toEqual(new Set([0, 255]));
    for (const name of [...blackAndWhite, ...transparent]) expect(greys(decodePng(image(name), MAX_PIXELS)), name).toEqual(reference);
    const colour = greys(decodePng(image('annex-h-rgb8.png'), MAX_PIXELS));
    for (const name of coloured) expect(greys(decodePng(image(name), MAX_PIXELS)), name).toEqual(colour);
    // A colour key makes the black background transparent, so it reads as white.
    for (const name of keyed) expect(greys(decodePng(image(name), MAX_PIXELS))[0], name).toBe(255);
  });

  it('reads the 1-bit PNGs that upn_qr_create writes, at any scale', async () => {
    const { bytes } = createUpnQr({
      purposeCode: 'OTHR',
      purpose: 'Plačilo najemnine 10/2016',
      recipient: { name: 'Novo podjetje d.o.o.', street: 'Lepa cesta 15', city: '3698 Loški Potok', iban: 'SI56051008010486080', reference: 'SI129990000359896' },
    });
    if (bytes === undefined) throw new Error('No code.');
    for (const scale of [2, 3, 4]) expect(await codesIn(qrPng(upnQrSymbol(bytes), scale))).toEqual([latin2.decode(bytes)]);
  });

  it('undoes every row filter, at every number of bytes a pixel', () => {
    expect(greys(decodePng(smallPng(0), 4))).toEqual([0, 255, 0, 255]);
    expect(greys(decodePng(smallPng(2), 4))).toEqual([0, 255, 0, 254]); // Up: each byte adds the one above, modulo 256
    // Rows filtered here, from their definitions in the PNG spec, must decode to the unfiltered pixels.
    const cases: [colourType: number, depth: number, bytesPerPixel: number][] = [
      [0, 8, 1],
      [2, 8, 3],
      [6, 16, 8],
    ];
    for (const [colourType, depth, bpp] of cases) {
      const width = 3;
      const rows = [0, 1, 2].map((r) => Uint8Array.from({ length: width * bpp }, (_, i) => (i * 37 + r * 101 + 13) % 256));
      const unfiltered = greys(decodePng(png(ihdr(width, 3, depth, colourType), ['IDAT', deflateSync(Buffer.concat(rows.map((row) => Buffer.from([0, ...row]))))], IEND), 9));
      for (const filter of [1, 2, 3, 4]) {
        const data = rows.map((row, r) => Buffer.from([filter, ...filterRow(filter, row, rows[r - 1], bpp)]));
        expect(greys(decodePng(png(ihdr(width, 3, depth, colourType), ['IDAT', deflateSync(Buffer.concat(data))], IEND), 9)), `type ${colourType}, filter ${filter}`).toEqual(unfiltered);
      }
    }
  });

  it('puts every pixel where it belongs', () => {
    // The fixture is the code's symbol at 3 pixels a module with a quiet zone of 4 modules; a mirrored
    // or transposed image would still read as a QR code, so compare it module by module.
    const data = readUpnQr(codeText('annex-h-rf')).upnQr;
    const bytes = data === undefined ? undefined : createUpnQr(data).bytes;
    if (bytes === undefined) throw new Error('No code.');
    const { modules } = upnQrSymbol(bytes);
    const pixels = decodePng(image('annex-h-gray8.png'), MAX_PIXELS);
    const at = (x: number, y: number): number => pixels.data[(y * pixels.width + x) * 4] ?? -1;
    expect([pixels.width, pixels.height]).toEqual([(modules.length + 8) * 3, (modules.length + 8) * 3]);
    modules.forEach((row, y) => {
      row.forEach((dark, x) => {
        expect(at((x + 4) * 3 + 1, (y + 4) * 3 + 1), `module ${x}, ${y}`).toBe(dark ? 0 : 255);
      });
    });
  });

  it('reads 16-bit colour keys, and sub-byte palettes with a short tRNS', () => {
    // A 16-bit greyscale key matches only the whole 16 bits: 0x0100 is transparent, 0x0101 isn't.
    const keyed = png(ihdr(2, 1, 16, 0), ['tRNS', Buffer.from([0x01, 0x00])], ['IDAT', deflateSync(Buffer.from([0, 0x01, 0x00, 0x01, 0x01]))], IEND);
    expect(greys(decodePng(keyed, 2))).toEqual([255, 1]);
    // A 2-bit palette of three colours, the second transparent and the third opaque, as tRNS is shorter.
    const palette = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const indexed = png(ihdr(3, 1, 2, 3), ['PLTE', palette], ['tRNS', Buffer.from([255, 0])], ['IDAT', deflateSync(Buffer.from([0, 0b00011000]))], IEND);
    expect(greys(decodePng(indexed, 3))).toEqual([0, 255, 0]);
  });

  it('finds both codes in an image with two', async () => {
    expect((await codesIn(image('two-codes.png'))).sort()).toEqual([codeText('annex-h-rf'), codeText('model-12-si')].sort());
  });

  it('finds a UPN QR code next to another QR code', async () => {
    const codes = await codesIn(image('upn-and-other.png'));
    expect(codes.sort()).toEqual([codeText('annex-h-rf'), 'https://example.com/'].sort());
  });

  it('finds no code in a blank image', async () => {
    expect(await codesIn(image('blank.png'))).toEqual([]);
  });
});

describe('JPEG images', () => {
  it.each(['page-150dpi.jpg', 'page-200dpi-progressive.jpg', 'page-photo.jpg'])('reads the code on the invoice page in %s', async (name) => {
    expect(await codesIn(image(name))).toEqual([codeText('invoice-standard-rate')]);
  });

  it('takes an APP1 marker written 00 E1, as some phones write it', () => {
    const page = image('page-150dpi.jpg');
    const exif = Buffer.from([0x00, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00]);
    expect(decodeImage(Buffer.concat([page.subarray(0, 2), exif, page.subarray(2)])).width).toBe(1241);
  });

  it('reads only the image, not what a phone keeps after it', () => {
    const page = image('page-150dpi.jpg');
    // Another JPEG under MPF (a preview or an HDR gain map), or a video, with FF DA in it by chance.
    expect(decodeImage(Buffer.concat([page, image('page-200dpi-progressive.jpg')])).width).toBe(1241);
    const trailer = Buffer.alloc(300_000, 0x5a);
    trailer.set([0xff, 0xda, 0x00, 0x08], 1000);
    expect(decodeImage(Buffer.concat([page, trailer])).width).toBe(1241);
  });

  it('reads a JPEG whose segment length happens to be written FF DA', () => {
    const page = image('page-150dpi.jpg');
    // An EXIF segment of 0xFFDA bytes, the size a phone's large EXIF block can have.
    const exif = Buffer.from(segment(0xe1, [0x45, 0x78, 0x69, 0x66, 0, 0, ...Array<number>(0xffda - 8).fill(0)]));
    expect(exif.subarray(2, 4)).toEqual(Buffer.from([0xff, 0xda]));
    expect(decodeImage(Buffer.concat([page.subarray(0, 2), exif, page.subarray(2)])).width).toBe(1241);
  });

  it("doesn't let jpeg-js's one recovery take it where the check didn't look", () => {
    // A restart marker right after the last block, which jpeg-js consumes, then an APP1 marker written
    // 00 E1 whose length jumps into an APP2 segment's body, which the check skipped. Inside it, a scan
    // over the one component 255 times. jpeg-js would decode it, unless its recovery is already spent.
    const head = greyscale(512);
    const first = [...segment(0xda, [1, 1, 0x00, 1, 63, 0x00]), ...Array<number>(46).fill(0), 0xff, 0xd3];
    const hidden = [...segment(0xda, [255, ...Array<number[]>(255).fill([1, 0]).flat(), 1, 63, 0x00]), ...Array<number>(200).fill(0), 0xff, 0xd9];
    const jump = 4 + 4 + 4 - 2; // over 00 E1 and its length, FF E2 and its length, and four bytes of APP2
    const file = Buffer.from([0xff, 0xd8, ...head, ...first, 0x00, 0xe1, 0x00, jump, ...segment(0xe2, [0x41, 0x41, 0x41, 0x41, ...hidden]), 0xff, 0xd9]);
    expect(jpeg.decode(file, { useTArray: true }).width).toBe(512); // jpeg-js alone falls for it
    expect(errorOf(() => decodeImage(file))).toBe('The JPEG image could not be read.');
  });

  it('refuses a truncated JPEG, or reads what there is', () => {
    const half = image('page-150dpi.jpg').subarray(0, 40_000);
    try {
      const pixels = decodeImage(half);
      expect(pixels.width).toBe(1241);
    } catch (error) {
      expect(error).toBeInstanceOf(ImageError);
    }
  });
});

describe('untrusted images', () => {
  it('takes base64 with line breaks or a data: prefix, and nothing else', () => {
    const bytes = image('blank.png');
    const base64 = bytes.toString('base64');
    expect(imageBytes(base64)).toEqual(bytes);
    expect(imageBytes(`data:image/png;base64,${base64}`)).toEqual(bytes);
    expect(imageBytes(base64.replace(/(.{60})/g, '$1\r\n'))).toEqual(bytes);
    for (const bad of ['', 'abc', 'ab$=', 'https://example.com/slip.png']) expect(errorOf(() => imageBytes(bad))).toBe('The image is not base64.');
  });

  it('refuses what is not a PNG or JPEG', () => {
    for (const bytes of [Buffer.from('GIF89a\x01\x00\x01\x00'), Buffer.from('RIFF\x00\x00\x00\x00WEBPVP8 '), Buffer.from('%PDF-1.7'), Buffer.alloc(0)]) {
      expect(errorOf(() => decodeImage(bytes))).toMatch(/^The image is not a PNG or JPEG/);
    }
  });

  it('refuses a file or a picture that is too large, before decoding it', () => {
    expect(errorOf(() => decodeImage(new Uint8Array(MAX_IMAGE_BYTES + 1)))).toMatch(/over 20 MB/);
    expect(errorOf(() => decodeImage(png(ihdr(10_000, 10_000), IEND)))).toBe('The image is 10000 × 10000 pixels, over 25 million; scale it down.');
    expect(errorOf(() => decodePng(smallPng(), 3))).toMatch(/over 0.000003 million/);
    const sof = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x27, 0x10, 0x27, 0x10, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
    expect(errorOf(() => decodeImage(sof))).toBe('The image is 10000 × 10000 pixels, over 25 million; scale it down.');
  });

  it('refuses a JPEG whose frame or scans would make jpeg-js work or allocate without end', () => {
    const unreadable = 'The JPEG image could not be read.';
    // jpeg-js's work follows the frame and the scans, not the file's size: these are each about 100 bytes.
    expect(errorOf(() => decodeImage(jpegOf(frame(5000, 5000, [0x11, 0x11, 0x11]), scan([1]))))).toBe(
      'The image is 5000 × 5000 pixels, too many for a JPEG with its colour sampling; scale it down to under 12.8 million pixels.',
    );
    expect(errorOf(() => decodeImage(jpegOf(frame(500, 500, [0x11, 0x11, 0x11, 0x11]), scan([1]))))).toBe(unreadable); // four components
    expect(errorOf(() => decodeImage(jpegOf(frame(500, 500, [0x11], 0xc0, 12), scan([1]))))).toBe(unreadable); // 12 bits
    expect(errorOf(() => decodeImage(jpegOf(frame(500, 500, [0x11], 0xc3), scan([1]))))).toBe(unreadable); // lossless
    expect(errorOf(() => decodeImage(jpegOf(frame(500, 500, [0x11, 0x55]), scan([1]))))).toBe(unreadable); // sampled 5 times
    expect(errorOf(() => decodeImage(jpegOf(frame(500, 500, [0x11]), scan([1, 1]))))).toBe(unreadable); // a component twice
    expect(errorOf(() => decodeImage(jpegOf(frame(500, 500, [0x11]), scan(Array<number>(255).fill(1)))))).toBe(unreadable);
    expect(errorOf(() => decodeImage(jpegOf(frame(500, 500, [0x11]), scan([2]))))).toBe(unreadable); // not in the frame
    expect(errorOf(() => decodeImage(jpegOf(frame(500, 500, [0x11]), ...Array<number[]>(MAX_JPEG_SCANS + 1).fill(scan([1])))))).toMatch(/^The JPEG image has far more scans/);
    // Scans over coefficients the standard doesn't have, or so many coefficients that they would take
    // jpeg-js seconds: 64 refinement scans over every AC coefficient of a 25-megapixel frame.
    expect(errorOf(() => decodeImage(jpegOf(frame(500, 500, [0x11]), scan([1], 1, 255))))).toBe(unreadable);
    expect(errorOf(() => decodeImage(jpegOf(frame(500, 500, [0x11, 0x11, 0x11]), scan([1, 2], 1, 63))))).toBe(unreadable); // AC of two components
    expect(errorOf(() => decodeImage(jpegOf(frame(500, 500, [0x11], 0xc0), scan([1], 1, 63))))).toBe(unreadable); // baseline, not 0 to 63
    const refinements = Array<number[]>(MAX_JPEG_SCANS).fill(scan([1], 1, 63, 0x10));
    expect(errorOf(() => decodeImage(jpegOf(greyscale(5000), ...refinements)))).toMatch(/^The JPEG image has far more scans, or far longer ones/);
    expect(errorOf(() => decodeImage(jpegOf(frame(500, 500, [0x11]), frame(500, 500, [0x11]), scan([1]))))).toBe(unreadable); // two frames
    // Tables that don't fill their segment would move where jpeg-js reads next.
    expect(errorOf(() => decodeImage(jpegOf(segment(0xc4, [0x00, ...Array<number>(16).fill(0), 9]), frame(500, 500, [0x11]), scan([1]))))).toBe(unreadable);
    expect(errorOf(() => decodeImage(jpegOf(segment(0xdb, Array<number>(66).fill(1)), frame(500, 500, [0x11]), scan([1]))))).toBe(unreadable);
    // A scan hidden where a scan's data should be, and a marker jpeg-js doesn't know.
    expect(errorOf(() => decodeImage(jpegOf(frame(500, 500, [0x11]), [...scan([1]), 0xff, 0x00, 0xff, 0xda])))).toBe(unreadable);
    expect(errorOf(() => decodeImage(jpegOf(frame(500, 500, [0x11]), segment(0xc8, [0]), scan([1]))))).toBe(unreadable);
    expect(errorOf(() => decodeImage(jpegOf(frame(500, 500, [0x11]), [0x12], scan([1]))))).toBe(unreadable); // a stray byte
  });

  it('refuses image data that inflates beyond what the header says', () => {
    // 100×100 pixels take 10,100 bytes; this inflates to 50 MB, and must stop at the first.
    const bomb = png(ihdr(100, 100), ['IDAT', deflateSync(Buffer.alloc(50_000_000))], IEND);
    expect(bomb.length).toBeLessThan(100_000);
    expect(errorOf(() => decodeImage(bomb))).toBe('The PNG image could not be read.');
  });

  it('refuses a damaged PNG', () => {
    const good = smallPng();
    const unreadable = 'The PNG image could not be read.';
    const badCrc = Buffer.from(good);
    badCrc[29] = (badCrc[29] ?? 0) ^ 1;
    expect(errorOf(() => decodeImage(badCrc))).toBe(unreadable);
    expect(errorOf(() => decodeImage(good.subarray(0, good.length - 12)))).toBe(unreadable); // no IEND
    expect(errorOf(() => decodeImage(png(ihdr(2, 2), ['IDAT', deflateSync(Buffer.from([0, 0, 255]))], IEND)))).toBe(unreadable); // too little data
    expect(errorOf(() => decodeImage(smallPng(5)))).toBe(unreadable); // no such filter
    expect(errorOf(() => decodeImage(png(ihdr(2, 2, 3, 0), ['IDAT', deflateSync(Buffer.alloc(4))], IEND)))).toBe(unreadable); // no 3-bit greyscale
    expect(errorOf(() => decodeImage(png(ihdr(2, 2, 8, 3), ['IDAT', deflateSync(Buffer.alloc(6))], IEND)))).toBe(unreadable); // indexed without a palette
    const outOfPalette = png(ihdr(2, 2, 8, 3), ['PLTE', Buffer.from([0, 0, 0])], ['IDAT', deflateSync(Buffer.from([0, 0, 1, 0, 0, 0]))], IEND);
    expect(errorOf(() => decodeImage(outOfPalette))).toBe(unreadable);
    const data: [string, Buffer] = ['IDAT', deflateSync(Buffer.from([0, 0, 255, 0, 0, 255]))];
    expect(errorOf(() => decodeImage(png(ihdr(2, 2), ['ABCD', Buffer.alloc(1)], data, IEND)))).toBe(unreadable); // an unknown critical chunk
    expect(greys(decodeImage(png(ihdr(2, 2), ['abCd', Buffer.alloc(1)], data, IEND)))).toEqual([0, 255, 0, 255]); // an unknown ancillary one is skipped
    expect(errorOf(() => decodeImage(png(ihdr(2, 2), ['ab~d', Buffer.alloc(1)], data, IEND)))).toBe(unreadable); // a chunk type that isn't letters
    // A colour key is one value: a large tRNS would only cost memory.
    expect(errorOf(() => decodeImage(png(ihdr(2, 2), ['tRNS', Buffer.alloc(1_000_000)], data, IEND)))).toBe(unreadable);
    expect(errorOf(() => decodeImage(png(ihdr(2, 2, 8, 2), ['tRNS', Buffer.alloc(2)], ['IDAT', deflateSync(Buffer.alloc(14))], IEND)))).toBe(unreadable);
    const palette: [string, Buffer] = ['PLTE', Buffer.alloc(3)];
    expect(errorOf(() => decodeImage(png(ihdr(2, 2, 8, 3), palette, ['tRNS', Buffer.alloc(257)], ['IDAT', deflateSync(Buffer.alloc(6))], IEND)))).toBe(unreadable);
    // One in an image with an alpha channel is ignored.
    expect(greys(decodeImage(png(ihdr(1, 1, 8, 4), ['tRNS', Buffer.alloc(2)], ['IDAT', deflateSync(Buffer.from([0, 0, 255]))], IEND)))).toEqual([0]);
    const rows = Buffer.from([0, 0, 255, 0, 0, 255]);
    const stream = deflateSync(rows);
    expect(greys(decodeImage(png(ihdr(2, 2), ['IDAT', stream.subarray(0, stream.length - 4)], IEND)))).toEqual([0, 255, 0, 255]); // without its checksum, as browsers read it
    expect(errorOf(() => decodeImage(png(ihdr(2, 2), ['IDAT', deflateSync(Buffer.concat([rows, Buffer.alloc(1)]))], IEND)))).toBe(unreadable); // more data than rows
    const empty: [string, Buffer] = ['IDAT', Buffer.alloc(0)];
    expect(errorOf(() => decodeImage(png(ihdr(2, 2), ...Array<[string, Buffer]>(100_000).fill(empty), data, IEND)))).toBe(unreadable); // too many chunks
  });
});

describe('the image worker', () => {
  it('reads the codes in a worker thread, and stops one that takes too long', async () => {
    const photo = image('page-photo.jpg');
    const read = await readImageCodes(photo);
    expect([read.width, read.height, read.codes.map((code) => readUpnQr(code).valid)]).toEqual([1332, 1819, [true]]);
    await expect(readImageCodes(photo, 1)).rejects.toThrow(/^Reading the image took over/);
    // A new worker takes the next image.
    expect((await readImageCodes(image('annex-h-gray8.png'))).codes).toHaveLength(1);
    await expect(readImageCodes(image('blank.png').subarray(0, 20))).rejects.toBeInstanceOf(ImageError);
  });

  it('refuses images beyond the few it may hold', async () => {
    const jobs = Array.from({ length: MAX_WAITING + 1 }, () => readImageCodes(image('annex-h-gray8.png')));
    const results = await Promise.allSettled(jobs);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(MAX_WAITING);
    expect(results.at(-1)).toMatchObject({ status: 'rejected', reason: { message: 'The image reader is busy with other images; try again in a moment.' } });
  });
});

describe('image files', () => {
  it('refuses a network path, which would make the system contact another machine', () => {
    // On Windows, anything but a drive letter: UNC paths, their // form, \\?\UNC, pipes and WebDAV.
    for (const path of ['\\\\evil.example\\share\\a.png', '//evil.example/share/a.png', '\\\\?\\UNC\\evil.example\\s\\a.png', '\\\\.\\pipe\\x', '\\\\evil.example@SSL\\dav\\a.png', '\\\\?\\GLOBALROOT\\Device\\Mup\\h\\a.png']) {
      expect(isNetworkPath(path, 'win32'), path).toBe(true);
    }
    expect(isNetworkPath('C:\\Users\\user\\slip.png', 'win32')).toBe(false);
    expect(isNetworkPath('\\\\?\\C:\\Users\\user\\slip.png', 'win32')).toBe(false); // the long form of a local path
    expect(isNetworkPath('z:/scans/slip.png', 'win32')).toBe(false); // a drive the user mapped
    // On macOS, and Linux with autofs, the /net automounter, however the path reaches it: the system
    // visits /net/evil.example before the .. takes it back out.
    for (const platform of ['darwin', 'linux'] as const) {
      for (const path of ['/net/evil.example/a.png', '/NET/evil.example/a.png', '/tmp/../net/evil.example/a.png', '//net//evil.example/a.png', '/net/evil.example/../../tmp/slip.png', '/System/Volumes/Data/net/evil.example/a.png']) {
        expect(isNetworkPath(path, platform), `${platform} ${path}`).toBe(true);
      }
      for (const path of ['/Users/user/slip.png', '/home/user/slip.png', '/tmp/net/slip.png', '/net', '/net/../tmp/slip.png']) {
        expect(isNetworkPath(path, platform), `${platform} ${path}`).toBe(false);
      }
    }
  });

  it('follows links one step at a time, and never into a network path', async () => {
    const fixtures = fileURLToPath(new URL('fixtures/upn-qr-images/', repo));
    const photo = image('page-photo.jpg');
    const directory = await mkdtemp(join(tmpdir(), 'sloval-links-'));
    try {
      await mkdir(join(directory, 'a', 'b'), { recursive: true });
      await copyFile(join(fixtures, 'page-photo.jpg'), join(directory, 'photo.jpg'));
      await symlink(join(fixtures, 'page-photo.jpg'), join(directory, 'to-file.jpg'));
      await symlink(fixtures, join(directory, 'to-folder'));
      await symlink('../../photo.jpg', join(directory, 'a', 'b', 'relative.jpg'));
      expect(await imageFile(join(directory, 'to-file.jpg'))).toEqual(photo);
      expect(await imageFile(join(directory, 'to-folder', 'page-photo.jpg'))).toEqual(photo);
      expect(await imageFile(join(directory, 'a', 'b', 'relative.jpg'))).toEqual(photo);
      // A .. after a link: macOS and Linux go to the link target's parent, Windows (and Node there)
      // resolves it as text first, to the link's own folder.
      const afterLink = `${join(directory, 'to-folder')}/../upn-qr-images/page-photo.jpg`;
      if (process.platform === 'win32') expect(rejectionMessage(await imageFile(afterLink).catch((error: unknown) => error))).toBe("There is no image file at that path, or it can't be read.");
      else expect(await imageFile(afterLink)).toEqual(photo);

      // A link to a share (Windows) or into /net (where it is automounted) is refused before it is
      // followed. The link types are given, as Node otherwise looks at the target to choose one.
      const notLocal = "Give the full path of a file on this computer's own drives, not a network path.";
      const host = process.platform === 'win32' ? '\\\\evil.example\\share' : '/net/evil.example';
      await symlink(`${host}${sep}slip.png`, join(directory, 'to-net.png'), 'file');
      await symlink(host, join(directory, 'to-host'), 'dir');
      expect(rejectionMessage(await imageFile(join(directory, 'to-net.png')).catch((error: unknown) => error))).toBe(notLocal);
      expect(rejectionMessage(await imageFile(join(directory, 'to-host', 'slip.png')).catch((error: unknown) => error))).toBe(notLocal);
      // A loop of links ends.
      await symlink(join(directory, 'loop-b'), join(directory, 'loop-a'));
      await symlink(join(directory, 'loop-a'), join(directory, 'loop-b'));
      expect(rejectionMessage(await imageFile(join(directory, 'loop-a')).catch((error: unknown) => error))).toBe("There is no image file at that path, or it can't be read.");
    } finally {
      await rm(directory, { recursive: true });
    }
  });

  it.runIf(process.platform === 'win32')('reads a path in Windows\' long form', async () => {
    const path = fileURLToPath(new URL('fixtures/upn-qr-images/page-photo.jpg', repo));
    expect(await imageFile(`\\\\?\\${path}`)).toEqual(image('page-photo.jpg'));
  });

  it('reads at most two files at once', async () => {
    const path = fileURLToPath(new URL('fixtures/upn-qr-images/page-photo.jpg', repo));
    const results = await Promise.allSettled(Array.from({ length: MAX_FILES_READING + 1 }, () => imageFile(path)));
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(MAX_FILES_READING);
    expect(results.at(-1)).toMatchObject({ status: 'rejected', reason: { message: 'Other image files are still being read; try again in a moment.' } });
    expect((await imageFile(path)).length).toBe(image('page-photo.jpg').length);
  });
});
