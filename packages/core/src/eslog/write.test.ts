import { XmlDocument, XmlElement } from 'libxml2-wasm';
import { describe, expect, it } from 'vitest';
import { eslogSchemaErrors as schemaErrors, eslogSources as sources, loadFixture, minimalInvoice as minimal, modelFixtureNames as fixtureNames, readText } from '../../test/eslog-support.ts';
import { XmlWriteError } from '../xml/writer.ts';
import { EslogWriteError, textParts, writeEslog } from './write.ts';

interface Node {
  readonly name: string;
  readonly text: string;
  readonly children: readonly Node[];
}

function toTree(element: XmlElement): Node {
  const children: Node[] = [];
  for (let node = element.firstChild; node !== null; node = node.next) {
    if (node instanceof XmlElement) children.push(toTree(node));
  }
  return { name: element.name, text: children.length === 0 ? element.content.trim() : '', children };
}

/** Top-level M_INVOIC children of a document. */
function messageSegments(xml: string): Node[] {
  const doc = XmlDocument.fromString(xml);
  try {
    const message = toTree(doc.root).children.find((child) => child.name === 'M_INVOIC');
    return [...(message?.children ?? [])];
  } finally {
    doc.dispose();
  }
}

/** An order-independent fingerprint; amounts compare by value, so "0" equals "0.00". */
function fingerprint(node: Node): string {
  if (node.children.length === 0) {
    const text = node.name === 'D_5004' && node.text.includes('.') ? node.text.replace(/\.?0+$/, '') : node.text;
    return `${node.name}=${text}`;
  }
  return `${node.name}(${node.children.map(fingerprint).sort().join(',')})`;
}

/** Segments present in `a` but not in `b`, compared as multisets of fingerprints. */
function missingFrom(a: readonly Node[], b: readonly Node[]): Node[] {
  const remaining = b.map(fingerprint);
  return a.filter((node) => {
    const index = remaining.indexOf(fingerprint(node));
    if (index === -1) return true;
    remaining.splice(index, 1);
    return false;
  });
}

const label = (node: Node): string =>
  node.name === 'S_FTX' ? `S_FTX ${node.children.find((child) => child.name === 'D_4451')?.text ?? '?'}` : node.name;


describe('writeEslog', () => {
  it.each(fixtureNames)('writes fixtures/model/%s as e-SLOG that passes the XSD', (name) => {
    expect(schemaErrors(writeEslog(loadFixture(name)).xml)).toEqual([]);
  });

  it.each(fixtureNames)('matches the golden file for %s', async (name) => {
    const { xml } = writeEslog(loadFixture(name));
    await expect(xml).toMatchFileSnapshot(`../../../../fixtures/eslog/${name.replace(/\.json$/, '.xml')}`);
  });

  it('reproduces the official sample, apart from the parts the model leaves out', () => {
    const { xml, warnings } = writeEslog(loadFixture('eslog-sample.json'));
    const official = messageSegments(readText(new URL('sample_eSLOG20_INVOIC_v200_with_BT.xml', sources)));
    const written = messageSegments(xml);

    expect(warnings).toEqual([]);
    // The fixture leaves out the exemption reason, which has no exempt breakdown to sit on (see fixtures/README.md).
    expect(missingFrom(official, written).map(label)).toEqual(['S_FTX AGM']);
    expect(missingFrom(written, official).map(label)).toEqual([]);
  });

  it('keeps note subject codes, except those e-SLOG uses for other terms', () => {
    const notes = [
      { subjectCode: 'SUR', note: 'Član skupine za DDV' },
      { subjectCode: 'AAB', note: 'Not payment terms' },
      { note: 'Without a code' },
    ];
    const { xml, warnings } = writeEslog({ ...minimal, notes });
    const qualifiers = messageSegments(xml)
      .filter((segment) => segment.name === 'S_FTX')
      .map(label);
    expect(qualifiers).toEqual(['S_FTX SUR', 'S_FTX GEN', 'S_FTX GEN', 'S_FTX DOC']);
    expect(warnings.map((warning) => warning.term)).toEqual(['BT-21']);
  });
  it('reports what e-SLOG cannot carry', () => {
    const { warnings } = writeEslog(loadFixture('ubl-allowances.json'));
    expect(warnings.map((warning) => warning.term)).toEqual(['BG-24', 'BT-18-1', 'BT-30-1', 'BT-47-1']);
    expect(warnings[0]).toMatchObject({ field: 'supportingDocuments', value: 'SPEC-88' });
    // Text from the invoice stays out of the message.
    expect(warnings[0]?.message).not.toContain('SPEC-88');
  });

  it("leaves out a business process type longer than e-SLOG's 17 characters, with a warning", () => {
    const peppol = 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0';
    const long = writeEslog({ ...minimal, processControl: { businessProcessType: peppol, specificationIdentifier: 'urn:cen.eu:en16931:2017' } });
    expect(long.warnings).toEqual([expect.objectContaining({ term: 'BT-23', field: 'processControl.businessProcessType', value: peppol })]);
    expect(long.warnings[0]?.message).not.toContain(peppol);
    expect(long.xml).not.toContain('D_4441');
    expect(schemaErrors(long.xml)).toEqual([]);
    const short = writeEslog({ ...minimal, processControl: { businessProcessType: 'P1', specificationIdentifier: 'urn:cen.eu:en16931:2017' } });
    expect(short.warnings).toEqual([]);
    expect(short.xml).toContain('<D_4441>P1</D_4441>');
  });

  it('uses the invoice number as the message reference only when it fits', () => {
    const longNumber = { ...minimal, number: 'RACUN-2026-000001' };
    expect(() => writeEslog(longNumber)).toThrow(EslogWriteError);
    expect(writeEslog(longNumber, { messageReference: 'M1' }).xml).toContain('<D_0062>M1</D_0062>');
  });

  it('escapes text and writes cents exactly', () => {
    const invoice = { ...minimal, seller: { ...minimal.seller, name: 'A & B <d.o.o.>' } };
    const { xml } = writeEslog(invoice);
    expect(xml).toContain('<D_3036>A &amp; B &lt;d.o.o.&gt;</D_3036>');
    expect(xml).toContain('<D_5004>0.05</D_5004>');
    expect(schemaErrors(xml)).toEqual([]);
  });

  it('refuses text that XML cannot represent', () => {
    const invoice = { ...minimal, seller: { ...minimal.seller, name: 'bad\u0001name' } };
    expect(() => writeEslog(invoice)).toThrow(XmlWriteError);
  });
});

describe('textParts', () => {
  it.each([
    ['one line', ['one line']],
    ['a\nb\nc', ['a', 'b', 'c']],
    ['a\n\nb', ['a\n', 'b']],
    ['\nstarts blank', ['\nstarts blank']],
    ['ends blank\n', ['ends blank\n']],
    ['1\n2\n3\n4\n5\n6\n7', ['1', '2', '3', '4', '5\n6\n7']],
  ])('splits %j into parts that join back to it', (text, parts) => {
    expect(textParts(text)).toEqual(parts);
    expect(textParts(text).join('\n')).toBe(text);
  });

});
