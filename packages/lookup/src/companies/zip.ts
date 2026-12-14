import { crc32, inflateRawSync } from 'node:zlib';

// Reads one file from a ZIP archive (PKWARE APPNOTE): the end of central directory record, then the
// central directory entry and the local header for the file. FURS publishes each list as a ZIP with
// one deflated CSV in it, so stored and deflated files are enough. ZIP64, encryption and archives
// spread over several files are refused.

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;
const STORED = 0;
const DEFLATED = 8;

export class ZipError extends Error {
  override name = 'ZipError';
}

interface Entry {
  name: string;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  localHeader: number;
}

function endOfCentralDirectory(zip: Buffer): number {
  // The record is 22 bytes and may be followed by a comment of up to 65,535 bytes.
  for (let offset = zip.length - 22; offset >= Math.max(0, zip.length - 22 - 0xffff); offset--) {
    if (zip.readUInt32LE(offset) === END_OF_CENTRAL_DIRECTORY) return offset;
  }
  throw new ZipError('Not a ZIP archive: no end of central directory record.');
}

function entries(zip: Buffer): Entry[] {
  const end = endOfCentralDirectory(zip);
  if (zip.readUInt16LE(end + 4) !== 0 || zip.readUInt16LE(end + 6) !== 0) throw new ZipError('ZIP archives in several parts are not supported.');
  const count = zip.readUInt16LE(end + 10);
  let offset = zip.readUInt32LE(end + 16);
  const result: Entry[] = [];
  for (let index = 0; index < count; index++) {
    if (offset + 46 > zip.length || zip.readUInt32LE(offset) !== CENTRAL_DIRECTORY_ENTRY) throw new ZipError('The ZIP central directory is damaged.');
    const flags = zip.readUInt16LE(offset + 8);
    if ((flags & 1) !== 0) throw new ZipError('Encrypted ZIP entries are not supported.');
    const nameLength = zip.readUInt16LE(offset + 28);
    const entry: Entry = {
      name: zip.toString((flags & 0x800) !== 0 ? 'utf8' : 'latin1', offset + 46, offset + 46 + nameLength),
      method: zip.readUInt16LE(offset + 10),
      crc: zip.readUInt32LE(offset + 16),
      compressedSize: zip.readUInt32LE(offset + 20),
      size: zip.readUInt32LE(offset + 24),
      localHeader: zip.readUInt32LE(offset + 42),
    };
    if ([entry.compressedSize, entry.size, entry.localHeader].includes(0xffffffff)) throw new ZipError('ZIP64 archives are not supported.');
    result.push(entry);
    offset += 46 + nameLength + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32);
  }
  return result;
}

/** The content of the one file in a ZIP archive whose name ends with `suffix`, at most `maxSize` bytes. */
export function readZipEntry(zip: Uint8Array, suffix: string, maxSize: number): Buffer {
  const buffer = Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength);
  const matching = entries(buffer).filter((entry) => entry.name.toLowerCase().endsWith(suffix.toLowerCase()));
  const [entry] = matching;
  if (entry === undefined || matching.length > 1) throw new ZipError(`Expected one file ending with ${suffix} in the ZIP archive, found ${String(matching.length)}.`);
  if (entry.size > maxSize) throw new ZipError(`${entry.name} is larger than ${String(maxSize)} bytes.`);
  const header = entry.localHeader;
  if (header + 30 > buffer.length || buffer.readUInt32LE(header) !== LOCAL_HEADER) throw new ZipError('The ZIP local header is damaged.');
  const start = header + 30 + buffer.readUInt16LE(header + 26) + buffer.readUInt16LE(header + 28);
  if (start + entry.compressedSize > buffer.length) throw new ZipError(`${entry.name} is cut short.`);
  const stored = buffer.subarray(start, start + entry.compressedSize);
  let data: Buffer;
  if (entry.method === STORED) data = stored;
  else if (entry.method === DEFLATED) {
    try {
      data = inflateRawSync(stored, { maxOutputLength: Math.max(1, entry.size) });
    } catch {
      throw new ZipError(`${entry.name} can't be inflated to its stated size.`);
    }
  }
  else throw new ZipError(`${entry.name} uses compression method ${String(entry.method)}, which is not supported.`);
  if (data.length !== entry.size || crc32(data) !== entry.crc) throw new ZipError(`${entry.name} doesn't match its size or checksum.`);
  return data;
}
