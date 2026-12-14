import { readdirSync, readFileSync } from 'node:fs';
import { XmlReadError } from '@sloval/core';
import { describe, expect, it } from 'vitest';
import { PEPPOL_EXAMPLES, peppolFile } from '../../../scripts/peppol-sources.ts';
import { checkSchema } from './schema.ts';

const sources = new URL('../../../docs/sources/', import.meta.url);
const read = (path: string): string => readFileSync(new URL(path.split('/').map(encodeURIComponent).join('/'), sources), 'utf8');
const xmlFiles = (folder: string): string[] =>
  readdirSync(new URL(folder, sources))
    .filter((name) => name.endsWith('.xml'))
    .sort()
    .map((name) => folder + name);

const eslogSample = read('eslog-2-0/sample_eSLOG20_INVOIC_v200_with_BT.xml');
// OpenPeppol's example invoices, downloaded before the tests run (scripts/peppol-sources.ts).
const peppolExamples = peppolFile('rules/examples/');
const peppolExample = (name: string): string => readFileSync(new URL(name, peppolExamples), 'utf8');

describe('checkSchema', () => {
  it.each(['eslog-2-0/sample_eSLOG20_INVOIC_v200_with_BT.xml', ...xmlFiles('eslog-2-0-guidance/primeri-davcne-kode/')])(
    'finds the official e-SLOG example %s valid',
    (path) => {
      expect(checkSchema(read(path))).toEqual({ kind: 'eslog', problems: [] });
    },
  );

  it.each(PEPPOL_EXAMPLES)('finds the official Peppol example %s valid', (name) => {
    const { kind, problems } = checkSchema(peppolExample(name));
    expect(kind).toBe(name.includes('creditnote') ? 'ubl-creditnote' : 'ubl-invoice');
    expect(problems).toEqual([]);
  });

  it('reports where an e-SLOG document breaks the schema', () => {
    const { kind, problems } = checkSchema(eslogSample.replace('<D_1004>TOSL110</D_1004>', '<D_1004>TOSL110</D_1004><D_9999>x</D_9999>'));
    expect(kind).toBe('eslog');
    expect(problems.length).toBeGreaterThan(0);
    expect(problems[0]?.line).toBeGreaterThan(0);
    expect(problems[0]?.detail).toContain('D_9999');
  });

  it('reports a UBL document with its elements in the wrong order', () => {
    const xml = peppolExample('base-example.xml').replace(/(<cbc:ID>Snippet1<\/cbc:ID>)(\s*)(<cbc:IssueDate>[^<]*<\/cbc:IssueDate>)/, '$3$2$1');
    expect(checkSchema(xml).problems).not.toEqual([]);
  });

  it('does not recognise other XML', () => {
    expect(checkSchema('<Order xmlns="urn:example"/>')).toEqual({ kind: undefined, problems: [] });
  });

  it('refuses unsafe or broken XML before validating', () => {
    expect(() => checkSchema(eslogSample.replace('<Invoice', '<!DOCTYPE Invoice [<!ENTITY x "y">]><Invoice'))).toThrow(XmlReadError);
    expect(() => checkSchema('not xml')).toThrow(XmlReadError);
  });
});

// The UBL schemas import ETSI's XAdES schemas, which check the qualifying properties of a signature in a
// UBL extension. validate carries ETSI's own (EN 319 132-1, BSD-3-Clause), not OASIS's copies of TS 101
// 903's (scripts/ubl-schemas.ts). They agree on XAdES 1.3.2's own elements, valid or not. They differ
// where OASIS's copy of XAdES 1.4.1 follows a draft (ArchiveTimeStampV2, UR), and in EN 319 132's additions:
// the V2 elements, an Id on a countersignature, and other namespaces' elements in the signed properties.
// KoSIT uses OASIS's copies, so on those it gives the other answer.
describe('checkSchema on signed UBL invoices', () => {
  const signedInfo =
    '<ds:SignedInfo><ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>' +
    '<ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/>' +
    '<ds:Reference URI=""><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/><ds:DigestValue>AAAA</ds:DigestValue></ds:Reference>' +
    '</ds:SignedInfo><ds:SignatureValue>AAAA</ds:SignatureValue>';
  const timeStamp = '<xades:EncapsulatedTimeStamp>AAAA</xades:EncapsulatedTimeStamp>';
  const signed = (signedProperties: string, unsignedProperties = ''): string => {
    const unsigned = unsignedProperties === '' ? '' : `<xades:UnsignedProperties><xades:UnsignedSignatureProperties>${unsignedProperties}</xades:UnsignedSignatureProperties></xades:UnsignedProperties>`;
    const extension =
      '<ext:UBLExtensions xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2"><ext:UBLExtension><ext:ExtensionContent>' +
      '<sig:UBLDocumentSignatures xmlns:sig="urn:oasis:names:specification:ubl:schema:xsd:CommonSignatureComponents-2"' +
      ' xmlns:sac="urn:oasis:names:specification:ubl:schema:xsd:SignatureAggregateComponents-2"' +
      ' xmlns:sbc="urn:oasis:names:specification:ubl:schema:xsd:SignatureBasicComponents-2">' +
      '<sac:SignatureInformation><cbc:ID>urn:oasis:names:specification:ubl:signature:1</cbc:ID>' +
      '<sbc:ReferencedSignatureID>urn:oasis:names:specification:ubl:signature:Invoice</sbc:ReferencedSignatureID>' +
      `<ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#" Id="signature">${signedInfo}<ds:Object>` +
      '<xades:QualifyingProperties xmlns:xades="http://uri.etsi.org/01903/v1.3.2#" xmlns:xades141="http://uri.etsi.org/01903/v1.4.1#" Target="#signature">' +
      `<xades:SignedProperties><xades:SignedSignatureProperties>${signedProperties}</xades:SignedSignatureProperties></xades:SignedProperties>${unsigned}` +
      '</xades:QualifyingProperties></ds:Object></ds:Signature>' +
      '</sac:SignatureInformation></sig:UBLDocumentSignatures></ext:ExtensionContent></ext:UBLExtension></ext:UBLExtensions>';
    return peppolExample('base-example.xml').replace('<cbc:CustomizationID>', `${extension}$&`);
  };
  const signingTime = '<xades:SigningTime>2026-12-04T10:00:00Z</xades:SigningTime>';
  const problems = (xml: string): string[] => checkSchema(xml).problems.map(({ detail }) => detail);

  it('checks XAdES 1.3.2 properties as both sets of schemas do', () => {
    expect(problems(signed(signingTime, `<xades:SignatureTimeStamp>${timeStamp}</xades:SignatureTimeStamp>`))).toEqual([]);
    expect(problems(signed('<xades:SigningTime>yesterday</xades:SigningTime>'))).toEqual([expect.stringContaining("'yesterday' is not a valid value of the atomic type 'xs:dateTime'")]);
    expect(problems(signed(`${signingTime}<xades:Unknown/>`))).toEqual([expect.stringContaining('Unknown')]);
  });

  it("accepts XAdES 1.4.1 as ETSI publishes it, and EN 319 132's additions", () => {
    expect(problems(signed(signingTime, `<xades141:ArchiveTimeStamp>${timeStamp}</xades141:ArchiveTimeStamp>`))).toEqual([]);
    expect(problems(signed(signingTime, '<xades141:TimeStampValidationData URI="#data"/>'))).toEqual([]);
    const certificate =
      '<xades:SigningCertificateV2><xades:Cert><xades:CertDigest><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>' +
      '<ds:DigestValue>AAAA</ds:DigestValue></xades:CertDigest></xades:Cert></xades:SigningCertificateV2>';
    expect(problems(signed(`${signingTime}${certificate}`))).toEqual([]);
    expect(problems(signed(signingTime, `<xades:CounterSignature Id="countersignature"><ds:Signature>${signedInfo}</ds:Signature></xades:CounterSignature>`))).toEqual([]);
    // Any declared element from another namespace, here UBL's own Note.
    expect(problems(signed(`${signingTime}<cbc:Note>A note</cbc:Note>`))).toEqual([]);
  });

  it("refuses the draft names in OASIS's copy of XAdES 1.4.1, which KoSIT accepts", () => {
    expect(problems(signed(signingTime, `<xades141:ArchiveTimeStampV2>${timeStamp}</xades141:ArchiveTimeStampV2>`))).toEqual([expect.stringContaining('ArchiveTimeStampV2')]);
    expect(problems(signed(signingTime, '<xades141:TimeStampValidationData UR="#data"/>'))).toEqual([expect.stringContaining("attribute 'UR'")]);
  });
});
