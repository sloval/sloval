import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Invoice } from '../model/invoice.ts';
import { invoiceUpnQr } from './invoice.ts';
import { readUpnQr } from './read.ts';

const FIXTURES = new URL('../../../../fixtures/', import.meta.url);
const fixture = (path: string): Invoice => {
  const json = JSON.parse(readFileSync(new URL(path, FIXTURES), 'utf8')) as { invoice?: Invoice } & Invoice;
  return json.invoice ?? json;
};
const codes = (problems: readonly { code: string; severity: string; field?: string }[]) =>
  problems.map((problem) => `${problem.severity}:${problem.code}${problem.field === undefined ? '' : `@${problem.field}`}`);

// The official Slovenian example for standard-rated VAT, whose made-up payment account fails its check
// digits, with the account of the UPN QR standard's Annex H instead.
const standard = fixture('eslog-read/primer-koda-s-stopnja-22-9.5.json');
const payable: Invoice = {
  ...standard,
  paymentInstructions: { meansCode: '30', remittanceInformation: 'SI0015-2022', creditTransfers: [{ accountId: 'SI56 0510 0801 0486 080' }] },
};
const withPayment = (paymentInstructions: Invoice['paymentInstructions']): Invoice => ({ ...payable, paymentInstructions });
const withRemittance = (remittanceInformation: string | undefined): Invoice =>
  withPayment({ meansCode: '30', creditTransfers: [{ accountId: 'SI56051008010486080' }], ...(remittanceInformation === undefined ? {} : { remittanceInformation }) });

describe('invoiceUpnQr', () => {
  it('makes the code that pays the amount due to the seller, from the buyer, by the due date', async () => {
    const result = invoiceUpnQr(payable);
    expect(result.problems).toEqual([]);
    expect(result.upnQr).toEqual({
      payer: { name: 'OSNOVNA ŠOLA', street: 'ŠOLSKA ULICA 2', city: '1000 LJUBLJANA' },
      amount: 23150,
      purposeCode: 'GDSV',
      purpose: 'Račun 15/2022',
      deadline: '2022-02-07',
      recipient: { name: 'AVTO D.O.O.', street: 'AVTOMOBILSKA CESTA 1', city: '1000 LJUBLJANA', iban: 'SI56051008010486080', reference: 'SI0015-2022' },
    });
    await expect(result.text).toMatchFileSnapshot('../../../../fixtures/upn-qr/invoice-standard-rate.txt');
    expect(readUpnQr(result.bytes ?? new Uint8Array())).toMatchObject({ valid: true, upnQr: result.upnQr });
  });

  it('takes the purpose code, purpose and its language from the options', () => {
    expect(invoiceUpnQr(payable, { purposeCode: 'SUPP', purpose: '  Naročilo\n 42 ' }).upnQr).toMatchObject({ purposeCode: 'SUPP', purpose: 'Naročilo 42' });
    expect(invoiceUpnQr(payable, { language: 'en' }).upnQr?.purpose).toBe('Invoice 15/2022');
    expect(codes(invoiceUpnQr(payable, { purposeCode: 'ABCD' }).problems)).toEqual(['warning:unknown-code@purposeCode']);
  });

  it('reads a reference written with spaces, in small letters or across lines', () => {
    expect(invoiceUpnQr(withRemittance('si00 15-2022\n')).upnQr?.recipient?.reference).toBe('SI0015-2022');
    expect(invoiceUpnQr(withRemittance('rf45 sbo2 010')).upnQr?.recipient?.reference).toBe('RF45SBO2010');
  });

  it('carries SI99, which means no reference, when the invoice has no valid SI or RF reference', () => {
    const none = invoiceUpnQr(withRemittance(undefined));
    expect(none.upnQr?.recipient?.reference).toBe('SI99');
    expect(codes(none.problems)).toEqual(['warning:no-reference']);
    const text = invoiceUpnQr(withRemittance('Order 4711'));
    expect(text.upnQr?.recipient?.reference).toBe('SI99');
    expect(text.problems).toEqual([expect.objectContaining({ code: 'not-a-reference', value: 'Order 4711' })]);
    expect(text.problems[0]?.message).not.toContain('4711');
  });

  it('pays into the first account when there are several, with a warning, and names the seller, not the account', () => {
    const several = invoiceUpnQr(
      withPayment({
        meansCode: '58',
        remittanceInformation: 'SI0015-2022',
        creditTransfers: [{ accountId: 'SI56051008010486080', accountName: 'Payment Account' }, { accountId: 'SI56020360253863406' }],
      }),
    );
    expect(several.upnQr?.recipient).toMatchObject({ iban: 'SI56051008010486080', name: 'AVTO D.O.O.' });
    expect(codes(several.problems)).toEqual(['warning:several-accounts']);
  });

  it('makes typographic quotes and dashes plain, and takes the street from the first address line there is', () => {
    const typographic: Invoice = {
      ...payable,
      number: '15–2022',
      buyer: { ...payable.buyer, name: 'Društvo „Sonček“', address: { postCode: '1000', city: 'Ljubljana', line2: 'Trg 1', countryCode: 'SI' } },
    };
    expect(invoiceUpnQr(typographic).upnQr).toMatchObject({ purpose: 'Račun 15-2022', payer: { name: 'Društvo "Sonček"', street: 'Trg 1', city: '1000 Ljubljana' } });
  });

  it("shortens the invoice's text to ZBS's 33 and 42 characters, at a word where it can, with a warning", () => {
    const long: Invoice = {
      ...payable,
      number: 'PE-LJUBLJANA-CENTER/2022/0000123-DOBROPIS',
      seller: { ...payable.seller, name: 'Krka, tovarna zdravil, d.d., Novo mesto', address: { ...payable.seller.address, line1: 'Ś'.repeat(40) } },
      buyer: { ...payable.buyer, name: 'Društvo za varstvo okolja in narave Pomurja' },
    };
    const result = invoiceUpnQr(long);
    expect(result.upnQr).toMatchObject({
      purpose: 'PE-LJUBLJANA-CENTER/2022/0000123-DOBROPIS',
      recipient: { name: 'Krka, tovarna zdravil, d.d., Novo', street: 'Ś'.repeat(33) },
      payer: { name: 'Društvo za varstvo okolja in' },
    });
    expect(codes(result.problems)).toEqual(['warning:shortened@purpose', 'warning:shortened@recipient.name', 'warning:shortened@recipient.street', 'warning:shortened@payer.name']);
    // The whole text stays in the warning's value, never in its message.
    expect(result.problems[1]).toMatchObject({ value: 'Krka, tovarna zdravil, d.d., Novo mesto' });
    for (const found of result.problems) expect(found.message).not.toMatch(/Krka|Društvo|0000123/);
    expect(readUpnQr(result.text ?? '').valid).toBe(true);
  });

  it('cuts at the limit without a space past half of it, and never ends on punctuation or half a character', () => {
    const seller = (name: string) => invoiceUpnQr({ ...payable, seller: { ...payable.seller, name } }).upnQr?.recipient?.name;
    // A space right after the 33rd character: the first 33 are kept whole.
    expect(seller(`${'A'.repeat(33)} Novo mesto`)).toBe('A'.repeat(33));
    expect(seller('B'.repeat(40))).toBe('B'.repeat(33));
    expect(seller('Zavod (Center za razvoj in raziskave) Ljubljana')).toBe('Zavod (Center za razvoj in');
    expect(seller(`${'C'.repeat(20)} & ${'D'.repeat(20)}`)).toBe('C'.repeat(20));
    expect(seller(`${'-'.repeat(20)} ${'-'.repeat(20)}`)).toBe('-'.repeat(20));
    // An emoji is two UTF-16 units; the cut never splits it, so the error names the emoji, not half of it.
    const emoji = invoiceUpnQr({ ...payable, seller: { ...payable.seller, name: `${'E'.repeat(32)}\u{1F600}x` } });
    expect(emoji.problems).toEqual([expect.objectContaining({ code: 'shortened', field: 'recipient.name' })]);
    expect(emoji.upnQr?.recipient?.name).toBe('E'.repeat(32));
    // A decomposed »č« (c and a combining caron) is composed, so the code can carry it.
    expect(seller('Kovac\u030C d.o.o.')).toBe('Kovač d.o.o.');
  });

  it('keeps as much of the invoice number as fits in the default purpose, its end when it must', () => {
    const withNumber = (number: string) => invoiceUpnQr({ ...payable, number });
    expect(withNumber('2022/0000123').upnQr?.purpose).toBe('Račun 2022/0000123');
    const tooLong = `PODRUŽNICA-LJUBLJANA-CENTER/2022/${'0'.repeat(10)}123`;
    const result = withNumber(tooLong);
    expect(result.upnQr?.purpose).toBe(tooLong.slice(-42));
    expect(result.upnQr?.purpose).toMatch(/0123$/);
    expect(result.problems).toEqual([expect.objectContaining({ code: 'shortened', field: 'purpose', value: `Račun ${tooLong}` })]);
  });

  it('leaves a purpose the caller gives as it is, so an over-long one is an error', () => {
    expect(codes(invoiceUpnQr(payable, { purpose: 'P'.repeat(43) }).problems)).toEqual(['error:length@purpose']);
  });

  it("leaves the buyer out, with a warning, when the code can't carry its name or address", () => {
    const name = '株式会社 Example Holdings and Investments';
    const result = invoiceUpnQr({ ...payable, buyer: { ...payable.buyer, name } });
    expect(result.upnQr).toBeDefined();
    expect(result.upnQr).not.toHaveProperty('payer');
    // The buyer's name was shortened too, but with the buyer left out that is moot.
    expect(codes(result.problems)).toEqual(['warning:payer-left-out']);
    expect(result.problems[0]?.message).not.toContain('Example');
  });

  it("makes no code when the seller's name can't be carried", () => {
    expect(codes(invoiceUpnQr({ ...payable, seller: { ...payable.seller, name: '株式会社' } }).problems)).toEqual(['error:characters@recipient.name']);
  });

  it('makes no code for a credit note, another currency, nothing due or more than a code can carry', () => {
    expect(codes(invoiceUpnQr({ ...payable, typeCode: '381' }).problems)).toEqual(['error:credit-note']);
    expect(codes(invoiceUpnQr({ ...payable, typeCode: '261' }).problems)).toEqual(['error:credit-note']);
    expect(codes(invoiceUpnQr({ ...payable, currencyCode: 'USD' }).problems)).toEqual(['error:currency']);
    for (const amountDue of [0, -500]) {
      const result = invoiceUpnQr({ ...payable, totals: { ...payable.totals, amountDue } });
      expect(result.problems).toEqual([expect.objectContaining({ code: 'nothing-due', value: String(amountDue) })]);
    }
    expect(codes(invoiceUpnQr({ ...payable, totals: { ...payable.totals, amountDue: 100_000_000_000 } }).problems)).toEqual(['error:amount@amount']);
  });

  it('makes no code unless the invoice asks for a credit transfer into its account', () => {
    const account = [{ accountId: 'SI56051008010486080' }];
    expect(codes(invoiceUpnQr(withPayment({ meansCode: '30' })).problems)).toEqual(['error:no-account']);
    expect(codes(invoiceUpnQr(withPayment(undefined)).problems)).toEqual(['error:no-account']);
    for (const meansCode of ['10', '48', '49', '59', 'ZZZ']) {
      expect(codes(invoiceUpnQr(withPayment({ meansCode, creditTransfers: account })).problems)).toEqual(['error:payment-means']);
    }
    expect(codes(invoiceUpnQr(withPayment({ meansCode: '30', creditTransfers: account, directDebit: { mandateReference: 'M1' } })).problems)).toEqual(['error:payment-means']);
    expect(codes(invoiceUpnQr(withPayment({ meansCode: '30', creditTransfers: account, paymentCard: { primaryAccountNumber: '1234' } })).problems)).toEqual([
      'error:payment-means',
    ]);
    expect(codes(invoiceUpnQr({ ...payable, payee: { name: 'Factoring d.o.o.' } }).problems)).toEqual(['error:payee']);
    // A payee that repeats the seller is the seller.
    expect(invoiceUpnQr({ ...payable, payee: { name: 'Avto d.o.o.' } }).upnQr?.recipient?.name).toBe('AVTO D.O.O.');
  });

  // Every model fixture and official example: none gets a code, each for its own reason.
  const REASONS: Record<string, string[]> = {
    'model/eslog-sample.json': ['error:currency'],
    'model/ubl-allowances.json': ['warning:not-a-reference', 'error:format@recipient.iban'],
    'model/ubl-credit-note.json': ['error:credit-note'],
    'model/ubl-invoice.json': ['warning:not-a-reference', 'error:format@recipient.iban'],
    'model/ubl-exempt.json': ['error:currency'],
  };
  const examples = ['model', 'eslog-read'].flatMap((folder) => readdirSync(new URL(`${folder}/`, FIXTURES)).map((file) => `${folder}/${file}`));
  it.each(examples)('makes no code for the example %s, and says why', (path) => {
    const result = invoiceUpnQr(fixture(path));
    expect(result).toMatchObject({ upnQr: undefined, text: undefined, bytes: undefined });
    // The Slovenian examples' made-up accounts fail the IBAN check digits.
    expect(codes(result.problems)).toEqual(REASONS[path] ?? ['error:check-digits@recipient.iban']);
  });

  it('keeps text from the invoice out of every message', () => {
    const results = [
      ...examples.map((path) => invoiceUpnQr(fixture(path))),
      invoiceUpnQr(withRemittance('Order 4711')),
      invoiceUpnQr({ ...payable, buyer: { ...payable.buyer, name: 'Ključ 株式会社' } }),
      invoiceUpnQr({ ...payable, seller: { ...payable.seller, name: 'Ključ 株式会社' } }),
      invoiceUpnQr({ ...payable, currencyCode: 'XYZ', typeCode: '380' }),
    ];
    for (const { problems } of results) {
      for (const { message, value } of problems) if (value !== undefined && value.length > 2) expect(message).not.toContain(value);
    }
  });
});
