// A minimal XML writer: elements, attributes and text, with one namespace on the root.
// Writers build trees in the exact order their schema requires; this module only serialises.

export interface XmlElement {
  readonly name: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: readonly XmlNode[];
}

export type XmlNode = XmlElement | string;

/** Children that are `undefined` or `false` are skipped, so optional parts can be written inline. */
export type XmlChild = XmlNode | undefined | false;

// Characters XML 1.0 cannot represent at all, even escaped.
// eslint-disable-next-line no-control-regex
const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

export class XmlWriteError extends Error {
  override name = 'XmlWriteError';
}

export function element(name: string, attributes: Record<string, string>, ...children: XmlChild[]): XmlElement {
  return { name, attributes, children: children.filter((child): child is XmlNode => child !== undefined && child !== false) };
}

export function el(name: string, ...children: XmlChild[]): XmlElement {
  return element(name, {}, ...children);
}

/** An element holding a single text value, or nothing when the value is absent. */
export function leaf(name: string, value: string | undefined): XmlElement | undefined {
  return value === undefined ? undefined : el(name, value);
}

function escape(text: string, inAttribute: boolean): string {
  const invalid = INVALID_XML_CHARS.exec(text)?.[0];
  if (invalid !== undefined) {
    // The text itself may come from a parsed invoice, so only the character's code point is named.
    const codePoint = `U+${(invalid.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;
    throw new XmlWriteError(`Text contains ${codePoint}, a character that XML cannot represent.`);
  }
  // A parser normalises a raw carriage return to a line feed, and raw tabs and line breaks in an
  // attribute to spaces, so those are written as character references to survive a round trip.
  const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\r', '&#13;');
  return inAttribute ? escaped.replaceAll('"', '&quot;').replaceAll('\t', '&#9;').replaceAll('\n', '&#10;') : escaped;
}

function serializeElement(node: XmlElement, depth: number, lines: string[]): void {
  const indent = '\t'.repeat(depth);
  const attributes = Object.entries(node.attributes)
    .map(([key, value]) => ` ${key}="${escape(value, true)}"`)
    .join('');
  const [first] = node.children;
  if (first === undefined) {
    lines.push(`${indent}<${node.name}${attributes}/>`);
  } else if (node.children.length === 1 && typeof first === 'string') {
    lines.push(`${indent}<${node.name}${attributes}>${escape(first, false)}</${node.name}>`);
  } else {
    lines.push(`${indent}<${node.name}${attributes}>`);
    for (const child of node.children) {
      if (typeof child === 'string') {
        throw new XmlWriteError(`Element ${node.name} mixes text with child elements`);
      }
      serializeElement(child, depth + 1, lines);
    }
    lines.push(`${indent}</${node.name}>`);
  }
}

/** Serialises a document as UTF-8 XML, indented with tabs. */
export function serialize(root: XmlElement): string {
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>'];
  serializeElement(root, 0, lines);
  return `${lines.join('\n')}\n`;
}
