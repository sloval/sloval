import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CONFIGURATION, runtimeImage, VALIDATOR } from '../scripts/kosit-lib.ts';

// The KoSIT container (services/kosit) must run the validator and configuration that the command-line
// checks use, so what CI checks is what the hosted side runs.
const dockerfile = readFileSync(new URL('../services/kosit/Dockerfile', import.meta.url), 'utf8');
const added = [...dockerfile.matchAll(/^ADD --checksum=sha256:([0-9a-f]{64})\b.*?\\\n\s+(https:\S+)/gms)].map(([, sha256, url]) => ({ url, sha256 }));

describe('the KoSIT container', () => {
  it('pins the same validator and configuration as scripts/kosit-lib.ts', () => {
    expect(added).toEqual(expect.arrayContaining([VALIDATOR, CONFIGURATION]));
    expect(added).toHaveLength(2);
  });

  it('pins its base images and Dockerfile syntax by digest', () => {
    const images = [...dockerfile.matchAll(/^FROM (\S+)/gm), ...dockerfile.matchAll(/^# syntax=(\S+)/gm)].map(([, image]) => image);
    expect(images).toHaveLength(3);
    for (const image of images) expect(image).toMatch(/:[\w.-]+@sha256:[0-9a-f]{64}$/);
  });

  // The weekly check (scripts/peppol-watch.ts) compares the runtime image with the newest build.
  it('runs a Temurin image the weekly check can follow', () => {
    const image = runtimeImage(dockerfile);
    expect(image.repository).toBe('eclipse-temurin');
    expect(image.latestTag).toBe(image.tag.replace(/(\.\d+)*_\d+/, ''));
    expect(() => runtimeImage(dockerfile.replace(`@${image.digest}`, ''))).toThrow(/pinned like/);
  });

  it('downloads nothing it does not check', () => {
    expect(dockerfile.match(/^ADD\b/gm)).toHaveLength(added.length);
    expect(dockerfile).not.toMatch(/\b(curl|wget|apt-get|apk add)\b/);
  });
});
