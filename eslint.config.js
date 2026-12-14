// @ts-check
import { builtinModules } from 'node:module';
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

const PURE_CORE = 'packages/core, the EN 16931 data and the lookup calendar are pure: no network, filesystem or clock. Take data and dates as arguments.';

export default defineConfig(
  { ignores: ['**/dist/', '**/coverage/', 'docs/', '.cache/'] },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },
  { files: ['**/*.js'], extends: [tseslint.configs.disableTypeChecked] },
  {
    name: 'sloval/pure-core',
    files: ['packages/core/src/**/*.ts', 'packages/en16931-data/src/**/*.ts', 'packages/lookup/src/calendar/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [...builtinModules, 'undici', 'axios', 'node-fetch', 'got', 'ky', 'ws'].map((name) => ({
            name,
            message: PURE_CORE,
          })),
          patterns: [{ regex: '^node:', message: PURE_CORE }],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'process', 'performance'].map((name) => ({
          name,
          message: PURE_CORE,
        })),
      ],
      'no-restricted-syntax': [
        'error',
        { selector: 'ImportExpression', message: PURE_CORE },
        { selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']", message: PURE_CORE },
        { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: PURE_CORE },
        { selector: "CallExpression[callee.name='Date']", message: PURE_CORE },
        { selector: "MemberExpression[object.name='Temporal'][property.name='Now']", message: PURE_CORE },
      ],
    },
  },
);
