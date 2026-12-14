import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import type { SourceFile, SourceFiles } from './build.ts';
import { COMPANY_SOURCES, type SourceId } from './sources.ts';

// Downloads the source files of the company database. Each is written beside its final name and
// renamed when complete, so an interrupted download never passes for a whole file.

/** The PRS CSV is about 130 MB, the largest; by default a file over this is refused. */
const MAX_BYTES = 1024 * 1024 * 1024;
const TIMEOUT_MS = 15 * 60 * 1000;

export class DownloadError extends Error {
  override name = 'DownloadError';
}

export interface DownloadOptions {
  /** The fetch to use; tests pass their own. */
  fetch?: typeof fetch;
  /** The day of the download, YYYY-MM-DD, recorded as when the data was retrieved. */
  today: string;
  /** The largest file accepted, in bytes; 1 GiB unless given. */
  maxBytes?: number;
}

async function download(id: SourceId, directory: string, options: DownloadOptions): Promise<SourceFile> {
  const { url } = COMPANY_SOURCES[id];
  const path = join(directory, basename(new URL(url).pathname));
  const partial = `${path}.part`;
  let response: Response;
  try {
    response = await (options.fetch ?? fetch)(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    throw new DownloadError(`${COMPANY_SOURCES[id].title} couldn't be downloaded from ${url}.`, { cause: error });
  }
  if (!response.ok || response.body === null) throw new DownloadError(`${COMPANY_SOURCES[id].title}: ${url} answered HTTP ${String(response.status)}.`);
  const maxBytes = options.maxBytes ?? MAX_BYTES;
  const tooLarge = () => new DownloadError(`${COMPANY_SOURCES[id].title} is larger than ${String(maxBytes)} bytes.`);
  if (Number(response.headers.get('content-length') ?? 0) > maxBytes) {
    await response.body.cancel();
    throw tooLarge();
  }
  let received = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      received += chunk.length;
      callback(received > maxBytes ? tooLarge() : null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(response.body as ReadableStream<Uint8Array>), limit, createWriteStream(partial));
  } catch (error) {
    await rm(partial, { force: true });
    if (error instanceof DownloadError) throw error;
    throw new DownloadError(`${COMPANY_SOURCES[id].title} couldn't be downloaded from ${url}.`, { cause: error });
  }
  await rename(partial, path);
  const file: SourceFile = { path, retrieved: options.today };
  const modified = Date.parse(response.headers.get('last-modified') ?? '');
  if (!Number.isNaN(modified)) file.modified = new Date(modified).toISOString();
  return file;
}

/** Downloads every source file into a directory, one after another, and says where each is. */
export async function downloadCompanySources(directory: string, options: DownloadOptions): Promise<SourceFiles> {
  await mkdir(directory, { recursive: true });
  const files: Partial<SourceFiles> = {};
  for (const id of Object.keys(COMPANY_SOURCES) as SourceId[]) files[id] = await download(id, directory, options);
  return files as SourceFiles;
}
