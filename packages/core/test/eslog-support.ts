// Test helpers shared by the e-SLOG writer and reader tests.
import { readdirSync, readFileSync } from 'node:fs';
import { XmlBufferInputProvider, XmlDocument, XmlValidateError, XsdValidator, xmlRegisterInputProvider } from 'libxml2-wasm';
import { Invoice } from '../src/model/invoice.ts';

export const repo = new URL('../../../', import.meta.url);
export const eslogSources = new URL('docs/sources/eslog-2-0/', repo);
export const vatCodeExamples = new URL('docs/sources/eslog-2-0-guidance/primeri-davcne-kode/', repo);

export const modelFixtureNames = readdirSync(new URL('fixtures/model/', repo)).filter((name) => name.endsWith('.json'));
/** The official Slovenian VAT-code example invoices, by file name. */
export const vatExampleNames = readdirSync(vatCodeExamples)
  .filter((name) => name.endsWith('.xml'))
  .sort();

/** A file name for a golden file about an example, e.g. "primer-koda-s-stopnja-22-9.5". */
export const exampleSlug = (name: string): string =>
  name
    .replace(/\.xml$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/^-|-$/g, '');

export function readText(url: URL): string {
  return readFileSync(url, 'utf8');
}

/**
 * A model fixture, ready to be written in `target` syntax. A fixture from the other syntax loses its
 * process control (BT-23/24), as a conversion would.
 */
export function loadFixture(name: string, target: 'eslog' | 'ubl' = 'eslog'): Invoice {
  const invoice = Invoice.parse(JSON.parse(readText(new URL(`fixtures/model/${name}`, repo))));
  if (!name.startsWith(target === 'eslog' ? 'eslog-' : 'ubl-')) delete invoice.processControl;
  return invoice;
}

let validator: XsdValidator | undefined;

/** XSD errors for an e-SLOG document; empty when it is valid. */
export function eslogSchemaErrors(xml: string): string[] {
  if (validator === undefined) {
    xmlRegisterInputProvider(
      new XmlBufferInputProvider({ 'eslog/xmldsig-core-schema.xsd': readFileSync(new URL('xmldsig-core-schema.xsd', eslogSources)) }),
    );
    const xsd = XmlDocument.fromBuffer(readFileSync(new URL('eSLOG20_INVOIC_v200.xsd', eslogSources)), {
      url: 'eslog/eSLOG20_INVOIC_v200.xsd',
    });
    validator = XsdValidator.fromDoc(xsd);
  }
  const doc = XmlDocument.fromString(xml);
  try {
    validator.validate(doc);
    return [];
  } catch (error) {
    if (error instanceof XmlValidateError) return error.details.map((detail) => `line ${detail.line}: ${detail.message.trim()}`);
    throw error;
  } finally {
    doc.dispose();
  }
}

/** A small valid invoice for building test cases. */
export const minimalInvoice: Invoice = {
  number: 'R-1',
  issueDate: '2026-10-14',
  typeCode: '380',
  currencyCode: 'EUR',
  seller: { name: 'Prodajalec d.o.o.', address: { countryCode: 'SI' } },
  buyer: { name: 'Kupec d.o.o.', address: { countryCode: 'SI' } },
  totals: { lineNetTotal: 5, totalWithoutVat: 5, totalWithVat: 6, amountDue: 6 },
  vatBreakdown: [{ taxableAmount: 5, taxAmount: 1, categoryCode: 'S', rate: '22' }],
  lines: [
    {
      id: '1',
      quantity: '1',
      unitCode: 'C62',
      netAmount: 5,
      price: { netPrice: '0.05' },
      vat: { categoryCode: 'S', rate: '22' },
      item: { name: 'Storitev' },
    },
  ],
};
