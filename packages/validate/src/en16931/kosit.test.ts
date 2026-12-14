import { readFileSync } from 'node:fs';
import { readUbl } from '@sloval/core';
import { describe, expect, it } from 'vitest';
import { corpus } from '../../test/corpus.ts';
import { checkSchema } from '../schema.ts';
import { runRules } from './engine.ts';
import { EN16931_RULES } from './rules/index.ts';

// Compares our EN 16931 rules with KoSIT, which runs the official Schematron, on the corpus in
// packages/validate/test/corpus.ts. KoSIT's results are recorded in fixtures/kosit-corpus.json by
// `pnpm kosit:corpus`, which CI re-runs. For every rule we implement, we must report the same
// violations, as many times, as KoSIT does.

interface Recorded {
  readonly acceptable: boolean;
  readonly messages: readonly string[];
}

const recording = JSON.parse(readFileSync(new URL('../../../../fixtures/kosit-corpus.json', import.meta.url), 'utf8')) as Record<string, Recorded>;
const implemented = new Set(EN16931_RULES.map((each) => each.id));
const documents = corpus();

describe('our EN 16931 rules compared with KoSIT', () => {
  it('has a KoSIT recording for exactly the corpus', () => {
    expect(Object.keys(recording).sort()).toEqual(documents.map((document) => document.name).sort());
  });

  it.each(documents.map((document) => [document.name, document.xml]))('%s', (name, xml) => {
    const document = checkSchema(xml).kind === 'ubl-creditnote' ? 'creditnote' : 'invoice';
    const ours = runRules(EN16931_RULES, readUbl(xml).data, { document })
      .map((finding) => `${finding.flag === 'fatal' ? 'error' : 'warning'} ${finding.rule}`)
      .sort();
    const kosit = (recording[name]?.messages ?? []).filter((message) => implemented.has(message.split(' ')[1] ?? '')).sort();
    expect(ours).toEqual(kosit);
  });
});
