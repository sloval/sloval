import { describe, expect, it } from 'vitest';
import { corpus } from '../../test/corpus.ts';
import { checkSchema } from '../schema.ts';

describe('the KoSIT comparison corpus', () => {
  const documents = corpus();

  it('names every document uniquely', () => {
    const names = documents.map((document) => document.name);
    expect(new Set(names).size).toBe(names.length);
  });

  // KoSIT stops at XSD errors and runs no business rules, so every document must pass the XSD.
  it.each(documents.map((document) => [document.name, document.xml]))('%s passes the UBL XSD', (_name, xml) => {
    expect(checkSchema(xml).problems).toEqual([]);
  });
});
