import { readFileSync } from 'node:fs';
import jsqr from 'jsqr';
import { describe, expect, it } from 'vitest';
import { encodeIso88592 } from './iso8859-2.ts';
import { QR_BYTE_CAPACITY, upnQrSymbol, type QrSymbol } from './qr-code.ts';

// Every symbol is decoded by jsQR, a decoder written independently of this encoder. It is a CommonJS
// package, whose default export TypeScript sees under `default`.
const jsQR = jsqr.default;

const QUIET_ZONE = 4;
const SCALE = 3;

/** Renders a symbol as RGBA pixels, with the quiet zone of four modules the standard asks for. */
function pixels(symbol: QrSymbol): { data: Uint8ClampedArray; width: number } {
  const width = (symbol.size + 2 * QUIET_ZONE) * SCALE;
  const data = new Uint8ClampedArray(width * width * 4).fill(255);
  for (const [y, row] of symbol.modules.entries()) {
    for (const [x, dark] of row.entries()) {
      if (!dark) continue;
      for (let dy = 0; dy < SCALE; dy++) {
        for (let dx = 0; dx < SCALE; dx++) {
          const offset = (((y + QUIET_ZONE) * SCALE + dy) * width + (x + QUIET_ZONE) * SCALE + dx) * 4;
          data.fill(0, offset, offset + 3);
        }
      }
    }
  }
  return { data, width };
}

function decode(bytes: Uint8Array): { bytes: number[]; version: number; eci: number[] } | null {
  const { data, width } = pixels(upnQrSymbol(bytes));
  const code = jsQR(data, width, width, { inversionAttempts: 'dontInvert' });
  if (code === null) return null;
  const eci = code.chunks.flatMap((chunk) => ('assignmentNumber' in chunk ? [chunk.assignmentNumber] : []));
  return { bytes: code.binaryData, version: code.version, eci };
}

/** Deterministic bytes from the ISO 8859-2 range the standard uses, so each payload masks differently. */
function sample(length: number, seed: number): Uint8Array {
  let state = seed;
  return Uint8Array.from({ length }, () => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    const value = state % 191;
    return value < 95 ? 0x20 + value : 0xa0 + (value - 95);
  });
}

describe('upnQrSymbol', () => {
  it('makes a version 15 symbol, 77 modules a side, with ECI 4 and the bytes as given', () => {
    const bytes = encodeIso88592('UPNQR\n\n\nPlačilo') ?? new Uint8Array();
    const symbol = upnQrSymbol(bytes);
    expect(symbol.size).toBe(77);
    expect(symbol.modules).toHaveLength(77);
    expect(decode(bytes)).toEqual({ bytes: [...bytes], version: 15, eci: [4] });
  });

  it('holds up to 411 bytes, the standard limit, and refuses more', () => {
    expect(QR_BYTE_CAPACITY).toBe(411);
    const full = sample(411, 7);
    expect(decode(full)?.bytes).toEqual([...full]);
    expect(() => upnQrSymbol(sample(412, 7))).toThrow(RangeError);
  });

  it.each(Array.from({ length: 24 }, (_, index) => [index * 17 + 3, index + 1]))('decodes %i bytes (sample %i)', (length, seed) => {
    const bytes = sample(length, seed);
    expect(decode(bytes)).toEqual({ bytes: [...bytes], version: 15, eci: [4] });
  });

  // The Annex H code printed in the UPN QR standard v1.1 (page 16), sampled module by module into
  // fixtures/upn-qr/annex-h-official.grid. Its 400 bytes are our Annex H text and 208 spaces of reserve.
  it("reproduces the standard's own Annex H symbol, module for module", () => {
    const fixtures = new URL('../../../../fixtures/upn-qr/', import.meta.url);
    const text = `${readFileSync(new URL('annex-h-rf.txt', fixtures), 'utf8')}${' '.repeat(208)}`;
    const official = readFileSync(new URL('annex-h-official.grid', fixtures), 'utf8').trimEnd().split('\n');
    const symbol = upnQrSymbol(encodeIso88592(text) ?? new Uint8Array());
    expect(symbol.modules.map((row) => row.map((dark) => (dark ? '1' : '0')).join(''))).toEqual(official);
  });

  it('is the same symbol for the same bytes', () => {
    const bytes = sample(200, 99);
    expect(upnQrSymbol(bytes)).toEqual(upnQrSymbol(bytes));
  });
});
