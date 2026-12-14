import { defaultClientConditions, defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';

// Workspace packages export their TypeScript source under the @sloval/source condition, so tests
// run against source without a build. Published builds resolve to dist as usual.
const SOURCE = '@sloval/source';

export default defineConfig({
  resolve: { conditions: [SOURCE, ...defaultClientConditions] },
  ssr: { resolve: { conditions: [SOURCE, ...defaultServerConditions] } },
  test: {
    include: ['packages/*/src/**/*.test.ts', 'test/**/*.test.ts'],
    // Downloads OpenPeppol's examples and Schematron, which the repository doesn't carry.
    globalSetup: ['test/global-setup.ts'],
  },
});
