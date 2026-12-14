import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { prepareZXingModule, purgeZXingModule, readBarcodes, ZXING_WASM_SHA256 } from 'zxing-wasm/reader';
import type { Pixels } from './png-read.ts';

// Finds and reads the QR codes in an image with zxing-wasm, zxing-cpp compiled to WebAssembly. By
// default zxing-wasm downloads its WASM from a CDN, so we load the one in the installed package
// instead. Its SHA-256 is checked against the one the package records, which catches a WASM that
// doesn't belong to the JavaScript around it; the lockfile's hashes guard the package itself. It loads
// on first use, so the server starts as quickly as before. It runs in image-worker.ts's thread.

/** The most QR codes read from one image. */
export const MAX_QR_CODES = 10;

let ready: Promise<unknown> | undefined;

function load(): Promise<unknown> {
  ready ??= (async () => {
    const wasmBinary = readFileSync(createRequire(import.meta.url).resolve('zxing-wasm/reader/zxing_reader.wasm'));
    if (createHash('sha256').update(wasmBinary).digest('hex') !== ZXING_WASM_SHA256) {
      throw new Error("zxing-wasm's WASM file doesn't match the SHA-256 the package records for it.");
    }
    return prepareZXingModule({ overrides: { wasmBinary }, fireImmediately: true });
  })().catch((error: unknown) => {
    ready = undefined;
    throw error;
  });
  return ready;
}

/** The contents of the QR codes found in the image, as bytes, in the order zxing finds them. */
export async function readQrCodes(pixels: Pixels): Promise<Uint8Array[]> {
  await load();
  // zxing reads any object with width, height and RGBA data as image data.
  let results;
  try {
    results = await readBarcodes(pixels, {
      formats: ['QRCode'],
      tryHarder: true,
      tryRotate: true,
      tryInvert: true,
      tryDownscale: true,
      maxNumberOfSymbols: MAX_QR_CODES,
    });
  } catch (error) {
    // A failure inside the WASM may leave its memory corrupt, so the next image gets a new module.
    purgeZXingModule();
    ready = undefined;
    throw error;
  }
  return results.filter((result) => result.isValid).map((result) => result.bytes);
}
