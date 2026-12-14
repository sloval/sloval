import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SERVER_VERSION } from '../packages/mcp/src/server.ts';

// What each package publishes to npm. In the workspace, `exports` also offers the TypeScript source
// under the @sloval/source condition; the published package leaves it out (publishConfig), as the
// source isn't published with it. Scoped packages publish as restricted unless `access` is public.
interface Manifest {
  name: string;
  version: string;
  description?: string;
  license: string;
  repository?: { type?: string; url?: string; directory?: string };
  engines?: { node?: string };
  bin?: Record<string, string>;
  mcpName?: string;
  exports: Record<string, Record<string, string>>;
  files: string[];
  publishConfig?: { access?: string; exports?: Record<string, Record<string, string>> };
  scripts: Record<string, string>;
}

const root = new URL('../packages/', import.meta.url);
// Only folders with a package.json, as pnpm reads them: switching branches can leave an ignored dist behind.
const packages = readdirSync(root, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(new URL(`${entry.name}/package.json`, root)))
  .map(({ name }) => ({ folder: name, manifest: JSON.parse(readFileSync(new URL(`${name}/package.json`, root), 'utf8')) as Manifest }));
const tsconfig = (path: string): { compilerOptions?: Record<string, unknown> } =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as { compilerOptions?: Record<string, unknown> };

const withoutSource = (exports: Manifest['exports']): Manifest['exports'] =>
  Object.fromEntries(Object.entries(exports).map(([path, conditions]) => [path, Object.fromEntries(Object.entries(conditions).filter(([condition]) => condition !== '@sloval/source'))]));

describe('the published packages', () => {
  it('are the five we mean to publish', () => {
    expect(packages.map(({ manifest }) => manifest.name).sort()).toEqual(['@sloval/core', '@sloval/en16931-data', '@sloval/lookup', '@sloval/mcp', '@sloval/validate']);
  });

  // They are released together, and the MCP server depends on the exact versions of the others.
  it('share one version', () => {
    expect(new Set(packages.map(({ manifest }) => manifest.version)).size).toBe(1);
  });

  it.each(packages)('$folder publishes publicly, with the exports of the workspace but the source', ({ manifest }) => {
    expect(manifest.publishConfig?.access).toBe('public');
    // As text, so the conditions' order, which decides which one applies, is compared too.
    expect(JSON.stringify(manifest.publishConfig?.exports)).toBe(JSON.stringify(withoutSource(manifest.exports)));
    for (const conditions of Object.values(manifest.publishConfig?.exports ?? {})) {
      for (const target of Object.values(conditions)) expect(target).toMatch(/^\.\/dist\//);
    }
    expect(manifest.files).toContain('dist');
  });

  // npm's trusted publishing and provenance require repository.url to be the repository exactly. On npm,
  // the README's relative links resolve against it and the directory.
  it.each(packages)('$folder has a README, a description and the repository it is published from', ({ folder, manifest }) => {
    expect(existsSync(new URL(`${folder}/README.md`, root))).toBe(true);
    expect(manifest.description).toMatch(/\S/);
    expect(manifest.repository).toEqual({ type: 'git', url: 'git+https://github.com/sloval/sloval.git', directory: `packages/${folder}` });
    expect(manifest.engines?.node).toBe('>=22.16');
  });

  it.each(packages)('$folder carries its licence and notice', ({ folder, manifest }) => {
    expect(existsSync(new URL(`${folder}/LICENSE`, root))).toBe(true);
    expect(manifest.files).toContain('NOTICE');
    expect(manifest.license).toMatch(/^(Apache-2\.0|EUPL-1\.2)\b/);
  });

  // tsc never removes what an earlier build wrote, so a file whose source is gone would be published.
  // Packing builds first, so a package is never packed from an old build.
  it.each(packages)('$folder builds into an empty dist before it is packed', ({ manifest }) => {
    expect(manifest.scripts['build']).toMatch(/^node -e "require\('node:fs'\)\.rmSync\('dist', \{ recursive: true, force: true\b.*\}\)" && tsc -p tsconfig\.build\.json$/);
    expect(manifest.scripts['prepack']).toBe('pnpm run build');
  });

  // npx runs a package's only command, or the one named like the package without its scope ("mcp").
  it('gives the MCP server one command, so `npx -y @sloval/mcp` knows what to run', () => {
    expect(packages.find(({ folder }) => folder === 'mcp')?.manifest.bin).toEqual({ 'sloval-mcp': './dist/bin/stdio.js' });
  });

  // The MCP Registry lists the server by server.json, and checks that the npm package claims the name.
  it('lists the MCP server in the MCP Registry under the name its package claims', () => {
    const mcp = packages.find(({ folder }) => folder === 'mcp')?.manifest;
    const server = JSON.parse(readFileSync(new URL('mcp/server.json', root), 'utf8')) as {
      name: string;
      description: string;
      version: string;
      repository: { url: string; subfolder: string };
      packages: { identifier: string; version: string; environmentVariables?: { name: string }[] }[];
    };
    expect(server.name).toBe(mcp?.mcpName);
    expect(server.name).toBe('io.github.sloval/sloval');
    expect(server.description.length).toBeLessThanOrEqual(100);
    expect(server.repository).toEqual({ url: 'https://github.com/sloval/sloval', source: 'github', subfolder: 'packages/mcp' });
    expect(server.version).toBe(mcp?.version);
    expect(server.packages).toMatchObject([{ registryType: 'npm', identifier: mcp?.name, version: mcp?.version, runtimeHint: 'npx', transport: { type: 'stdio' } }]);
    // The settings the local server reads, no more and no fewer.
    const stdio = readFileSync(new URL('mcp/src/bin/stdio.ts', root), 'utf8');
    const read = [...stdio.matchAll(/process\.env\.(\w+)/g)].map(([, name]) => name);
    expect((server.packages[0]?.environmentVariables ?? []).map(({ name }) => name).sort()).toEqual([...new Set(read)].sort());
  });

  // On npm, relative links resolve against the repository and the package's directory in it.
  it.each(packages)("$folder's README links only to files the repository has", ({ folder }) => {
    const readme = readFileSync(new URL(`${folder}/README.md`, root), 'utf8');
    const targets = [...readme.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)].map(([, target = '']) => target).filter((target) => !/^[a-z]+:/.test(target));
    expect(targets.length).toBeGreaterThan(0);
    for (const target of targets) expect(existsSync(new URL(`${folder}/${target}`, root)), target).toBe(true);
  });

  // The server tells clients its version when they connect.
  it('has the MCP server report the version of its package', () => {
    expect(SERVER_VERSION).toBe(packages.find(({ folder }) => folder === 'mcp')?.manifest.version);
  });

  // The maps would point at the TypeScript source, which isn't published.
  it.each(packages)('$folder writes no source maps', ({ folder }) => {
    for (const path of ['../tsconfig.base.json', `../packages/${folder}/tsconfig.build.json`]) {
      const options = tsconfig(path).compilerOptions ?? {};
      expect(options['sourceMap'], path).toBeUndefined();
      expect(options['declarationMap'], path).toBeUndefined();
      expect(options['inlineSourceMap'], path).toBeUndefined();
    }
  });
});
