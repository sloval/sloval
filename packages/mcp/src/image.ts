import { constants } from 'node:fs';
import { lstat, open, readlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, parse, resolve, sep } from 'node:path';
import jpeg from 'jpeg-js';
import { byteAt, decodePng, ImageError, isPng, pngSize, tooManyPixels, type Pixels } from './png-read.ts';

// Images of UPN QR codes for upn_qr_parse: a PNG or JPEG scan, photo, screenshot or rendered PDF page.
// An image is untrusted, so its size is checked before it is decoded: the file, then the pixels its
// header gives, and for a JPEG its blocks and scans. PNG is read by our own decoder (png-read.ts), JPEG
// by jpeg-js, which is pure JavaScript. zxing-wasm could decode both itself, but with C code inside its
// WASM whose bugs could corrupt the memory later calls share; given pixels, less of its C code faces the
// image. The decoding runs in a worker thread with a time limit (image-reader.ts).

export { ImageError, type Pixels } from './png-read.ts';

/** The largest image file read: a phone photo is a few MB. */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
/** The most pixels an image may have: a phone's 12- or 24-megapixel photo, but not a 48-megapixel one. */
export const MAX_PIXELS = 25_000_000;
/**
 * The most 8×8 blocks a JPEG may have, over all its components: those of a 25-megapixel photo with the
 * usual half-resolution colour (4:2:0). jpeg-js keeps each block as an array of 64 numbers, some 650
 * bytes in all, so decoding takes about 700 MB at most. A JPEG with full-resolution colour (4:4:4) may
 * then have about 12.8 megapixels.
 */
export const MAX_JPEG_BLOCKS = 600_000;
/** The most scans a JPEG may have; a progressive photo has about ten. */
export const MAX_JPEG_SCANS = 64;
/**
 * The most coefficients jpeg-js may decode over all scans, as a multiple of the blocks: a baseline JPEG
 * takes 64, a progressive photo about 170 (libjpeg's scans), so 512 is about a second at most.
 */
export const MAX_JPEG_WORK = 512;
/** The longest base64 text taken for an image, with room for line breaks and a data: prefix. */
export const MAX_IMAGE_BASE64 = 30_000_000;

const NOT_BASE64 = 'The image is not base64.';
const NOT_AN_IMAGE = 'The image is not a PNG or JPEG. Convert it to one of them (a HEIC photo, for example, to JPEG).';
const TOO_BIG = `The image is over ${MAX_IMAGE_BYTES / 1024 / 1024} MB; scale it down or compress it.`;
const JPEG_UNREADABLE = 'The JPEG image could not be read.';
const UNUSUAL_SCANS = 'The JPEG image has far more scans, or far longer ones, than a photo has; save it again as an ordinary JPEG.';

const NOT_ABSOLUTE = "Give the image file's full path.";
const NOT_LOCAL = "Give the full path of a file on this computer's own drives, not a network path.";
// One message for a missing file, an unreadable one and a folder, so the tool can't map the user's folders.
const NO_FILE = "There is no image file at that path, or it can't be read.";
const FILES_BUSY = 'Other image files are still being read; try again in a moment.';
const FILES_STUCK =
  "Earlier image file reads are stuck on a file system that doesn't answer, such as a network drive that hangs. Reading files works again once it answers, or after the MCP client restarts this server; meanwhile, give the code's text if you have it.";
const FILE_TOO_SLOW = 'Reading the file took too long; copy it to a local folder and give that path.';

/** How many image files may be read at once, and for how long. */
export const MAX_FILES_READING = 2;
export const FILE_TIME_LIMIT_MS = 5_000;

// The reads still running, with when each started; a read stays here until it ends, timed out or not.
const filesReading = new Set<{ readonly started: number }>();

/**
 * Whether a path could make the system contact another machine before anything is read. On Windows,
 * any path not on a drive letter (\\?\C:\… counts as one): \\server\share, //server/share,
 * \\?\UNC\…, \\.\pipe\… and \\host@SSL\… (WebDAV) look the host up and send the user's NTLM
 * credentials. A drive the user mapped to a share is their own choice, so it is allowed. Where /net is
 * automounted (macOS if turned on, as /net or /System/Volumes/Data/net, and Linux with autofs), the
 * automounter contacts any host named under it. Those systems resolve a path step by step, so
 * /net/host/../../tmp/x visits /net/host before it leaves: any path whose steps reach such a host is
 * refused, however it continues.
 */
export function isNetworkPath(path: string, platform: NodeJS.Platform = process.platform): boolean {
  if (platform === 'win32') return !/^(?:\\\\\?\\)?[A-Za-z]:[\\/]/.test(path);
  const steps: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') steps.pop();
    else steps.push(part);
    const [first, second, third, fourth] = steps.map((step) => step.toLowerCase());
    if (first === 'net' && steps.length >= 2) return true;
    if (first === 'system' && second === 'volumes' && third === 'data' && fourth === 'net' && steps.length >= 5) return true;
  }
  return false;
}

const windows = sep === '\\';

/** A Windows \\?\ prefix before a drive letter only turns off Windows' own path rules; the path stays local. */
function withoutLongPrefix(path: string): string {
  return windows ? path.replace(/^\\\\\?\\(?=[A-Za-z]:\\)/, '') : path;
}

/** The most symbolic links followed for one path, as Linux allows. */
const MAX_LINKS = 40;

/**
 * The path with every symbolic link (and Windows junction) resolved one step at a time, with lstat and
 * readlink, so that no step is followed before it is checked: stat and open follow links, and a link to
 * \\server\share or into /net would make the system contact that host. The result has no links left,
 * and is what gets opened. A .. is resolved as each system does: on macOS and Linux step by step, after
 * the links before it; on Windows, as Node does, as text before any link is followed.
 */
async function localPath(path: string): Promise<string> {
  let pending = windows ? resolve(withoutLongPrefix(path)) : path;
  for (let links = 0; ; ) {
    if (!isAbsolute(pending) || isNetworkPath(pending)) throw new ImageError(NOT_LOCAL);
    const { root } = parse(pending);
    // Windows takes both slashes; elsewhere a backslash is part of a file's name.
    const parts = pending.slice(root.length).split(sep === '\\' ? /[\\/]+/ : /\/+/);
    let resolved = root;
    let followed = false;
    for (const [i, part] of parts.entries()) {
      if (part === '' || part === '.') continue;
      if (part === '..') {
        resolved = dirname(resolved); // resolved has no links, so its parent is the real one
        continue;
      }
      const candidate = join(resolved, part);
      if (isNetworkPath(candidate)) throw new ImageError(NOT_LOCAL);
      const info = await lstat(candidate).catch(() => undefined);
      if (info === undefined) throw new ImageError(NO_FILE);
      if (info.isSymbolicLink()) {
        if (++links > MAX_LINKS) throw new ImageError(NO_FILE);
        const target = await readlink(candidate).catch(() => undefined);
        if (target === undefined) throw new ImageError(NO_FILE);
        const rest = parts.slice(i + 1).join(sep);
        // Elsewhere joined as text, so the walk itself resolves any .. after the link.
        pending = windows
          ? resolve(resolved, withoutLongPrefix(target), rest)
          : (isAbsolute(target) ? target : resolved + sep + target) + (rest === '' ? '' : sep + rest);
        followed = true;
        break;
      }
      resolved = candidate;
    }
    if (!followed) return resolved;
  }
}

/** Reads a regular file of at most MAX_IMAGE_BYTES, checking its size before reading it. */
async function readImageFile(path: string): Promise<Uint8Array> {
  const real = await localPath(path);
  // real has no links, so lstat sees the same file, and one swapped for a link since is refused, not followed.
  const before = await lstat(real).catch(() => undefined);
  if (before?.isFile() !== true) throw new ImageError(NO_FILE);
  if (before.size > MAX_IMAGE_BYTES) throw new ImageError(TOO_BIG);
  // O_NONBLOCK keeps a file swapped for a pipe since the check from blocking, and O_NOFOLLOW one swapped
  // for a link (macOS and Linux). Windows has neither, and undefined | O_RDONLY is O_RDONLY.
  const handle = await open(real, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW).catch(() => undefined);
  if (handle === undefined) throw new ImageError(NO_FILE);
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new ImageError(NO_FILE);
    if (info.size > MAX_IMAGE_BYTES) throw new ImageError(TOO_BIG);
    const bytes = Buffer.alloc(info.size);
    let read = 0;
    for (let n = -1; n !== 0 && read < bytes.length; read += n) n = (await handle.read(bytes, read, bytes.length - read, read)).bytesRead;
    return bytes.subarray(0, read);
  } catch (error) {
    if (error instanceof ImageError) throw error;
    throw new ImageError(NO_FILE);
  } finally {
    await handle.close();
  }
}

/**
 * An image file's bytes, for the local server. Only a full path on the computer's own drives, also after
 * its links, only a regular file, its size checked before it is read. At most two files are read at once,
 * and the caller gets an answer within five seconds even when a mount hangs.
 *
 * A read that times out still counts until it ends. Node can't cancel a system call stuck on a hung
 * mount, and each one holds a thread of the four Node shares for file work, compression and DNS; letting
 * them pile up would freeze the whole server, where this stops only reading by path (text and base64
 * still work) until the mount answers or the server restarts, and says so. Messages never quote the path
 * or the file.
 */
export async function imageFile(path: string): Promise<Uint8Array> {
  if (!isAbsolute(path)) throw new ImageError(NOT_ABSOLUTE);
  if (isNetworkPath(path)) throw new ImageError(NOT_LOCAL);
  // Node's monotonic clock, as its timers use: the wall clock jumps when a laptop wakes or the time is set.
  const now = performance.now();
  if (filesReading.size >= MAX_FILES_READING) {
    const stuck = [...filesReading].every((read) => now - read.started > FILE_TIME_LIMIT_MS);
    throw new ImageError(stuck ? FILES_STUCK : FILES_BUSY);
  }
  const read = { started: now };
  filesReading.add(read);
  const reading = readImageFile(path).finally(() => {
    filesReading.delete(read);
  });
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new ImageError(FILE_TOO_SLOW));
    }, FILE_TIME_LIMIT_MS);
  });
  try {
    return await Promise.race([reading, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** The image's bytes from base64, with or without line breaks or a data: URL prefix. */
export function imageBytes(base64: string): Uint8Array {
  const text = base64.replace(/^data:image\/[a-z]+;base64,/i, '').replace(/\s+/g, '');
  if (text.length === 0 || text.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new ImageError(NOT_BASE64);
  const bytes = Buffer.from(text, 'base64');
  if (bytes.length > MAX_IMAGE_BYTES) throw new ImageError(TOO_BIG);
  return bytes;
}

/** Whether the file starts with SOI; checkJpeg checks the rest. */
function isJpeg(bytes: Uint8Array): boolean {
  return bytes[0] === 0xff && bytes[1] === 0xd8;
}

function u16(bytes: Uint8Array, offset: number): number {
  return (byteAt(bytes, offset) << 8) | byteAt(bytes, offset + 1);
}

/** Whether a marker starts a frame: SOF0 to SOF15, except DHT (C4), JPG (C8) and DAC (CC), which share the range. */
function isFrameMarker(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

interface JpegFrame {
  readonly width: number;
  readonly height: number;
  readonly progressive: boolean;
  /** Each component's blocks, by its id, as jpeg-js allocates them. */
  readonly blocks: ReadonlyMap<number, number>;
  readonly totalBlocks: number;
}

/** Checks a JPEG's frame header (SOFn at `offset`). */
function jpegFrame(bytes: Uint8Array, offset: number, marker: number): JpegFrame {
  const length = u16(bytes, offset + 2);
  const count = byteAt(bytes, offset + 9);
  // Baseline, extended or progressive, 8 bits, greyscale or YCbCr: what jpeg-js reads, and photos are.
  if (marker > 0xc2 || byteAt(bytes, offset + 4) !== 8 || (count !== 1 && count !== 3) || length !== 8 + 3 * count || offset + 2 + length > bytes.length) {
    throw new ImageError(JPEG_UNREADABLE);
  }
  const height = u16(bytes, offset + 5);
  const width = u16(bytes, offset + 7);
  if (width === 0 || height === 0) throw new ImageError(JPEG_UNREADABLE);
  if (width * height > MAX_PIXELS) throw new ImageError(tooManyPixels(width, height, MAX_PIXELS));
  const components: (readonly [id: number, h: number, v: number])[] = [];
  for (let i = 0; i < count; i++) {
    const at = offset + 10 + i * 3;
    const id = byteAt(bytes, at);
    const [h, v] = [byteAt(bytes, at + 1) >> 4, byteAt(bytes, at + 1) & 15];
    if (components.some(([other]) => other === id) || h < 1 || h > 4 || v < 1 || v > 4) throw new ImageError(JPEG_UNREADABLE);
    components.push([id, h, v]);
  }
  // The blocks jpeg-js allocates: whole MCUs, each with h × v blocks of every component.
  const mcusPerLine = Math.ceil(width / 8 / Math.max(...components.map(([, h]) => h)));
  const mcusPerColumn = Math.ceil(height / 8 / Math.max(...components.map(([, , v]) => v)));
  const blocks = new Map(components.map(([id, h, v]) => [id, mcusPerLine * h * mcusPerColumn * v]));
  const totalBlocks = [...blocks.values()].reduce((sum, n) => sum + n, 0);
  if (totalBlocks > MAX_JPEG_BLOCKS) {
    const limit = Math.floor((MAX_JPEG_BLOCKS / (totalBlocks / (width * height)) / 1_000_000) * 10) / 10;
    throw new ImageError(`The image is ${width} × ${height} pixels, too many for a JPEG with its colour sampling; scale it down to under ${limit} million pixels.`);
  }
  return { width, height, progressive: marker === 0xc2, blocks, totalBlocks };
}

/** Whether a DQT segment's tables fill it exactly: each one byte, then 64 values of 8 or 16 bits. */
function quantizationTablesFit(bytes: Uint8Array, start: number, end: number): boolean {
  let offset = start;
  while (offset < end) offset += 1 + ((byteAt(bytes, offset) >> 4) === 0 ? 64 : 128);
  return offset === end;
}

/** Whether a DHT segment's tables fill it exactly: each one byte, 16 counts, then that many values. */
function huffmanTablesFit(bytes: Uint8Array, start: number, end: number): boolean {
  let offset = start;
  while (offset < end) {
    let values = 0;
    for (let i = 1; i <= 16; i++) values += byteAt(bytes, offset + i);
    offset += 17 + values;
  }
  return offset === end;
}

/**
 * Checks a scan header (SOS at `offset`) and gives the work it asks of jpeg-js: for every block of its
 * components, the coefficients from Ss to Se. Its components must be different ones of the frame, and
 * its coefficients what the JPEG standard allows (G.1.1.1.1): a baseline scan all 64 at once, a
 * progressive one either the DC coefficient of one or more components or a band of AC coefficients of
 * one, with at most 13 bits of successive approximation.
 */
function scanWork(bytes: Uint8Array, offset: number, length: number, frame: JpegFrame): number {
  const count = byteAt(bytes, offset + 4);
  if (count < 1 || count > frame.blocks.size || length !== 6 + 2 * count) throw new ImageError(JPEG_UNREADABLE);
  const seen = new Set<number>();
  let blocks = 0;
  for (let i = 0; i < count; i++) {
    const id = byteAt(bytes, offset + 5 + 2 * i);
    const componentBlocks = frame.blocks.get(id);
    if (componentBlocks === undefined || seen.has(id)) throw new ImageError(JPEG_UNREADABLE);
    seen.add(id);
    blocks += componentBlocks;
  }
  const at = offset + 5 + 2 * count;
  const [start, end, approximation] = [byteAt(bytes, at), byteAt(bytes, at + 1), byteAt(bytes, at + 2)];
  const valid = frame.progressive
    ? start <= end && end <= 63 && approximation >> 4 <= 13 && (approximation & 15) <= 13 && (start === 0 ? end === 0 : count === 1)
    : start === 0 && end === 63 && approximation === 0;
  if (!valid) throw new ImageError(JPEG_UNREADABLE);
  return blocks * (end - start + 1);
}

/** The offset of the marker after a scan's entropy-coded data: an FF not followed by 00, FF or RST0 to RST7. */
function endOfScan(bytes: Uint8Array, offset: number): number {
  for (let i = bytes.indexOf(0xff, offset); i !== -1; i = bytes.indexOf(0xff, i + 1)) {
    const next = byteAt(bytes, i + 1);
    if (next !== 0x00 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)) return i;
  }
  return bytes.length;
}

interface CheckedJpeg {
  readonly frame: JpegFrame;
  /** Where the image ends: after its EOI marker, before anything a phone keeps after it. */
  readonly end: number;
  /** Whether it used jpeg-js's recovery from an APP0 or APP1 marker written 00 E0 or 00 E1. */
  readonly recovered: boolean;
}

/**
 * Checks a JPEG's structure before jpeg-js decodes it, since its work and memory follow the frame and
 * the scans, not the file's size. The walk follows jpeg-js's, up to the end of the image (EOI): segments
 * by their length, quantization and Huffman tables by their content, which must fill their segments
 * exactly, and a scan's data to the next marker, so every scan jpeg-js decodes is one checked here.
 * Markers jpeg-js doesn't know are refused, as it refuses them, except an APP0 or APP1 marker written
 * 00 E0 or 00 E1 before the first scan, which some phones write and jpeg-js reads once.
 */
function checkJpeg(bytes: Uint8Array): CheckedJpeg {
  let frame: JpegFrame | undefined;
  let scans = 0;
  let work = 0;
  let recovered = false;
  let end = bytes.length;
  let offset = 2;
  while (offset < bytes.length) {
    const [first, marker] = [byteAt(bytes, offset), byteAt(bytes, offset + 1)];
    if (first === 0x00 && (marker === 0xe0 || marker === 0xe1) && !recovered && scans === 0) {
      recovered = true; // read as an APP0 or APP1 segment, as jpeg-js does once
    } else if (first !== 0xff) {
      throw new ImageError(JPEG_UNREADABLE);
    } else if (marker === 0xff) {
      offset += 1; // a fill byte
      continue;
    } else if (marker === 0x00) {
      offset += 2;
      continue;
    } else if (marker === 0xd9) {
      end = offset + 2;
      break;
    }
    if (offset + 4 > bytes.length) throw new ImageError(JPEG_UNREADABLE);
    const length = u16(bytes, offset + 2);
    const next = offset + 2 + length;
    if (length < 2 || next > bytes.length) throw new ImageError(JPEG_UNREADABLE);
    if (isFrameMarker(marker)) {
      if (frame !== undefined) throw new ImageError(JPEG_UNREADABLE);
      frame = jpegFrame(bytes, offset, marker);
      offset = next;
    } else if (marker === 0xda) {
      if (frame === undefined) throw new ImageError(JPEG_UNREADABLE);
      work += scanWork(bytes, offset, length, frame);
      if (++scans > MAX_JPEG_SCANS || work > MAX_JPEG_WORK * frame.totalBlocks) throw new ImageError(UNUSUAL_SCANS);
      offset = endOfScan(bytes, next);
    } else {
      const known = (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe || marker === 0xdb || marker === 0xc4 || marker === 0xdd || marker === 0xdc;
      if (!known) throw new ImageError(JPEG_UNREADABLE);
      if (marker === 0xdb && !quantizationTablesFit(bytes, offset + 4, next)) throw new ImageError(JPEG_UNREADABLE);
      if (marker === 0xc4 && !huffmanTablesFit(bytes, offset + 4, next)) throw new ImageError(JPEG_UNREADABLE);
      if ((marker === 0xdd || marker === 0xdc) && length !== 4) throw new ImageError(JPEG_UNREADABLE);
      offset = next;
    }
  }
  if (frame === undefined || scans === 0) throw new ImageError(JPEG_UNREADABLE);
  return { frame, end, recovered };
}

// An APP1 marker written 00 E1 with an empty segment, for jpeg-js's one recovery (see decodeJpeg).
const SPENT_RECOVERY = Uint8Array.from([0x00, 0xe1, 0x00, 0x04, 0x00, 0x00]);

function decodeJpeg(bytes: Uint8Array): Pixels {
  const { frame, end, recovered } = checkJpeg(bytes);
  const { width, height } = frame;
  // jpeg-js reads only the image, not what some phones keep after it: another JPEG under MPF (a preview
  // or an HDR gain map), or a motion photo's video. It recovers once from an APP0 or APP1 marker written
  // 00 E0 or 00 E1; unless the image used that, it is spent here, right after SOI, so that a crafted
  // file can't use it to make jpeg-js read what checkJpeg skipped.
  const image = bytes.subarray(0, end);
  const input = recovered ? image : Buffer.concat([image.subarray(0, 2), SPENT_RECOVERY, image.subarray(2)]);
  let decoded: { width: number; height: number; data: Uint8Array };
  try {
    // Its own limits back ours up.
    decoded = jpeg.decode(input, { useTArray: true, formatAsRGBA: true, tolerantDecoding: true, maxResolutionInMP: MAX_PIXELS / 1_000_000, maxMemoryUsageInMB: 512 });
  } catch {
    throw new ImageError(JPEG_UNREADABLE);
  }
  if (decoded.width !== width || decoded.height !== height || decoded.data.length !== width * height * 4) throw new ImageError(JPEG_UNREADABLE);
  return { width, height, data: new Uint8ClampedArray(decoded.data.buffer, decoded.data.byteOffset, decoded.data.length) };
}

/** Decodes a PNG or JPEG image into pixels. Throws an ImageError for anything else, or too large. */
export function decodeImage(bytes: Uint8Array): Pixels {
  if (bytes.length > MAX_IMAGE_BYTES) throw new ImageError(TOO_BIG);
  if (isPng(bytes)) {
    const { width, height } = pngSize(bytes);
    if (width * height > MAX_PIXELS) throw new ImageError(tooManyPixels(width, height, MAX_PIXELS));
    return decodePng(bytes, MAX_PIXELS);
  }
  if (isJpeg(bytes)) return decodeJpeg(bytes);
  throw new ImageError(NOT_AN_IMAGE);
}
