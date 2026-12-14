import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Invoice } from '../model/invoice.ts';
import { withXmlDocument } from '../xml/reader.ts';
import { renderInvoiceHtml } from './html.ts';
import { invoiceView } from './view.ts';

const FIXTURES = new URL('../../../../fixtures/', import.meta.url);
const nb = (text: string) => text.replaceAll(' ', String.fromCharCode(0xa0));
const fixture = (path: string): Invoice => {
  const json = JSON.parse(readFileSync(new URL(path, FIXTURES), 'utf8')) as { invoice?: Invoice } & Invoice;
  return json.invoice ?? json;
};

// The official Slovenian example for standard-rated VAT, with the account of the UPN QR standard's
// Annex H instead of its made-up one, so it gets a UPN QR code.
const standard = fixture('eslog-read/primer-koda-s-stopnja-22-9.5.json');
const payable: Invoice = { ...standard, paymentInstructions: { meansCode: '30', remittanceInformation: 'SI0015-2022', creditTransfers: [{ accountId: 'SI56051008010486080' }] } };

/** Parses the page as XML (without its doctype, which the reader refuses) and gives its text. */
function pageText(html: string): string {
  return withXmlDocument(html.replace(/^<!doctype html>\n/, ''), (document) => document.root.content);
}

const examples = ['model', 'eslog-read'].flatMap((folder) => readdirSync(new URL(`${folder}/`, FIXTURES)).map((file) => [folder, file.replace(/\.json$/, '')]));

describe('renderInvoiceHtml', () => {
  it.each(examples)('renders the official example %s/%s in Slovene, as a golden file', async (folder, name) => {
    const invoice = fixture(`${folder}/${name}.json`);
    const { html } = renderInvoiceHtml(invoice);
    await expect(html).toMatchFileSnapshot(`../../../../fixtures/render/${name}.sl.html`);
    expect(pageText(html)).toContain(invoice.number);
  });

  it('renders the payable example with its UPN QR code, and an example in English', async () => {
    const withQr = renderInvoiceHtml(payable);
    expect(withQr.problems).toEqual([]);
    expect(withQr.html).toContain('aria-label="UPN QR"');
    await expect(withQr.html).toMatchFileSnapshot('../../../../fixtures/render/primer-koda-s-stopnja-22-9.5-upn-qr.sl.html');
    const english = renderInvoiceHtml(fixture('model/ubl-allowances.json'), { language: 'en' });
    expect(english.html).toContain('<html lang="en">');
    await expect(english.html).toMatchFileSnapshot('../../../../fixtures/render/ubl-allowances.en.html');
  });

  it('says why an invoice has no UPN QR code, and leaves it out when asked', () => {
    const { html, problems } = renderInvoiceHtml(standard);
    expect(html).not.toContain('UPN QR');
    expect(problems.map((problem) => problem.code)).toEqual(['check-digits']);
    expect(renderInvoiceHtml(payable, { upnQr: false })).toEqual({ html: expect.not.stringContaining('UPN QR') as string, problems: [] });
  });

  it("escapes the invoice's text, so it never becomes markup", () => {
    const hostile = '<script>alert("x")</script> & <b onclick=\'y\'>';
    const invoice: Invoice = {
      ...payable,
      number: hostile,
      seller: { ...payable.seller, name: hostile },
      notes: [{ note: hostile }],
      lines: payable.lines.map((line) => ({ ...line, item: { ...line.item, name: hostile, description: hostile } })),
    };
    const { html } = renderInvoiceHtml(invoice);
    expect(html).not.toMatch(/<script|<b /);
    expect(pageText(html)).toContain('<script>alert("x")</script> & <b onclick=\'y\'>');
  });
});

describe('invoiceView with unusual data', () => {
  it("doesn't take a code from the invoice for one of a table's own properties", () => {
    const odd: Invoice = {
      ...payable,
      typeCode: 'constructor',
      vatPointDateCode: '__proto__',
      paymentInstructions: { ...payable.paymentInstructions, meansCode: 'toString' },
      lines: payable.lines.map((line) => ({ ...line, unitCode: 'hasOwnProperty' })),
      vatBreakdown: payable.vatBreakdown.map((row) => ({ ...row, categoryCode: 'valueOf' })),
    };
    const { view } = invoiceView(odd);
    expect(view.title).toBe('Račun');
    expect(view.dates).toContainEqual({ label: 'Obveznost za DDV', value: '__proto__' });
    expect(view.lines[0]?.unit).toBe('hasOwnProperty');
    expect(view.vat[0]?.category).toBe('valueOf – valueOf');
    expect(view.payment[0]).toEqual({ label: 'Način plačila', value: 'toString' });
  });

  it('keeps the page well-formed XML whatever characters the text has, and drops bidirectional controls', () => {
    const text = ['a', String.fromCharCode(1), 'b', String.fromCharCode(0xd800), 'c', String.fromCharCode(0xfffe), 'd', String.fromCharCode(0x202e), 'e'].join('');
    const { html } = renderInvoiceHtml({ ...payable, notes: [{ note: text }] });
    const replacement = String.fromCharCode(0xfffd);
    expect(pageText(html)).toContain(`a${replacement}b${replacement}c${replacement}de`);
  });

  it('shows allowances without a double minus, leaves out empty ones, and gives a reason code when there is no reason', () => {
    const [line] = payable.lines;
    if (line === undefined) throw new Error('No line');
    const adjusted: Invoice = {
      ...payable,
      lines: [{ ...line, allowances: [{ amount: -500, reason: 'Popravek' }, { amount: 0 }, { amount: 100, reasonCode: '95' }] }],
    };
    expect(invoiceView(adjusted).view.lines[0]?.details).toEqual([`Popust (Popravek): ${nb('5,00 EUR')}`, `Popust (95): ${nb('-1,00 EUR')}`]);
  });

  it('compares prices as numbers, shows an unknown VAT point code as it is, and masks a card number', () => {
    const [line] = payable.lines;
    if (line === undefined) throw new Error('No line');
    const view = invoiceView({
      ...payable,
      vatPointDateCode: '999',
      lines: [{ ...line, price: { ...line.price, netPrice: '25', grossPrice: '25.00' } }],
      paymentInstructions: { meansCode: '48', paymentCard: { primaryAccountNumber: '4111 1111 1111 1234', holderName: 'Ana' } },
    }).view;
    expect(view.lines[0]?.details).toEqual([]);
    expect(view.dates).toContainEqual({ label: 'Obveznost za DDV', value: '999' });
    expect(view.payment).toContainEqual({ label: 'Kartica', value: '**** 1234, Ana' });
    expect(() => invoiceView(payable, { language: 'de' as 'sl' })).toThrow(RangeError);
  });

  it("shows Slovenian extensions: Article 76a VAT, the buyer's tax number, and EOR and ZOI", () => {
    const invoice = fixture('eslog-read/primer-koda-ae-stopnja-22.json');
    const reverse = invoiceView(invoice).view;
    expect(reverse.vat.map((row) => row.category)).toContain('DDV obračuna kupec po 76.a členu ZDDV-1');
    expect(invoice.si?.routing?.buyerTaxNumber).toBeDefined();
    expect(reverse.parties[1]?.fields).toContainEqual({ label: 'Davčna številka', value: invoice.si?.routing?.buyerTaxNumber });
    const fiscal = invoiceView(fixture('model/eslog-sample.json')).view.references;
    expect(fiscal.map((field) => field.label)).toEqual(expect.arrayContaining(['EOR', 'ZOI']));
    expect(fiscal).toContainEqual({ label: 'Čas izdaje', value: `${nb('10. 4. 2013')} 15:03:50` });
  });

  it('lets long words wrap rather than run off the page', () => {
    expect(renderInvoiceHtml(payable).html).toContain('overflow-wrap: anywhere');
  });
});

describe('invoiceView', () => {
  it('names the document by its type code', () => {
    const titles = ['380', '381', '261', '383', '384', '386', '389', '326'].map((typeCode) => invoiceView({ ...payable, typeCode }).view.title);
    expect(titles).toEqual(['Račun', 'Dobropis', 'Dobropis', 'Bremepis', 'Popravljeni račun', 'Avansni račun', 'Samofakturirani račun', 'Račun']);
    expect(invoiceView({ ...payable, typeCode: '381' }, { language: 'en' }).view.title).toBe('Credit note');
  });

  it('lists the totals with each document allowance and charge after the lines total', () => {
    const { totals } = invoiceView(fixture('model/ubl-allowances.json'), { language: 'en' }).view;
    expect(totals.map((total) => total.label)).toEqual([
      'Lines total',
      'Allowance (Volume discount; VAT 25%)',
      'Charge (Cleaning of containers; VAT 25%)',
      'Total without VAT',
      'VAT',
      'Total with VAT',
      'Paid',
      'Amount due',
      'VAT in the accounting currency',
    ]);
    expect(totals.at(-2)).toEqual({ label: 'Amount due', value: nb('6,125.00 EUR'), strong: true });
    const credit = invoiceView({ ...payable, typeCode: '381' }).view.totals.at(-1);
    expect(credit).toMatchObject({ label: 'Za vračilo', strong: true });
  });

  it('shows prices with two decimals, a gross price only when it differs, and an IBAN in groups of four', () => {
    const { lines, payment } = invoiceView(payable).view;
    expect(lines[0]).toMatchObject({ price: '25,00', quantity: '4', unit: 'h', vat: nb('22 %'), amount: nb('100,00 EUR'), details: [] });
    expect(payment).toContainEqual({ label: 'IBAN', value: 'SI56 0510 0801 0486 080' });
    expect(payment).toContainEqual({ label: 'Sklic', value: 'SI00 15-2022' });
    const allowances = invoiceView(fixture('model/ubl-allowances.json'), { language: 'en' }).view;
    expect(allowances.lines[0]?.details).toContain('Gross price: 450.00');
    expect(allowances.payment).toContainEqual({ label: 'Account number', value: 'HB-ACCOUNT-0042' });
  });
});
