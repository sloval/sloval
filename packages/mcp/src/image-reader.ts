import { Worker } from 'node:worker_threads';
import { ImageError } from './image.ts';
import type { ImageWorkerReply } from './image-worker.ts';

// Reads the QR codes in an image in a worker thread (image-worker.ts), one image at a time. An image is
// untrusted, and decoding one is work its bytes decide: a crafted JPEG of a few hundred KB can keep
// jpeg-js busy for minutes. So the worker is stopped after a time limit, and the caller's thread, which
// serves every other request, never decodes an image itself. The worker is also stopped after any
// failure that isn't a bad image, so the next image gets a fresh zxing.

/** How long one image may take. A 25-megapixel photo takes about a second. */
export const TIME_LIMIT_MS = 10_000;

/** How many images may be read or waiting at once; more are refused rather than kept in memory. */
export const MAX_WAITING = 4;

const tooSlow = (limitMs: number): string => `Reading the image took over ${limitMs / 1000} seconds, so it was stopped. Scale it down, or crop it to the code.`;
const BUSY = 'The image reader is busy with other images; try again in a moment.';
const TOO_MUCH_MEMORY = 'Reading the image took too much memory, so it was stopped. Scale it down, or crop it to the code.';

const source = import.meta.url.endsWith('.ts');
const WORKER_URL = new URL(source ? './image-worker.ts' : './image-worker.js', import.meta.url);
// Node runs TypeScript itself from 22.18; tests on an earlier Node need the flag for the source.
const typescript = (process.features as { typescript?: unknown }).typescript;
const EXEC_ARGV = source && !typescript ? ['--experimental-strip-types'] : undefined;

export interface ImageCodes {
  readonly width: number;
  readonly height: number;
  /** The contents of the QR codes found, as bytes, in the order zxing found them. */
  readonly codes: readonly Uint8Array[];
}

let worker: Worker | undefined;
let queue: Promise<unknown> = Promise.resolve();
let waiting = 0;

function startWorker(): Worker {
  if (worker === undefined) {
    // The heap limit stops a decoder that builds too many objects; typed arrays are limited by the
    // checks in image.ts before decoding.
    const started = new Worker(WORKER_URL, { resourceLimits: { maxOldGenerationSizeMb: 1024 }, ...(EXEC_ARGV === undefined ? {} : { execArgv: EXEC_ARGV }) });
    // Between jobs, an error is only logged, as an unheard one would end the process, and a worker that
    // stops is replaced on the next job.
    started.on('error', (error) => {
      console.error(`sloval: the image worker failed: ${error.message}`);
    });
    started.once('exit', () => {
      if (worker === started) worker = undefined;
    });
    // A waiting worker doesn't keep the process alive; a job's timer does.
    started.unref();
    worker = started;
  }
  return worker;
}

function run(bytes: Uint8Array, timeLimitMs: number): Promise<ImageCodes> {
  return new Promise((resolve, reject) => {
    const current = startWorker();
    // The handlers run only after the timer below is set.
    const settle = (stop: boolean): void => {
      clearTimeout(timer);
      current.off('message', onMessage);
      current.off('error', onError);
      current.off('exit', onExit);
      if (stop) {
        if (worker === current) worker = undefined;
        void current.terminate();
      }
    };
    const onMessage = (reply: ImageWorkerReply): void => {
      switch (reply.kind) {
        case 'codes':
          settle(false);
          resolve({ width: reply.width, height: reply.height, codes: reply.codes });
          return;
        case 'image-error':
          settle(false);
          reject(new ImageError(reply.message));
          return;
        case 'fault':
          settle(true);
          reject(new Error(reply.message));
      }
    };
    const onError = (error: Error & { code?: string }): void => {
      settle(true);
      reject(error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? new ImageError(TOO_MUCH_MEMORY) : error);
    };
    const onExit = (code: number): void => {
      settle(true);
      reject(new Error(`The image worker stopped with exit code ${code}.`));
    };
    const timer = setTimeout(() => {
      settle(true);
      reject(new ImageError(tooSlow(timeLimitMs)));
    }, timeLimitMs);
    current.on('message', onMessage);
    current.on('error', onError);
    current.on('exit', onExit);
    current.postMessage(bytes);
  });
}

/**
 * Decodes a PNG or JPEG image and reads its QR codes, in the worker. Rejects with an ImageError, whose
 * message is ours and can go to the client, for a bad, too large or too slow image; any other error is
 * a fault to log.
 */
export function readImageCodes(bytes: Uint8Array, timeLimitMs = TIME_LIMIT_MS): Promise<ImageCodes> {
  if (waiting >= MAX_WAITING) return Promise.reject(new ImageError(BUSY));
  waiting++;
  const job = queue.then(() => run(bytes, timeLimitMs)).finally(() => {
    waiting--;
  });
  queue = job.catch(() => undefined);
  return job;
}
