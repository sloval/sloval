import { ParseOption, XmlCData, XmlDocument, XmlElement, XmlParseError, XmlText } from 'libxml2-wasm';

// Parses XML with libxml2 (WebAssembly) into a plain, read-only tree. Invoices come from other
// companies, so the input is untrusted: documents with a DTD are refused, the text is always
// decoded as the JavaScript string it already is (UTF-8), and the parser never loads external
// entities or network resources. Large inputs are refused before parsing.

export interface XmlTreeAttribute {
  readonly name: string;
  readonly namespace: string;
  readonly value: string;
}

export interface XmlTreeNode {
  /** Local name, without a namespace prefix. */
  readonly name: string;
  readonly namespace: string;
  /** Location below the root, e.g. "M_INVOIC/G_SG2[2]/S_NAD/D_3035". */
  readonly path: string;
  /** The element's own text, exactly as written (for structural elements, usually whitespace). */
  readonly text: string;
  readonly attributes: readonly XmlTreeAttribute[];
  readonly children: readonly XmlTreeNode[];
}

export interface ParseXmlOptions {
  /** Largest accepted input, in characters. */
  readonly maxLength?: number;
}

export class XmlReadError extends Error {
  override name = 'XmlReadError';
}

/** 10 million characters: far above any invoice without attachments, well below memory trouble. */
export const DEFAULT_MAX_XML_LENGTH = 10_000_000;

function toNode(element: XmlElement, path: string): XmlTreeNode {
  const elements: XmlElement[] = [];
  let text = '';
  for (let node = element.firstChild; node !== null; node = node.next) {
    if (node instanceof XmlElement) elements.push(node);
    else if (node instanceof XmlText || node instanceof XmlCData) text += node.content;
  }
  const totals = new Map<string, number>();
  for (const child of elements) totals.set(child.name, (totals.get(child.name) ?? 0) + 1);
  const seen = new Map<string, number>();
  const children = elements.map((child) => {
    const index = (seen.get(child.name) ?? 0) + 1;
    seen.set(child.name, index);
    const step = (totals.get(child.name) ?? 0) > 1 ? `${child.name}[${index}]` : child.name;
    return toNode(child, path === '' ? step : `${path}/${step}`);
  });
  return {
    name: element.name,
    namespace: element.namespaceUri,
    path,
    text,
    attributes: element.attrs.map((attribute) => ({
      name: attribute.name,
      namespace: attribute.namespaceUri,
      value: attribute.value,
    })),
    children,
  };
}

/**
 * Parses untrusted XML safely and passes the libxml2 document to `use`, disposing of it afterwards.
 * Large inputs and documents with a DTD are refused, and the parser never loads external entities
 * or network resources. The document must not be used after `use` returns.
 */
export function withXmlDocument<T>(xml: string, use: (doc: XmlDocument) => T, options: ParseXmlOptions = {}): T {
  const maxLength = options.maxLength ?? DEFAULT_MAX_XML_LENGTH;
  if (xml.length > maxLength) {
    throw new XmlReadError(`The document is larger than ${maxLength} characters.`);
  }
  if (/<!DOCTYPE/i.test(xml)) {
    throw new XmlReadError('Documents with a DOCTYPE are not accepted.');
  }
  let doc: XmlDocument;
  try {
    // The string is already decoded, so libxml2 must not re-decode it from the XML declaration.
    // ParseOption values are bit flags: no network access, no external entities.
    doc = XmlDocument.fromString(xml, {
      encoding: 'utf-8',
      option: ParseOption.XML_PARSE_NONET | ParseOption.XML_PARSE_NO_XXE,
    });
  } catch (error) {
    if (error instanceof XmlParseError) throw new XmlReadError(`The XML is not well-formed: ${error.message.trim()}`);
    throw error;
  }
  try {
    if (doc.dtd !== null) throw new XmlReadError('Documents with a DOCTYPE are not accepted.');
    return use(doc);
  } finally {
    doc.dispose();
  }
}

export function parseXml(xml: string, options: ParseXmlOptions = {}): XmlTreeNode {
  return withXmlDocument(xml, (doc) => toNode(doc.root, ''), options);
}
