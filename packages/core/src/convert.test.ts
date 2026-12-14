import { describe, expect, it } from 'vitest';
import { eslogSchemaErrors, eslogSources, exampleSlug, minimalInvoice, readText, repo, vatCodeExamples, vatExampleNames } from '../test/eslog-support.ts';
import { OFFICIAL_ESLOG, peppolExamples, pinned } from '../test/ubl-support.ts';
import { convertInvoiceXml, InvoiceReadError, readInvoiceXml } from './convert.ts';
import type { Invoice } from './model/invoice.ts';
import { writeUbl } from './ubl/write.ts';

const golden = (path: string): string => readText(new URL(`fixtures/${path}`, repo));
const officialSample = readText(new URL('sample_eSLOG20_INVOIC_v200_with_BT.xml', eslogSources));
const peppolExample = (name: string): string => readText(new URL(name, peppolExamples));
/** The shared minimal invoice, with the VAT total that UBL requires. */
const minimal: Invoice = { ...minimalInvoice, totals: { ...minimalInvoice.totals, vatTotal: 1 } };

describe('readInvoiceXml', () => {
  it('reads either syntax, telling them apart by the root element', () => {
    expect(readInvoiceXml(officialSample)).toMatchObject({ syntax: 'eslog', invoice: { number: 'TOSL110' } });
    expect(readInvoiceXml(peppolExample('base-creditnote-correction.xml'))).toMatchObject({ syntax: 'ubl', invoice: { typeCode: '381' } });
  });

  it('throws InvoiceReadError for input that is not an invoice in either syntax', () => {
    expect(() => readInvoiceXml('<Order xmlns="urn:example"/>')).toThrow(InvoiceReadError);
    expect(() => readInvoiceXml('<Invoice xmlns="urn:eslog:2.00"/>')).toThrow(/e-SLOG 2.0/);
    expect(() => readInvoiceXml('not xml')).toThrow(InvoiceReadError);
  });
});

describe('convertInvoiceXml', () => {
  it('converts the official e-SLOG sample to UBL, as the UBL golden file of its model', () => {
    const conversion = convertInvoiceXml(officialSample);
    expect(conversion).toMatchObject({ from: 'eslog', to: 'ubl' });
    expect(conversion.xml).toBe(golden('ubl/eslog-sample.xml'));
    // It has both electronic addresses and a buyer reference, so Peppol needs nothing more.
    expect(conversion.warnings.map((warning) => warning.term)).not.toContain('BT-34');
  });

  // As checked against the golden file of a hand transcription of the example (test/ubl-support.ts).
  it.each(Object.entries(OFFICIAL_ESLOG))('converts the Peppol example %s to e-SLOG as checked by hand', (source, hash) => {
    const conversion = convertInvoiceXml(peppolExample(source));
    expect(conversion).toMatchObject({ from: 'ubl', to: 'eslog' });
    expect(pinned('eslog', source, conversion.xml ?? ''), `the conversion is in .cache/peppol-pins/eslog/${source}`).toBe(hash);
    expect(eslogSchemaErrors(conversion.xml ?? '')).toEqual([]);
  });

  it.each(vatExampleNames)('converts the Slovenian example %s to its UBL golden file', (name) => {
    expect(convertInvoiceXml(readText(new URL(encodeURIComponent(name), vatCodeExamples))).xml).toBe(golden(`ubl-from-eslog/${exampleSlug(name)}.xml`));
  });

  it('says what Peppol needs that the invoice lacks', () => {
    const needs = vatExampleNames.map((name) =>
      convertInvoiceXml(readText(new URL(encodeURIComponent(name), vatCodeExamples)))
        .warnings.filter((warning) => warning.message.includes('Peppol requires'))
        .map((warning) => warning.term),
    );
    // Five of the seven Slovenian examples have no electronic addresses, and four have neither reference.
    expect(needs.filter((terms) => terms.includes('BT-34') && terms.includes('BT-49'))).toHaveLength(5);
    expect(needs.filter((terms) => terms.includes('BT-10'))).toHaveLength(4);
  });

  it('keeps the process control, and converts nothing, within one syntax', () => {
    const conversion = convertInvoiceXml(officialSample, { to: 'eslog' });
    expect(conversion).toMatchObject({ from: 'eslog', to: 'eslog' });
    expect(readInvoiceXml(conversion.xml ?? '').invoice).toEqual(readInvoiceXml(officialSample).invoice);
  });

  it('writes nothing when the source holds no valid invoice, and passes on why', () => {
    const broken = writeUbl(minimal).xml.replace(/<cbc:IssueDate>[^<]*<\/cbc:IssueDate>/, '');
    const conversion = convertInvoiceXml(broken);
    expect(conversion.xml).toBeUndefined();
    expect(conversion.issues).toContainEqual(expect.objectContaining({ severity: 'error', term: 'BT-2' }));
  });

  it('reports an invoice number too long for e-SLOG instead of throwing, and takes a message reference for it', () => {
    const ubl = writeUbl({ ...minimal, number: 'N'.repeat(20) }).xml;
    const conversion = convertInvoiceXml(ubl);
    expect(conversion.xml).toBeUndefined();
    expect(conversion.warnings).toEqual([expect.objectContaining({ term: 'BT-1', field: 'number' })]);
    expect(conversion.warnings[0]?.message).not.toContain('NNNN');
    const referenced = convertInvoiceXml(ubl, { messageReference: 'MSG-1' });
    expect(referenced.xml).toContain('<D_0062>MSG-1</D_0062>');
    expect(readInvoiceXml(referenced.xml ?? '').invoice?.number).toBe('N'.repeat(20));
  });
});
