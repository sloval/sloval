import { withXmlDocument } from '@sloval/core';
import { ParseOption, XmlBufferInputProvider, XmlDocument, XmlValidateError, XsdValidator, xmlRegisterInputProvider } from 'libxml2-wasm';
import { SCHEMA_FILES } from './schemas.generated.ts';

// Checks an invoice against its XML Schema: e-SLOG 2.0 or UBL 2.1. The schemas are carried in
// schemas.generated.ts and loaded from memory, so the check works offline and without a file system.

/** The documents this package validates. */
export type DocumentKind = 'eslog' | 'ubl-invoice' | 'ubl-creditnote';

const ROOTS: readonly { kind: DocumentKind; name: string; namespace: string; schema: string }[] = [
  { kind: 'eslog', name: 'Invoice', namespace: 'urn:eslog:2.00', schema: 'eslog/eSLOG20_INVOIC_v200.xsd' },
  { kind: 'ubl-invoice', name: 'Invoice', namespace: 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2', schema: 'ubl/maindoc/UBL-Invoice-2.1.xsd' },
  {
    kind: 'ubl-creditnote',
    name: 'CreditNote',
    namespace: 'urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2',
    schema: 'ubl/maindoc/UBL-CreditNote-2.1.xsd',
  },
];

/** Schemas are registered under this prefix, so their relative imports resolve among themselves. */
const PREFIX = 'sloval-schemas/';

export interface SchemaProblem {
  readonly line: number;
  /** libxml2's description. It quotes the document's element names and values, so it is untrusted data. */
  readonly detail: string;
}

export interface SchemaCheck {
  /** What the document is, by its root element; undefined when it is neither e-SLOG nor UBL. */
  readonly kind: DocumentKind | undefined;
  readonly problems: readonly SchemaProblem[];
}

let registered = false;
const validators = new Map<string, XsdValidator>();

function validatorFor(schema: string): XsdValidator {
  if (!registered) {
    const encoder = new TextEncoder();
    const buffers = Object.fromEntries(Object.entries(SCHEMA_FILES).map(([path, text]) => [PREFIX + path, encoder.encode(text)]));
    xmlRegisterInputProvider(new XmlBufferInputProvider(buffers));
    registered = true;
  }
  let validator = validators.get(schema);
  if (validator === undefined) {
    const text = SCHEMA_FILES[schema];
    if (text === undefined) throw new Error(`Missing schema ${schema}.`);
    // The schemas are ours, from docs/sources; they still never reach the network.
    const doc = XmlDocument.fromString(text, { url: PREFIX + schema, option: ParseOption.XML_PARSE_NONET });
    validator = XsdValidator.fromDoc(doc);
    validators.set(schema, validator);
  }
  return validator;
}

/**
 * Checks a document against the XML Schema for its kind. Throws XmlReadError (from core) when the
 * input isn't safe, well-formed XML; returns no kind when it is neither e-SLOG nor UBL.
 */
export function checkSchema(xml: string): SchemaCheck {
  return withXmlDocument(xml, (doc) => {
    const root = ROOTS.find((candidate) => doc.root.name === candidate.name && doc.root.namespaceUri === candidate.namespace);
    if (root === undefined) return { kind: undefined, problems: [] };
    try {
      validatorFor(root.schema).validate(doc);
      return { kind: root.kind, problems: [] };
    } catch (error) {
      if (!(error instanceof XmlValidateError)) throw error;
      return { kind: root.kind, problems: error.details.map((detail) => ({ line: detail.line, detail: detail.message.trim() })) };
    }
  });
}
