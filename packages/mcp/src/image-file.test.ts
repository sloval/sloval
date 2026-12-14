import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The time limit and the stuck reads of imageFile, with a file system that doesn't answer: lstat is
// replaced by one that waits until the test lets it go. A file of its own, so the reads it leaves
// hanging can't hold the slots of other tests.

const fileSystem = vi.hoisted(() => ({ hanging: false, waiting: [] as (() => void)[] }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    lstat: (...args: Parameters<typeof actual.lstat>) =>
      fileSystem.hanging
        ? new Promise((_, reject) => {
            fileSystem.waiting.push(() => {
              reject(new Error('The file system answered at last.'));
            });
          })
        : actual.lstat(...args),
  };
});

const { FILE_TIME_LIMIT_MS, imageFile } = await import('./image.ts');

const photo = fileURLToPath(new URL('../../../fixtures/upn-qr-images/page-photo.jpg', import.meta.url));

afterEach(() => {
  fileSystem.hanging = false;
  for (const answer of fileSystem.waiting.splice(0)) answer();
  vi.useRealTimers();
});

describe('a file system that hangs', () => {
  it('answers in time, says when reads are stuck, and reads again once it answers', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    fileSystem.hanging = true;
    const first = imageFile(photo).catch((error: unknown) => error);
    const second = imageFile(photo).catch((error: unknown) => error);
    // Both places are taken, but not for long yet: busy, not stuck.
    await expect(imageFile(photo)).rejects.toThrow('Other image files are still being read; try again in a moment.');

    await vi.advanceTimersByTimeAsync(FILE_TIME_LIMIT_MS + 1);
    for (const outcome of [await first, await second]) {
      expect(outcome).toMatchObject({ message: 'Reading the file took too long; copy it to a local folder and give that path.' });
    }
    // The two reads still hang, and hold their places.
    await expect(imageFile(photo)).rejects.toThrow(/^Earlier image file reads are stuck on a file system that doesn't answer/);

    // The file system answers: the places are free again.
    fileSystem.hanging = false;
    for (const answer of fileSystem.waiting.splice(0)) answer();
    await vi.advanceTimersByTimeAsync(0);
    vi.useRealTimers();
    expect((await imageFile(photo)).length).toBeGreaterThan(100_000);
  });
});
