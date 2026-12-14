import { readdirSync, readFileSync } from 'node:fs';
import * as z from 'zod';
import { describe, expect, it } from 'vitest';
import { Invoice } from './invoice.ts';

const fixtures = new URL('../../../../fixtures/model/', import.meta.url);
const fixtureNames = readdirSync(fixtures).filter((name) => name.endsWith('.json'));

const line = {
  id: '1',
  quantity: '1',
  unitCode: 'C62',
  netAmount: 10000,
  price: { netPrice: '100' },
  vat: { categoryCode: 'S', rate: '22' },
  item: { name: 'Storitev' },
};

const minimal = {
  number: 'R-1',
  issueDate: '2026-10-14',
  typeCode: '380',
  currencyCode: 'EUR',
  seller: { name: 'Prodajalec d.o.o.', address: { countryCode: 'SI' } },
  buyer: { name: 'Kupec d.o.o.', address: { countryCode: 'SI' } },
  totals: { lineNetTotal: 10000, totalWithoutVat: 10000, totalWithVat: 12200, amountDue: 12200 },
  vatBreakdown: [{ taxableAmount: 10000, taxAmount: 2200, categoryCode: 'S', rate: '22' }],
  lines: [line],
} satisfies Invoice;

function issuePaths(data: unknown): string[] {
  return (Invoice.safeParse(data).error?.issues ?? []).map((issue) => issue.path.join('.'));
}

describe('Invoice', () => {
  it('finds the five sample invoices', () => {
    expect(fixtureNames).toHaveLength(5);
  });

  it.each(fixtureNames)('parses fixtures/model/%s', (name) => {
    const data: unknown = JSON.parse(readFileSync(new URL(name, fixtures), 'utf8'));
    expect(Invoice.safeParse(data).error?.issues ?? []).toEqual([]);
  });

  it('parses a minimal invoice', () => {
    expect(issuePaths(minimal)).toEqual([]);
  });

  it.each([
    ['an amount with a fraction of a cent', { ...minimal, totals: { ...minimal.totals, amountDue: 12200.5 } }, 'totals.amountDue'],
    ['a price given as a number', { ...minimal, lines: [{ ...line, price: { netPrice: 100 } }] }, 'lines.0.price.netPrice'],
    ['a decimal with a comma', { ...minimal, lines: [{ ...line, quantity: '1,5' }] }, 'lines.0.quantity'],
    ['an impossible date', { ...minimal, issueDate: '2026-02-30' }, 'issueDate'],
    ['an unknown field', { ...minimal, seller: { ...minimal.seller, vatID: 'SI12345678' } }, 'seller'],
    ['an empty required text', { ...minimal, seller: { ...minimal.seller, name: '' } }, 'seller.name'],
    ['an invoice without lines', { ...minimal, lines: [] }, 'lines'],
  ])('rejects %s', (_, data, path) => {
    expect(issuePaths(data)).toEqual([path]);
  });

  it('accepts a code outside its code list, which validation reports instead', () => {
    const data = {
      ...minimal,
      vatBreakdown: [{ taxableAmount: 10000, taxAmount: 0, categoryCode: 'E', rate: '0', exemptionReasonCode: 'E' }],
    };
    expect(issuePaths(data)).toEqual([]);
  });

  it('matches the committed JSON Schema', async () => {
    const schema = `${JSON.stringify(z.toJSONSchema(Invoice), null, 2)}\n`;
    await expect(schema).toMatchFileSnapshot('../../schema/invoice.schema.json');
  });
});
