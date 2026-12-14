import { crc32, deflateSync } from 'node:zlib';
import type { QrSymbol } from '@sloval/core';

// A QR code as a PNG image, for clients that show images but not SVG. Black and white, one bit per
// pixel, with a quiet zone of four modules as ISO/IEC 18004 asks. The print-size image is the SVG.

const QUIET_ZONE = 4;
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** The symbol as a PNG, `scale` pixels to a module. */
export function qrPng(symbol: QrSymbol, scale = 4): Buffer {
  const side = (symbol.size + 2 * QUIET_ZONE) * scale;
  const rowBytes = Math.ceil(side / 8);
  const raw = Buffer.alloc((rowBytes + 1) * side);
  for (let y = 0; y < side; y++) {
    const row = symbol.modules[Math.floor(y / scale) - QUIET_ZONE];
    const offset = y * (rowBytes + 1) + 1; // each row starts with filter type 0
    for (let x = 0; x < side; x++) {
      const dark = row?.[Math.floor(x / scale) - QUIET_ZONE] === true;
      // In a 1-bit greyscale PNG, 1 is white.
      if (!dark) raw[offset + (x >> 3)] = (raw[offset + (x >> 3)] ?? 0) | (0x80 >> (x & 7));
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header[8] = 1; // bit depth
  header[9] = 0; // greyscale
  return Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
