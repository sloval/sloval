// Runs the KoSIT validator with its Peppol BIS Billing 3.0 configuration: the UBL 2.1 XSD, the
// EN 16931 Schematron and the Peppol Schematron. The validator and configuration are downloaded once
// into .cache/kosit/ and checked against pinned SHA-256 hashes on every run. Needs Java 11 or later.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

export const VALIDATOR = {
  url: 'https://github.com/itplr-kosit/validator/releases/download/v1.6.3/validator-1.6.3-standalone.jar',
  sha256: '799e64befca97d4080e03608c80b85dd5a5ecc5f4ae4f35d1116ec2855b9a7c9',
};
// KoSIT's configuration for Peppol BIS 3.0.21 (May 2026). The sources and tests follow the 3.0.22 hotfix
// (docs/sources/peppol-bis-3/, scripts/peppol-sources.ts), which changes only PEPPOL-EN16931-P0112; KoSIT has
// no configuration for it yet.
export const CONFIGURATION = {
  url: 'https://github.com/itplr-kosit/validator-configuration-bis/releases/download/release-3.0.21/validation-configuration-bis-3.0.21.zip',
  sha256: '399395de5f6240a76ccc5751e4ee9dd329e37f5f7cfe4ee5c93188294ce8cd68',
};

/** The official Temurin image the KoSIT container runs, pinned by version tag and digest. */
export interface RuntimeImage {
  readonly repository: string;
  readonly tag: string;
  readonly digest: string;
  /** The image variant, such as `-jre-noble`. */
  readonly variant: string;
  /** The tag that follows the newest build of the same Java version and variant, such as `21-jre-noble`. */
  readonly latestTag: string;
}

/** Reads the runtime image from services/kosit/Dockerfile: its last FROM line. */
export function runtimeImage(dockerfile: string): RuntimeImage {
  const from = [...dockerfile.matchAll(/^FROM (\S+)/gm)].at(-1)?.[1] ?? '';
  const groups = /^(?<repository>[\w.-]+):(?<tag>(?<major>\d+)(?:\.\d+)*_\d+(?<variant>-[\w.-]+))@(?<digest>sha256:[0-9a-f]{64})$/.exec(from)?.groups;
  const { repository, tag, major, variant, digest } = groups ?? {};
  if (repository === undefined || tag === undefined || major === undefined || variant === undefined || digest === undefined) {
    throw new Error(`Expected the KoSIT container to run an official image pinned like eclipse-temurin:21.0.12_8-jre-noble@sha256:…, found: ${from}`);
  }
  return { repository, tag, digest, variant, latestTag: `${major}${variant}` };
}

export const root = resolve(import.meta.dirname, '..');
export const cache = join(root, '.cache', 'kosit');

// Turns off Java's hardware-accelerated Base64 code. On x86-64 CPUs with AVX-512 VBMI, a short base64
// string makes its decoder corrupt memory in JDK 17, 21, 25 and 27 builds without the fix of 2026-11-17
// (CVE-2026-114938; on 21, builds before 21.0.13.1). The container's Java has the fix, but the local one
// may not, and `pnpm kosit` may be given an invoice from outside. Java 11 and later accept the flag.
const JAVA_OPTIONS = ['-XX:-UseBASE64Intrinsics'];

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Downloads a pinned file once; the cached copy is checked against its hash on every run. */
async function fetchPinned(source: { url: string; sha256: string }, target: string): Promise<void> {
  if (!existsSync(target)) {
    const response = await fetch(source.url);
    if (!response.ok) throw new Error(`Download failed (${response.status}): ${source.url}`);
    writeFileSync(target, Buffer.from(await response.arrayBuffer()));
  }
  const hash = sha256(readFileSync(target));
  if (hash !== source.sha256) {
    rmSync(target);
    throw new Error(`Unexpected SHA-256 ${hash} for ${source.url}; the file was removed.`);
  }
}

export interface KositMessage {
  readonly level: string;
  readonly code: string;
  readonly text: string;
}

export interface KositResult {
  readonly acceptable: boolean;
  readonly messages: readonly KositMessage[];
}

function decode(text: string): string {
  return text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&');
}

/** The rule messages in a KoSIT report (rep:message elements). */
function messages(report: string): KositMessage[] {
  return [...report.matchAll(/<rep:message\b([^>]*)>([^<]*)<\/rep:message>/g)].map(([, attributes = '', text = '']) => ({
    level: /\blevel="([^"]*)"/.exec(attributes)?.[1] ?? '?',
    code: /\bcode="([^"]*)"/.exec(attributes)?.[1] ?? '',
    text: decode(text.trim()),
  }));
}

/** Downloads the pinned validator and configuration once, checks them, and unpacks the configuration afresh. */
async function prepareKosit(): Promise<{ jar: string; configuration: string }> {
  mkdirSync(cache, { recursive: true });
  const jar = join(cache, basename(VALIDATOR.url));
  const zip = join(cache, basename(CONFIGURATION.url));
  const configuration = join(cache, basename(CONFIGURATION.url, '.zip'));
  await fetchPinned(VALIDATOR, jar);
  await fetchPinned(CONFIGURATION, zip);
  rmSync(configuration, { recursive: true, force: true });
  execFileSync('unzip', ['-q', zip, '-d', configuration]);
  return { jar, configuration };
}

export interface KositDaemon {
  readonly url: string;
  stop(): void;
}

/** Starts the pinned validator as a daemon on 127.0.0.1, as services/kosit runs it, and waits until it answers. */
export async function startKositDaemon(port: number): Promise<KositDaemon> {
  const url = `http://127.0.0.1:${port}`;
  const answers = async (): Promise<boolean> => {
    try {
      return (await fetch(`${url}/server/health`, { signal: AbortSignal.timeout(2000) })).ok;
    } catch {
      return false;
    }
  };
  // Otherwise the health check below could pass against whatever already listens there.
  if (await answers()) throw new Error(`Something already answers on ${url}.`);
  const { jar, configuration } = await prepareKosit();
  const daemon = spawn(
    'java',
    [...JAVA_OPTIONS, '-jar', jar, '--scenarios', join(configuration, 'scenarios.xml'), '--repository', configuration, '--daemon', '--disable-gui', '--host', '127.0.0.1', '--port', String(port)],
    { stdio: ['ignore', 'ignore', 'inherit'] },
  );
  let failed: Error | undefined;
  daemon.on('error', (error) => {
    failed = error;
  });
  const stop = (): void => {
    daemon.kill();
  };
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (failed !== undefined) throw new Error(`The KoSIT daemon could not be started: ${failed.message}`);
    if (daemon.exitCode !== null || daemon.signalCode !== null) throw new Error(`The KoSIT daemon stopped (${daemon.signalCode ?? `exit code ${daemon.exitCode}`}).`);
    if (await answers()) return { url, stop };
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  stop();
  throw new Error('The KoSIT daemon did not start within a minute.');
}

/** Validates files with KoSIT, returning each file's result by its path. */
export async function runKosit(files: readonly string[]): Promise<Map<string, KositResult>> {
  // KoSIT names each report after its file, so two files with the same name would share a report.
  const names = files.map((file) => basename(file));
  const duplicate = names.find((name, index) => names.indexOf(name) !== index);
  if (duplicate !== undefined) throw new Error(`Two files are named ${duplicate}; KoSIT would write one report for both.`);

  const { jar, configuration } = await prepareKosit();
  const reports = join(cache, 'reports');
  rmSync(reports, { recursive: true, force: true });
  mkdirSync(reports);
  let output: string;
  try {
    output = execFileSync('java', [...JAVA_OPTIONS, '-jar', jar, '-s', join(configuration, 'scenarios.xml'), '-r', configuration, '-o', reports, ...files], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    // KoSIT exits with the number of rejected files; the reports say which and why.
    if (typeof error !== 'object' || error === null || !('stdout' in error)) throw error;
    output = String(error.stdout);
  }

  const results = new Map<string, KositResult>();
  for (const file of files) {
    const reportFile = join(reports, `${basename(file, '.xml')}-report.xml`);
    if (!existsSync(reportFile)) {
      console.error(output);
      throw new Error(`KoSIT wrote no report for ${file}.`);
    }
    const report = readFileSync(reportFile, 'utf8');
    results.set(file, { acceptable: report.includes('<rep:assessment><rep:accept>'), messages: messages(report) });
  }
  return results;
}
