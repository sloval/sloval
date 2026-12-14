// Checks whether Peppol has published a newer BIS Billing 3.0 release than the one this repo uses.
// Peppol releases new rules about every six months (May and November), each mandatory a few months
// later, and nothing else would notice: our tests keep passing against the old rules. Usage:
//
//   pnpm peppol-watch
//
// It compares the Peppol version in docs/sources/peppol-bis-3/ (the folder of the release whose CEN
// Schematron is there, and whose other files scripts/peppol-sources.ts pins) with the newest one in the official
// release notes, and the KoSIT configuration pinned in scripts/kosit-lib.ts with KoSIT's newest release.
// It also checks the Java image the KoSIT container runs (services/kosit/Dockerfile): it is pinned by
// digest, so it gets Java and Ubuntu security fixes only when the pin moves.
// And it asks PISRS whether ZIERDED, the e-invoicing act that packages/core summarises, has a new
// version, an implementing regulation or a planned change, any of which may change the topics.
// Last, it looks for new or changed documents on ZBS's site (scripts/zbs-watch-lib.ts).
// Exits non-zero when any is newer, saying what to update. CI runs it weekly.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runtimeImage } from './kosit-lib.ts';
import { zbsChanges } from './zbs-watch-lib.ts';

const RELEASE_NOTES = 'https://docs.peppol.eu/poacc/billing/3.0/release-notes/';
const KOSIT_RELEASES = 'https://api.github.com/repos/itplr-kosit/validator-configuration-bis/releases/latest';
const DOCKER_HUB = 'https://hub.docker.com/v2/namespaces/library/repositories/';
const DOCKER_REGISTRY = 'https://registry-1.docker.io/v2/library/';
const DOCKER_AUTH = 'https://auth.docker.io/token?service=registry.docker.io';
const PISRS = 'https://pisrs.si/api/';

// ZIERDED in PISRS: the Act's record and its text's one version, the original (docs/sources/zierded/).
const ZIERDED_ID = 'ZAKO9033';
const ZIERDED_ELEMENT = 85973677;
const ZIERDED_VERSIONS = [392585552];
// The date the Act applies from (Art. 28), which an amendment could move.
const ZIERDED_APPLIES_FROM = '2028-01-01';
// Implementing regulations already reflected in the topics, by PISRS id (or name, if it has none). Art. 27 calls for the minister
// of finance's, due by 6 December 2026.
const ZIERDED_REGULATIONS: readonly string[] = [];

const root = resolve(import.meta.dirname, '..');

function pinnedPeppolVersion(): string {
  const folders = readdirSync(join(root, 'docs', 'sources', 'peppol-bis-3'));
  const versions = folders.map((name) => /^peppol-bis-invoice-3-(\d+\.\d+\.\d+.*)$/.exec(name)?.[1]).filter((version) => version !== undefined);
  const [version, ...others] = versions;
  if (version === undefined || others.length > 0) throw new Error(`Expected one Peppol source folder, found: ${folders.join(', ')}`);
  return version;
}

function pinnedKositRelease(): string {
  const release = /validator-configuration-bis\/releases\/download\/(release-[^/]+)\//.exec(readFileSync(join(root, 'scripts', 'kosit-lib.ts'), 'utf8'))?.[1];
  if (release === undefined) throw new Error('No pinned KoSIT configuration found in scripts/kosit-lib.ts.');
  return release;
}

interface HubTag {
  readonly name?: string;
  readonly digest?: string;
}

interface ImageIndex {
  readonly digest: string;
  /** The image for each platform in WATCHED_PLATFORMS. */
  readonly images: readonly (string | undefined)[];
}

// The platforms a server would run the container on. An image index (the digest the Dockerfile pins)
// changes whenever Docker Hub adds or rebuilds any platform's image, so only these are compared.
const WATCHED_PLATFORMS = ['linux/amd64', 'linux/arm64'];
const IMAGE_INDEX = ['application/vnd.oci.image.index.v1+json', 'application/vnd.docker.distribution.manifest.list.v2+json'].join(', ');

async function imageIndex(repository: string, reference: string, token: string): Promise<ImageIndex> {
  const response = await get(`${DOCKER_REGISTRY}${repository}/manifests/${reference}`, { accept: IMAGE_INDEX, authorization: `Bearer ${token}` });
  const digest = response.headers.get('docker-content-digest');
  const { manifests = [] } = (await response.json()) as { manifests?: readonly { digest: string; platform?: { os?: string; architecture?: string } }[] };
  if (digest === null || manifests.length === 0) throw new Error(`No image index found for ${repository}@${reference} on Docker Hub.`);
  const image = (platform: string): string | undefined => manifests.find((manifest) => `${manifest.platform?.os}/${manifest.platform?.architecture}` === platform)?.digest;
  const images = WATCHED_PLATFORMS.map(image);
  // A platform missing from both indexes would compare equal forever, so it fails instead.
  if (images.includes(undefined)) throw new Error(`The image index ${repository}@${reference} has no image for one of ${WATCHED_PLATFORMS.join(', ')}.`);
  return { digest, images };
}

/**
 * The newest build of the container's Java image, from Docker Hub. The tag such as `21-jre-noble`
 * follows it, and the version tag with the same digest names it. Only the runtime image is checked:
 * the Dockerfile's Alpine stage and syntax line are used only while building.
 */
async function newestImage(): Promise<{ readonly pinned: string; readonly name: string | undefined; readonly digest: string; readonly current: boolean }> {
  const image = runtimeImage(readFileSync(join(root, 'services', 'kosit', 'Dockerfile'), 'utf8'));
  const scope = `repository:library/${image.repository}:pull`;
  const { token } = JSON.parse(await text(`${DOCKER_AUTH}&scope=${encodeURIComponent(scope)}`)) as { token?: string };
  if (token === undefined) throw new Error('Docker Hub gave no token for reading the image index.');
  const [pinnedIndex, newestIndex] = await Promise.all([imageIndex(image.repository, image.digest, token), imageIndex(image.repository, image.latestTag, token)]);
  const pinned = `${image.repository}:${image.tag}`;
  const { digest } = newestIndex;
  if (pinnedIndex.images.join() === newestIndex.images.join()) return { pinned, name: pinned, digest, current: true };
  const tags = `${DOCKER_HUB}${image.repository}/tags`;
  const { results = [] } = JSON.parse(await text(`${tags}?name=${encodeURIComponent(image.variant.slice(1))}&ordering=last_updated&page_size=100`)) as { results?: readonly HubTag[] };
  const version = results.find((tag) => tag.digest === digest && tag.name !== image.latestTag && tag.name?.endsWith(image.variant) === true);
  return { pinned, name: version?.name === undefined ? undefined : `${image.repository}:${version.name}`, digest, current: false };
}

async function get(url: string, headers: Record<string, string> = {}): Promise<Response> {
  const response = await fetch(url, { headers });
  if (!response.ok) throw new Error(`Fetching ${url} failed (${response.status}).`);
  return response;
}

async function text(url: string, headers: Record<string, string> = {}): Promise<string> {
  return (await get(url, headers)).text();
}

interface PisrsLink {
  readonly idVira?: string;
  readonly naziv?: string;
}

/** What PISRS lists for ZIERDED that the topics in packages/core don't reflect yet. */
async function zierdedChanges(): Promise<string[]> {
  const pisrs = async <T>(path: string): Promise<T> => {
    const { data, error } = JSON.parse(await text(PISRS + path)) as { data?: T; error?: unknown };
    if (data === undefined || data === null || (error !== null && error !== undefined)) {
      throw new Error(`PISRS answered ${PISRS + path} without data (error: ${JSON.stringify(error ?? null)}); the API may have changed.`);
    }
    return data;
  };
  const record = await pisrs<{
    evidencniPodatki?: { zbirkaElementID?: number; veljaDo?: string | null; uporabljaOd?: string | null };
    besedilo?: { npbVerzije?: { id: number; naziv: string }[] };
  }>(`rezultat/zbirka/id/${ZIERDED_ID}`);
  const versions = record.besedilo?.npbVerzije;
  if (record.evidencniPodatki?.zbirkaElementID !== ZIERDED_ELEMENT || versions === undefined) throw new Error(`PISRS's record of ${ZIERDED_ID} has changed shape.`);
  const hierarchy = await pisrs<{ podrejeniAktiSi?: PisrsLink[] }>(`povezave/hierarhija-predpis-si/${ZIERDED_ELEMENT}`);
  const planned = await pisrs<{ nacrtovaneSpremembe?: unknown[] }>(`povezave/nacrtovane-spremembe/${ZIERDED_ELEMENT}`);
  const links = await pisrs<Record<string, unknown>>(`povezave/med-si-akti/${ZIERDED_ELEMENT}`);
  if (hierarchy.podrejeniAktiSi === undefined || planned.nacrtovaneSpremembe === undefined) throw new Error(`PISRS's links of ${ZIERDED_ID} have changed shape.`);

  const name = (link: PisrsLink) => `${link.naziv ?? 'unnamed'} (${link.idVira ?? 'no id'})`;
  const changes: string[] = [];
  const newVersions = versions.filter(({ id }) => !ZIERDED_VERSIONS.includes(id));
  if (newVersions.length > 0) changes.push(`a new version of its text (${newVersions.map(({ naziv }) => naziv).join(', ')})`);
  if (record.evidencniPodatki.veljaDo) changes.push(`an end of validity (${record.evidencniPodatki.veljaDo})`);
  if (record.evidencniPodatki.uporabljaOd !== ZIERDED_APPLIES_FROM) changes.push(`a new date it applies from (${record.evidencniPodatki.uporabljaOd ?? 'none'})`);
  const regulations = hierarchy.podrejeniAktiSi.filter((link) => !ZIERDED_REGULATIONS.includes(link.idVira ?? link.naziv ?? ''));
  if (regulations.length > 0) changes.push(`implementing regulations: ${regulations.map(name).join('; ')}`);
  if (planned.nacrtovaneSpremembe.length > 0) changes.push(`${planned.nacrtovaneSpremembe.length} planned change(s)`);
  // Acts that amend, interpret or consolidate it.
  for (const key of ['posegVBesedilo', 'vplivi', 'avtenticnaRazlaga', 'uradnoPreciscenoBesedilo', 'neuradnoPreciscenoBesedilo']) {
    const list = links[key];
    if (!Array.isArray(list)) throw new Error(`PISRS's links of ${ZIERDED_ID} have no ${key}.`);
    if (list.length > 0) changes.push(`${key}: ${(list as PisrsLink[]).map(name).join('; ')}`);
  }
  return changes;
}

async function main(): Promise<void> {
  const pinnedPeppol = pinnedPeppolVersion();
  const pinnedKosit = pinnedKositRelease();

  // The release notes list releases newest first, each under its own heading. A hotfix may have no
  // mandatory date, so only the newest release's own section is searched for one. The version is
  // whatever the first heading says, so that one written in a new way shows up as newer, not skipped.
  const [, heading, section] = /<h2\b[^>]*>\s*Version\s+(.*?)<\/h2>(.*?)(?=<h2\b|$)/s.exec(await text(RELEASE_NOTES)) ?? [];
  const newestPeppol = heading?.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  if (newestPeppol === undefined || section === undefined || !/^\d/.test(newestPeppol)) throw new Error(`No version found in ${RELEASE_NOTES}; the page may have changed.`);
  const mandatory = /Mandatory to use from:\s*(\d{4}-\d{2}-\d{2})/.exec(section.replace(/<[^>]*>/g, ' '))?.[1];

  const token = process.env.GITHUB_TOKEN;
  const release = JSON.parse(await text(KOSIT_RELEASES, token === undefined ? {} : { authorization: `Bearer ${token}` })) as { tag_name?: string };
  const newestKosit = release.tag_name;
  if (newestKosit === undefined) throw new Error(`No release tag found at ${KOSIT_RELEASES}.`);

  console.log(`Peppol BIS Billing 3.0: repo ${pinnedPeppol}, newest published ${newestPeppol}${mandatory === undefined ? ', with no mandatory date given' : `, mandatory from ${mandatory}`}.`);
  console.log(`KoSIT Peppol configuration: repo ${pinnedKosit}, newest ${newestKosit}.`);
  const image = await newestImage();
  console.log(`KoSIT container image: repo ${image.pinned}, newest ${image.name ?? 'unnamed'} (${image.digest})${image.current ? `, the same images for ${WATCHED_PLATFORMS.join(' and ')}` : ''}.`);
  const zierded = await zierdedChanges();
  console.log(`ZIERDED in PISRS: ${zierded.length === 0 ? 'the original text only, as the topics reflect' : zierded.join('; ')}.`);

  // ZBS's is an ordinary website, not an API, so what can't be read there is reported beside the rest.
  const zbs = await zbsChanges();
  if (zbs.failures.length === 0 || zbs.changes.length > 0) console.log(`ZBS's documents: ${zbs.changes.length === 0 ? 'the ones known here' : zbs.changes.join('; ')}.`);

  const outdated: string[] = [];
  if (newestPeppol !== pinnedPeppol) {
    outdated.push(
      `Peppol ${newestPeppol} is published. Put its CEN Schematron in docs/sources/peppol-bis-3/ under the new version's folder, pin its examples and Peppol Schematron in scripts/peppol-sources.ts, update docs/SOURCES.md, regenerate the derived files and check the release notes for rule changes${mandatory === undefined ? ' (its notes give no mandatory date)' : ` before ${mandatory}`}.`,
    );
  }
  if (newestKosit !== pinnedKosit) {
    outdated.push(`KoSIT published ${newestKosit}. Pin it in scripts/kosit-lib.ts and services/kosit/Dockerfile with its SHA-256, and update EXPECTED_MESSAGES if results change.`);
  }
  if (!image.current) {
    const newer = image.name === image.pinned ? `${image.pinned} was rebuilt` : `${image.name ?? 'A newer build'} is out`;
    outdated.push(
      `${newer} (${image.digest}), which may carry Java or Ubuntu security fixes. Pin its tag and digest in services/kosit/Dockerfile; CI rebuilds the container and checks it against the corpus.`,
    );
  }
  if (zierded.length > 0) {
    outdated.push(
      `PISRS lists news for ZIERDED: ${zierded.join('; ')}. Read it, update the topics in packages/core/src/compliance/zierded.ts and ZIERDED_CHECKED, and the sources (docs/sources/zierded/, docs/SOURCES.md) for a new text; then add what you reflected to ZIERDED_VERSIONS or ZIERDED_REGULATIONS here.`,
    );
  }
  if (zbs.changes.length > 0) {
    outdated.push(
      `ZBS's site has changed: ${zbs.changes.join('; ')}. If it concerns UPN QR, purpose codes or payment references, compare it with what sloval follows and update the code, docs/SOURCES.md and the dates in the NOTICE files (for a new purpose code list, scripts/purpose-codes-lib.ts). Then update ZBS_KNOWN or ZBS_FOLLOWED in scripts/zbs-watch-lib.ts.`,
    );
  }
  if (zbs.failures.length > 0) {
    outdated.push(`Part of ZBS's site couldn't be checked: ${zbs.failures.join('; ')}. Run it again; if it keeps failing, look at the pages by hand and fix scripts/zbs-watch-lib.ts.`);
  }
  if (outdated.length > 0) {
    for (const line of outdated) console.error(line);
    process.exit(1);
  }
  console.log('Up to date.');
}

await main();
