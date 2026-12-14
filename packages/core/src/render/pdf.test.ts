import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { decodePDFRawStream, PDFArray, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFString } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import type { Invoice } from '../model/invoice.ts';
import { decodeBase64 } from './base64.ts';
import { NOTO_SANS_BOLD, NOTO_SANS_REGULAR } from './fonts.generated.ts';
import { renderInvoicePdf, viewPdf } from './pdf.ts';
import { invoiceView } from './view.ts';

const FIXTURES = new URL('../../../../fixtures/', import.meta.url);
const fixture = (path: string): Invoice => {
  const json = JSON.parse(readFileSync(new URL(path, FIXTURES), 'utf8')) as { invoice?: Invoice } & Invoice;
  return json.invoice ?? json;
};
const standard = fixture('eslog-read/primer-koda-s-stopnja-22-9.5.json');
const payable: Invoice = { ...standard, paymentInstructions: { meansCode: '30', remittanceInformation: 'SI0015-2022', creditTransfers: [{ accountId: 'SI56051008010486080' }] } };
const A4 = [595.28, 841.89];

/** The y of every line of text the PDF draws, in points from the bottom of its page, read from the content streams. */
async function textPositions(pdf: Uint8Array): Promise<number[]> {
  const document = await PDFDocument.load(pdf, { updateMetadata: false });
  const positions: number[] = [];
  for (const page of document.getPages()) {
    const contents = page.node.get(PDFName.of('Contents'));
    const refs = contents instanceof PDFArray ? contents.asArray() : [contents];
    for (const ref of refs) {
      const stream = ref instanceof PDFRef ? document.context.lookup(ref) : ref;
      if (!(stream instanceof PDFRawStream)) continue;
      const text = new TextDecoder('latin1').decode(decodePDFRawStream(stream).decode());
      for (const match of text.matchAll(/(-?[\d.]+) (-?[\d.]+) Tm/g)) positions.push(Number(match[2]));
    }
  }
  return positions;
}

async function pages(pdf: Uint8Array): Promise<number[][]> {
  const document = await PDFDocument.load(pdf, { updateMetadata: false });
  return document.getPages().map((page) => [page.getWidth(), page.getHeight()].map((size) => Math.round(size * 100) / 100));
}

const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

describe('renderInvoicePdf', () => {
  it('renders every official example on A4 pages, the same bytes every time', { timeout: 60_000 }, async () => {
    const examples = ['model', 'eslog-read'].flatMap((folder) => readdirSync(new URL(`${folder}/`, FIXTURES)).map((file) => `${folder}/${file}`));
    const summary: Record<string, { pages: number; sha256: string }> = {};
    for (const path of examples) {
      const { pdf } = await renderInvoicePdf(fixture(path));
      const sizes = await pages(pdf);
      for (const size of sizes) expect(size).toEqual(A4);
      summary[path] = { pages: sizes.length, sha256: sha256(pdf) };
    }
    const payablePdf = (await renderInvoicePdf(payable)).pdf;
    summary['payable standard-rate example'] = { pages: (await pages(payablePdf)).length, sha256: sha256(payablePdf) };
    expect(sha256((await renderInvoicePdf(payable)).pdf)).toBe(summary['payable standard-rate example'].sha256);
    // The PDFs themselves are written by `pnpm render:samples`, to look at.
    await expect(`${JSON.stringify(summary, null, 2)}\n`).toMatchFileSnapshot('../../../../fixtures/render/pdf.json');
  });

  it('carries the title and language, and no creation date', async () => {
    const document = await PDFDocument.load((await renderInvoicePdf(payable, { language: 'en' })).pdf, { updateMetadata: false });
    expect(document.getTitle()).toBe('Invoice 15/2022');
    expect(document.getCreationDate()).toBeUndefined();
    expect(document.catalog.get(PDFName.of('Lang'))).toEqual(PDFString.of('en'));
  });

  it('never draws text below or above the page, however long the text', async () => {
    const [line] = payable.lines;
    const [vat] = payable.vatBreakdown;
    if (line === undefined || vat === undefined) throw new Error('No line or VAT');
    const long = (word: string, count: number) => Array.from({ length: count }, () => word).join(' ');
    const stress: Invoice = {
      ...payable,
      number: 'N'.repeat(300),
      seller: { ...payable.seller, name: long('Prodajalec', 900), additionalLegalInfo: 'X'.repeat(9000) },
      lines: [{ ...line, item: { ...line.item, description: long('Opis postavke.', 3000) } }, line],
      vatBreakdown: [{ ...vat, exemptionReason: long('Razlog', 2500) }],
      notes: [{ note: 'Y'.repeat(20_000) }],
    };
    const { pdf } = await renderInvoicePdf(stress);
    const positions = await textPositions(pdf);
    expect(positions.length).toBeGreaterThan(1000);
    // Text stays above the bottom margin of 18 mm (51 pt), but for the footer's line, about 26 pt up.
    for (const y of positions) {
      expect(y >= 50 || (y > 24 && y < 29)).toBe(true);
      expect(y).toBeLessThan(A4[1] ?? 0);
    }
  }, 30_000);

  it('never cuts or splits an amount, however large', async () => {
    const big = 12_345_678_901;
    const invoice: Invoice = {
      ...payable,
      currencyCode: 'HUF',
      totals: { ...payable.totals, totalWithVat: big, amountDue: big, paidAmount: big, totalWithoutVat: big, lineNetTotal: big },
      vatBreakdown: payable.vatBreakdown.map((row) => ({ ...row, taxableAmount: big, taxAmount: big })),
      lines: payable.lines.map((line) => ({ ...line, netAmount: big, quantity: '123456789.123', price: { ...line.price, netPrice: '98765432.123456' } })),
    };
    const trace: string[] = [];
    await viewPdf(invoiceView(invoice).view, trace);
    expect(trace.filter((line) => line.includes('…'))).toEqual([]);
    expect(trace.filter((line) => line.includes('123.456.789,01')).length).toBeGreaterThan(6);
    // An amount and its currency share a line or go on lines of their own, never split inside.
    expect(trace.filter((line) => /^\d[\d.,]*$/.test(line) && line !== '123.456.789,01' && line.length > 3)).toEqual(
      expect.not.arrayContaining([expect.stringMatching(/^123\.456\.789,0$/)]),
    );
  });

  it('wraps a word of 20,000 characters in time proportional to its length', async () => {
    const started = performance.now();
    await renderInvoicePdf({ ...payable, notes: [{ note: 'w'.repeat(20_000) }], lines: payable.lines.map((line) => ({ ...line, item: { ...line.item, name: 'u'.repeat(5000) } })) });
    expect(performance.now() - started).toBeLessThan(5000);
  }, 30_000);

  it('continues a long invoice on further pages', async () => {
    const [line] = payable.lines;
    if (line === undefined) throw new Error('No line');
    const long: Invoice = { ...payable, lines: Array.from({ length: 80 }, (_, index) => ({ ...line, id: String(index + 1), item: { ...line.item, description: 'Opis postavke, ki se prelomi v dve vrstici, da bo tabela daljša od ene strani.' } })) };
    expect((await pages((await renderInvoicePdf(long)).pdf)).length).toBeGreaterThan(2);
  });

  it("reports characters the font lacks by their code points, never the invoice's text", async () => {
    const { problems } = await renderInvoicePdf({ ...payable, notes: [{ note: 'Ključ 株式会社 ✓\ttab\r\nline' }] });
    expect(problems).toEqual([expect.objectContaining({ code: 'missing-characters', severity: 'warning', value: 'U+2713 U+4F1A U+5F0F U+682A U+793E' })]);
    expect(problems[0]?.message).not.toContain('株');
  });

  it('passes on why the invoice has no UPN QR code', async () => {
    expect((await renderInvoicePdf(standard)).problems.map((problem) => problem.code)).toEqual(['check-digits']);
    expect((await renderInvoicePdf(payable)).problems).toEqual([]);
  });
});

describe('the embedded fonts', () => {
  it('decode to TrueType fonts', () => {
    for (const font of [NOTO_SANS_REGULAR, NOTO_SANS_BOLD]) expect([...decodeBase64(font).subarray(0, 4)]).toEqual([0, 1, 0, 0]);
  });

  it('decode base64 exactly, and refuse anything else', () => {
    expect(new TextDecoder().decode(decodeBase64('Q2HEjWFr'))).toBe('Cačak');
    expect(new TextDecoder().decode(decodeBase64('YQ=='))).toBe('a');
    expect(() => decodeBase64('a$b')).toThrow(RangeError);
  });
});
