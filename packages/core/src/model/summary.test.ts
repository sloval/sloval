import { describe, expect, it } from 'vitest';
import { loadFixture } from '../../test/eslog-support.ts';
import { formatCents, subtractDecimals } from './money.ts';
import { summarizeInvoice } from './summary.ts';

describe('summarizeInvoice', () => {
  it('summarises the official e-SLOG sample', () => {
    expect(summarizeInvoice(loadFixture('eslog-sample.json'))).toBe(
      [
        'Commercial invoice TOSL110, issued 2013-04-10, due 2013-05-10.',
        'Seller: SellerCompany (NL16356706).',
        'Buyer: BuyerCompany ltd (DK16356607).',
        '3 lines: 4000.00 DKK without VAT, VAT 675.00 DKK, 4675.00 DKK with VAT.',
        'VAT S 25%: 375.00 DKK on 1500.00 DKK.',
        'VAT S 12%: 300.00 DKK on 2500.00 DKK.',
        'Amount due: 2337.50 DKK.',
        'Pay to DK1212341234123412 with reference Payref1.',
      ].join('\n'),
    );
  });

  it('names a credit note', () => {
    expect(summarizeInvoice(loadFixture('ubl-credit-note.json')).split('\n')[0]).toBe(
      'Credit note HB-0117, issued 2017-11-13.',
    );
  });
});

describe('formatCents', () => {
  it.each([
    [0, '0.00'],
    [5, '0.05'],
    [233750, '2337.50'],
    [-150000, '-1500.00'],
    [-5, '-0.05'],
  ])('formats %d as %s', (cents, text) => {
    expect(formatCents(cents)).toBe(text);
  });
});

describe('subtractDecimals', () => {
  it.each([
    ['12.25', '10.5', '1.75'],
    ['10', '10', '0'],
    ['10.0', '10', '0.0'],
    ['1', '2.5', '-1.5'],
    ['-1.5', '-2', '0.5'],
    ['0.001', '0.0005', '0.0005'],
    ['123456789012345678901', '1', '123456789012345678900'],
  ])('%s - %s = %s', (a, b, difference) => {
    expect(subtractDecimals(a, b)).toBe(difference);
  });
});
