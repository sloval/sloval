import { parentPort } from 'node:worker_threads';
import { decodeImage, ImageError } from './image.ts';
import { readQrCodes } from './qr-read.ts';

// Decodes an image and reads its QR codes in a worker thread, so that a hostile image can't block the
// server: image-reader.ts stops this thread when it takes too long, or when it fails in a way that might
// have left zxing's WASM memory corrupt.

/** What the worker answers: the codes, our message for a bad image, or a fault to log. */
export type ImageWorkerReply =
  | { readonly kind: 'codes'; readonly width: number; readonly height: number; readonly codes: Uint8Array[] }
  | { readonly kind: 'image-error'; readonly message: string }
  | { readonly kind: 'fault'; readonly message: string };

const port = parentPort;
if (port === null) throw new Error('image-worker.ts runs only as a worker thread.');

port.on('message', (bytes: Uint8Array) => {
  void (async (): Promise<ImageWorkerReply> => {
    try {
      const pixels = decodeImage(bytes);
      return { kind: 'codes', width: pixels.width, height: pixels.height, codes: await readQrCodes(pixels) };
    } catch (error) {
      if (error instanceof ImageError) return { kind: 'image-error', message: error.message };
      return { kind: 'fault', message: error instanceof Error ? error.message : String(error) };
    }
  })().then((reply) => {
    port.postMessage(reply);
  });
});
