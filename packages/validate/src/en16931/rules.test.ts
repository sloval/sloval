import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { runRules } from './engine.ts';
import { OFFICIAL_RULES } from '@sloval/en16931-data';
import { EN16931_RULES, UNCHECKED_RULES } from './rules/index.ts';

const implemented = EN16931_RULES.map((each) => each.id);
const official = Object.keys(OFFICIAL_RULES);

/**
 * Rules KoSIT can't show broken in a UBL document: the UBL XSD requires the term (and KoSIT stops at
 * XSD errors), or, for BR-01, KoSIT's Peppol configuration only applies when BT-24 is Peppol's.
 * They can be broken in e-SLOG or model data, so they are tested on the model below.
 */
const UNREACHABLE_BY_KOSIT: Readonly<Record<string, string>> = {
  'BR-01': 'Without BT-24, no KoSIT Peppol scenario applies.',
  'BR-03': 'The UBL XSD requires cbc:IssueDate.',
  'BR-15': 'The UBL XSD requires cbc:PayableAmount.',
  'BR-16': 'The UBL XSD requires an invoice line.',
  'BR-24': 'The UBL XSD requires cbc:LineExtensionAmount in a line.',
  'BR-31': 'The UBL XSD requires cbc:Amount in an allowance.',
  'BR-36': 'The UBL XSD requires cbc:Amount in a charge.',
  'BR-41': 'The UBL XSD requires cbc:Amount in a line allowance.',
  'BR-43': 'The UBL XSD requires cbc:Amount in a line charge.',
  'BR-46': 'The UBL XSD requires cbc:TaxAmount in a VAT breakdown.',
  'BR-49': 'The UBL XSD requires cbc:PaymentMeansCode.',
  'BR-55': 'The UBL XSD requires the preceding invoice ID.',
};

describe('the EN 16931 rules', () => {
  it('implement official rules, each once', () => {
    expect(implemented.filter((id) => OFFICIAL_RULES[id] === undefined)).toEqual([]);
    expect(new Set(implemented).size).toBe(implemented.length);
    expect(implemented.filter((id) => id in UNCHECKED_RULES)).toEqual([]);
  });

  it('account for every official rule: implemented, or unchecked with a reason', () => {
    const accounted = new Set([...implemented, ...Object.keys(UNCHECKED_RULES)]);
    expect(official.filter((id) => !accounted.has(id))).toEqual([]);
    expect(Object.keys(UNCHECKED_RULES).filter((id) => OFFICIAL_RULES[id] === undefined)).toEqual([]);
  });

  it('are each shown broken by KoSIT in the corpus, or tested on the model here', () => {
    const recording = JSON.parse(readFileSync(new URL('../../../../fixtures/kosit-corpus.json', import.meta.url), 'utf8')) as Record<
      string,
      { messages: readonly string[] }
    >;
    const broken = new Set(Object.values(recording).flatMap((result) => result.messages.map((message) => message.split(' ')[1])));
    expect(implemented.filter((id) => !broken.has(id) && !(id in UNREACHABLE_BY_KOSIT))).toEqual([]);
    expect(Object.keys(UNREACHABLE_BY_KOSIT).filter((id) => broken.has(id))).toEqual([]);
  });
});

describe('rules KoSIT cannot show broken, on model data', () => {
  const line = { id: '1', quantity: '1', unitCode: 'C62', netAmount: 100, price: { netPrice: '1' }, vat: { categoryCode: 'S', rate: '22' }, item: { name: 'X' } };
  const invoice = {
    number: 'R-1',
    issueDate: '2026-10-16',
    typeCode: '380',
    currencyCode: 'EUR',
    processControl: { specificationIdentifier: 'urn:cen.eu:en16931:2017' },
    seller: { name: 'S', vatId: 'SI12345678', address: { countryCode: 'SI' } },
    buyer: { name: 'B', address: { countryCode: 'SI' } },
    totals: { lineNetTotal: 100, totalWithoutVat: 100, vatTotal: 22, totalWithVat: 122, amountDue: 122 },
    vatBreakdown: [{ taxableAmount: 100, taxAmount: 22, categoryCode: 'S', rate: '22' }],
    lines: [line],
  };
  const fired = (data: unknown): string[] => runRules(EN16931_RULES, data).map((finding) => finding.rule);
  const without = <T extends object>(object: T, key: keyof T): T => {
    const copy = { ...object };
    Reflect.deleteProperty(copy, key);
    return copy;
  };

  it('finds nothing wrong with the base invoice', () => {
    expect(fired(invoice)).toEqual([]);
  });

  it.each([
    ['BR-01', { ...invoice, processControl: {} }],
    ['BR-03', without(invoice, 'issueDate')],
    ['BR-15', { ...invoice, totals: without(invoice.totals, 'amountDue') }],
    ['BR-16', { ...invoice, lines: [] }],
    ['BR-24', { ...invoice, lines: [without(line, 'netAmount')] }],
    ['BR-31', { ...invoice, allowances: [{ vatCategoryCode: 'S', vatRate: '22', reason: 'R' }] }],
    ['BR-36', { ...invoice, charges: [{ vatCategoryCode: 'S', vatRate: '22', reason: 'R' }] }],
    ['BR-41', { ...invoice, lines: [{ ...line, allowances: [{ reason: 'R' }] }] }],
    ['BR-43', { ...invoice, lines: [{ ...line, charges: [{ reason: 'R' }] }] }],
    ['BR-46', { ...invoice, vatBreakdown: [{ taxableAmount: 100, categoryCode: 'S', rate: '22' }] }],
    ['BR-49', { ...invoice, paymentInstructions: { remittanceInformation: 'SI00 1' } }],
    ['BR-55', { ...invoice, precedingInvoices: [{ issueDate: '2026-10-01' }] }],
  ])('%s fires when its term is missing', (id, data) => {
    expect(fired(data)).toContain(id);
  });

  it('runs on data that fails the model check, and reports where', () => {
    const findings = runRules(EN16931_RULES, { ...invoice, buyer: { address: { countryCode: 'SI' } }, totals: { ...invoice.totals, amountDue: 'abc' } });
    expect(findings.map((finding) => [finding.rule, finding.field])).toEqual([
      ['BR-07', 'buyer.name'],
      ['BR-CO-16', 'totals.amountDue'],
    ]);
  });
});
