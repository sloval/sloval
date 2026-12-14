import { describe, expect, it } from 'vitest';
import {
  exampleSlug,
  loadFixture,
  minimalInvoice,
  modelFixtureNames as fixtureNames,
  readText,
  vatCodeExamples,
  vatExampleNames,
} from '../../test/eslog-support.ts';
import { ublSchemaErrors as schemaErrors } from '../../test/ubl-support.ts';
import { readEslog } from '../eslog/read.ts';
import { readUbl } from './read.ts';
import type { Invoice } from '../model/invoice.ts';
import { XmlWriteError } from '../xml/writer.ts';
import { PEPPOL_BUSINESS_PROCESS, PEPPOL_SPECIFICATION_IDENTIFIER, ublDocumentKind, writeUbl } from './write.ts';

/** The shared minimal invoice, with the VAT total that UBL requires. */
const minimal: Invoice = { ...minimalInvoice, totals: { ...minimalInvoice.totals, vatTotal: 1 } };

const goldenFile = (name: string): string => `../../../../fixtures/ubl/${name.replace(/\.json$/, '.xml')}`;

describe('writeUbl', () => {
  it.each(fixtureNames)('writes fixtures/model/%s as UBL that passes the XSD', (name) => {
    expect(schemaErrors(writeUbl(loadFixture(name, 'ubl')).xml)).toEqual([]);
  });

  it('is checked by an XSD validation that catches misplaced elements', () => {
    const { xml } = writeUbl(loadFixture('ubl-invoice.json', 'ubl'));
    const misplaced = xml.replace(/(\t<cbc:ID>[^<]*<\/cbc:ID>\n)(\t<cbc:IssueDate>[^<]*<\/cbc:IssueDate>\n)/, '$2$1');
    expect(misplaced).not.toBe(xml);
    expect(schemaErrors(misplaced)).not.toEqual([]);
  });

  it.each(fixtureNames)('matches the golden file for %s', async (name) => {
    await expect(writeUbl(loadFixture(name, 'ubl')).xml).toMatchFileSnapshot(goldenFile(name));
  });

  describe.each(vatExampleNames)('the official Slovenian example %s, converted from e-SLOG', (name) => {
    const invoice = readEslog(readText(new URL(encodeURIComponent(name), vatCodeExamples))).invoice;
    if (invoice !== undefined) delete invoice.processControl;

    it('passes the XSD and matches its golden file', async () => {
      expect(invoice).toBeDefined();
      if (invoice === undefined) return;
      const { xml } = writeUbl(invoice);
      expect(schemaErrors(xml)).toEqual([]);
      await expect(xml).toMatchFileSnapshot(`../../../../fixtures/ubl-from-eslog/${exampleSlug(name)}.xml`);
    });
  });

  it('reports what UBL cannot carry, keeping invoice text out of the messages', () => {
    const { warnings } = writeUbl(loadFixture('eslog-sample.json', 'ubl'));
    expect(warnings.map((warning) => warning.term)).toEqual([
      ...['NBG-01', 'NBG-02', 'NBG-04', 'NBG-05', 'NBG-03', 'NBG-03', 'NBG-03'],
      ...['BT-21', 'BT-22', 'BT-30-1', 'BT-47-1', 'BT-61-1'],
    ]);
    const registration = warnings.find((warning) => warning.term === 'BT-30-1');
    expect(registration).toMatchObject({ field: 'seller.legalRegistrationId.schemeId', value: 'NL16356706' });
    for (const warning of warnings) expect(warning.message).not.toContain(warning.value ?? '\u0000');
  });

  describe('legal registration identifiers with scheme 0199', () => {
    const withRegistration = (id: string): Invoice => ({ ...minimal, seller: { ...minimal.seller, legalRegistrationId: { id, schemeId: '0199' } } });

    it('writes a Slovenian registration number without the LEI scheme', () => {
      const { xml, warnings } = writeUbl(withRegistration('5555555000'));
      expect(xml).toContain('<cbc:CompanyID>5555555000</cbc:CompanyID>');
      expect(warnings).toMatchObject([{ term: 'BT-30-1', value: '5555555000' }]);
    });

    it('keeps the scheme on a real LEI', () => {
      const { xml, warnings } = writeUbl(withRegistration('506700GE1G29325QX363'));
      expect(xml).toContain('<cbc:CompanyID schemeID="0199">506700GE1G29325QX363</cbc:CompanyID>');
      expect(warnings).toEqual([]);
    });
  });

  describe('process control', () => {
    it("writes Peppol's when the model has none", () => {
      const { xml } = writeUbl(minimal);
      expect(xml).toContain(`<cbc:CustomizationID>${PEPPOL_SPECIFICATION_IDENTIFIER}</cbc:CustomizationID>`);
      expect(xml).toContain(`<cbc:ProfileID>${PEPPOL_BUSINESS_PROCESS}</cbc:ProfileID>`);
    });

    it("writes the model's as given", () => {
      const processControl = { businessProcessType: 'urn:example:process', specificationIdentifier: 'urn:example' };
      const { xml, warnings } = writeUbl({ ...minimal, processControl });
      expect(xml).toContain('<cbc:CustomizationID>urn:example</cbc:CustomizationID>');
      expect(xml).toContain('<cbc:ProfileID>urn:example:process</cbc:ProfileID>');
      expect(warnings).toEqual([]);
    });

    it("writes Peppol's business process when the model has none, which Peppol requires", () => {
      const { xml, warnings } = writeUbl({ ...minimal, processControl: { specificationIdentifier: 'urn:example' } });
      expect(xml).toContain(`<cbc:ProfileID>${PEPPOL_BUSINESS_PROCESS}</cbc:ProfileID>`);
      expect(warnings).toMatchObject([{ term: 'BT-23', field: 'processControl.businessProcessType' }]);
    });
  });

  describe('credit notes', () => {
    it.each(['81', '83', '381', '396', '532'])('writes type %s as a CreditNote', (typeCode) => {
      expect(ublDocumentKind({ ...minimal, typeCode })).toBe('CreditNote');
    });

    it('writes a valid credit note with its due date and project in credit note places', () => {
      const invoice: Invoice = { ...minimal, typeCode: '381', dueDate: '2026-11-14', projectReference: 'P-1', paymentInstructions: { meansCode: '30' } };
      const { xml, warnings } = writeUbl(invoice);
      expect(schemaErrors(xml)).toEqual([]);
      expect(warnings).toEqual([]);
      expect(xml).toContain('<cbc:CreditedQuantity unitCode="C62">1</cbc:CreditedQuantity>');
      expect(xml).not.toContain('<cbc:DueDate>');
      expect(xml).not.toContain('<cac:ProjectReference>');
    });

    it('reports a credit note due date it has no payment instructions for', () => {
      const { warnings } = writeUbl({ ...minimal, typeCode: '381', dueDate: '2026-11-14' });
      expect(warnings).toMatchObject([{ term: 'BT-9', field: 'dueDate' }]);
    });
  });

  describe('notes', () => {
    it('leaves out note subject codes, which Peppol does not use, with one warning for all of them', () => {
      const notes = [{ subjectCode: 'AAI', note: 'Hvala.' }, { note: 'Brez kode' }, { subjectCode: 'PMD', note: 'R-1' }];
      const { xml, warnings } = writeUbl({ ...minimal, notes });
      expect(xml).toContain('<cbc:Note>Hvala.\nBrez kode\nR-1</cbc:Note>');
      expect(warnings.map((warning) => warning.term)).toEqual(['BT-21', 'BT-22']);
      expect(warnings[0]).toMatchObject({ field: 'notes', value: 'AAI\nPMD' });
      expect(warnings[0]?.message).not.toContain('AAI');
    });

    it('warns when a note starts like a subject code', () => {
      const { warnings } = writeUbl({ ...minimal, notes: [{ note: '#ABC# is our order code' }] });
      expect(warnings).toMatchObject([{ term: 'BT-22', field: 'notes.0.note', value: '#ABC#' }]);
    });

    it('writes several notes as one', () => {
      const { xml, warnings } = writeUbl({ ...minimal, notes: [{ note: 'a' }, { note: 'b\nc' }] });
      expect(xml).toContain('<cbc:Note>a\nb\nc</cbc:Note>');
      expect(warnings.map((warning) => warning.message)).toEqual(['Peppol allows one invoice note, so the notes are written as one, separated by line breaks.']);
    });
  });

  describe('values UBL requires', () => {
    it('writes a missing VAT total as the sum of the breakdowns', () => {
      const { xml, warnings } = writeUbl(minimalInvoice);
      expect(minimalInvoice.totals.vatTotal).toBeUndefined();
      expect(xml).toContain('<cbc:TaxAmount currencyID="EUR">0.01</cbc:TaxAmount>');
      expect(warnings.map((warning) => warning.term)).toEqual(['BT-110']);
    });

    it('writes a gross price without a discount with the discount it implies', () => {
      const line = { ...minimal.lines[0], price: { netPrice: '10.5', grossPrice: '12.25' } } as Invoice['lines'][number];
      const { xml, warnings } = writeUbl({ ...minimal, lines: [line] });
      expect(xml).toContain('<cbc:Amount currencyID="EUR">1.75</cbc:Amount>');
      expect(xml).toContain('<cbc:BaseAmount currencyID="EUR">12.25</cbc:BaseAmount>');
      expect(warnings).toMatchObject([{ term: 'BT-147', value: '1.75' }]);
    });

    it('reports a VAT total in accounting currency without its currency', () => {
      const invoice: Invoice = { ...minimal, totals: { ...minimal.totals, vatTotalInAccountingCurrency: 100 } };
      const { xml, warnings } = writeUbl(invoice);
      expect(xml.match(/<cac:TaxTotal>/g)).toHaveLength(1);
      expect(warnings.map((warning) => warning.term)).toEqual(['BT-111']);
    });
  });

  it('escapes text and writes cents exactly', () => {
    const invoice = { ...minimal, seller: { ...minimal.seller, name: 'A & B <d.o.o.>' } };
    const { xml } = writeUbl(invoice);
    expect(xml).toContain('<cbc:RegistrationName>A &amp; B &lt;d.o.o.&gt;</cbc:RegistrationName>');
    expect(xml).toContain('<cbc:LineExtensionAmount currencyID="EUR">0.05</cbc:LineExtensionAmount>');
    expect(schemaErrors(xml)).toEqual([]);
  });

  it('refuses text that XML cannot represent, without repeating the text', () => {
    const invoice = { ...minimal, seller: { ...minimal.seller, name: 'bad\u0001name' } };
    expect(() => writeUbl(invoice)).toThrow(XmlWriteError);
    expect(() => writeUbl(invoice)).toThrow('Text contains U+0001, a character that XML cannot represent.');
  });

  it('keeps tabs, line breaks and carriage returns in attributes and text', () => {
    const invoice: Invoice = { ...minimal, notes: [{ note: 'one\r\ntwo' }], paymentInstructions: { meansCode: '30', meansText: 'Credit\ntransfer\tnow' } };
    const { xml } = writeUbl(invoice);
    expect(xml).toContain('name="Credit&#10;transfer&#9;now"');
    const read = readUbl(xml).invoice;
    expect(read?.paymentInstructions?.meansText).toBe('Credit\ntransfer\tnow');
    expect(read?.notes).toEqual([{ note: 'one\r\ntwo' }]);
  });
});
