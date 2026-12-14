import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { termAt, termName } from './terms.ts';

describe('termAt', () => {
  it.each([
    [['buyer', 'name'], 'BT-44'],
    [['buyer'], 'BG-7'],
    [['lines'], 'BG-25'],
    [['lines', 0, 'netAmount'], 'BT-131'],
    [['lines', 2, 'item', 'classifications', 0, 'schemeId'], 'BT-158-1'],
    [['vatBreakdown'], 'BG-23'],
    [['totals', 'amountDue'], 'BT-115'],
    [['si', 'routing', 'buyerIban'], 'NBT-010'],
    [['seller', 'address', 'unknown'], 'BG-5'],
  ])('finds the term at %j', (path, term) => {
    expect(termAt(path)).toBe(term);
  });

  it.each([[['unknown']], [['toString']], [[]]])('finds no term at %j', (path) => {
    expect(termAt(path)).toBeUndefined();
  });
});

describe('termName', () => {
  it('names a term in English and Slovene', () => {
    expect(termName('BT-44')).toEqual({ en: 'Buyer name', sl: 'Naziv kupca' });
    expect(termName('BG-23')).toEqual({ en: 'VAT breakdown', sl: 'Razčlenitev DDV' });
    expect(termName('NBT-013')).toEqual({ en: 'Buyer tax registration number', sl: 'Davčna številka prejemnika' });
  });

  it('has a name in each language for every term in the model, apart from those the e-SLOG manual lacks', () => {
    const terms = new Set<string>();
    const walk = (value: unknown): void => {
      if (typeof value === 'string') for (const [id] of value.matchAll(/N?B[TG]-\d+(?:-\d+)?/g)) terms.add(id);
      else if (typeof value === 'object' && value !== null) Object.values(value).forEach(walk);
    };
    walk(JSON.parse(readFileSync(new URL('../../schema/invoice.schema.json', import.meta.url), 'utf8')));
    const withoutEnglish = [...terms].filter((id) => termName(id).en === undefined);
    const withoutSlovene = [...terms].filter((id) => termName(id).sl === undefined).sort();
    expect(withoutEnglish).toEqual([]);
    expect(withoutSlovene).toEqual(['BG-24', 'BT-122', 'BT-123', 'BT-124', 'BT-125', 'BT-125-1', 'BT-125-2']);
  });
});
