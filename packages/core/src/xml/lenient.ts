import type { ReadIssue, ReadResult } from '../model/issues.ts';
import { Invoice } from '../model/invoice.ts';
import { termAt } from '../model/terms.ts';
import type { XmlTreeAttribute, XmlTreeNode } from './reader.ts';

// The parts every lenient reader shares. A reader reads what its mapping knows and marks it read;
// everything left over is reported, so nothing in the document is lost silently. Data that doesn't
// fit the model is still returned, and the model check turns it into issues.

export type Data = Record<string, unknown>;

/** An amount kept as text because cents can't hold it; replaced by its text before the model check. */
export class RawAmount {
  readonly text: string;
  readonly message: string;
  readonly xmlPath: string;

  constructor(text: string, message: string, xmlPath: string) {
    this.text = text;
    this.message = message;
    this.xmlPath = xmlPath;
  }
}

/** xs:decimal: an optional sign, then digits with an optional decimal point. */
const AMOUNT = /^([+-]?)(\d*)(?:\.(\d*))?$/;

/** An xs:decimal amount in integer cents, or a RawAmount explaining why cents can't hold it. */
export function parseAmount(text: string, xmlPath: string): number | RawAmount {
  const match = AMOUNT.exec(text.trim());
  const [, sign = '', whole = '', fraction = ''] = match ?? [];
  if (match === null || (whole === '' && fraction === '')) {
    return new RawAmount(text, 'This is not an amount.', xmlPath);
  }
  // EN 16931 allows two decimals in an amount, counted as written (BR-DEC-n), so 1.000 breaks it too.
  if (fraction.length > 2) {
    return new RawAmount(text, 'This amount has more than two decimals, which EN 16931 does not allow.', xmlPath);
  }
  const cents = Number(`${whole === '' ? '0' : whole}${fraction.padEnd(2, '0')}`);
  if (!Number.isSafeInteger(cents)) return new RawAmount(text, 'This amount is too large.', xmlPath);
  return sign === '-' && cents !== 0 ? -cents : cents;
}

/** xs:decimal with its parts: sign, whole digits, fraction digits. */
const DECIMAL = /^([+-]?)(\d*)(?:\.(\d*))?$/;

/**
 * An xs:decimal value (price, quantity, rate, percentage) in the model's form. XML allows a plus
 * sign, leading zeros and a bare decimal point ("+5", "00", ".5", "5."), and senders use them, so
 * they are written the plain way ("5", "0", "0.5", "5"). The value and its decimals are unchanged.
 * Text that is not a decimal is returned trimmed, for the model check to report.
 */
export function normalizeDecimal(text: string): string {
  const trimmed = text.trim();
  const match = DECIMAL.exec(trimmed);
  const [, sign = '', whole = '', fraction = ''] = match ?? [];
  if (match === null || (whole === '' && fraction === '')) return trimmed;
  const digits = whole.replace(/^0+(?=\d)/, '') || '0';
  return `${sign === '-' ? '-' : ''}${digits}${fraction === '' ? '' : `.${fraction}`}`;
}

/** Drops undefined values and empty arrays; returns undefined when nothing is left. */
export function compact(value: Data): Data | undefined {
  const entries = Object.entries(value).filter(([, item]) => item !== undefined && !(Array.isArray(item) && item.length === 0));
  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}

export function list(items: readonly (Data | undefined)[]): Data[] | undefined {
  const present = items.filter((item): item is Data => item !== undefined);
  return present.length === 0 ? undefined : present;
}

/** Tracks what was read from a parsed tree and reports the rest. */
export class TreeReader {
  private readonly textRead = new Set<XmlTreeNode>();
  private readonly attributesRead = new Map<XmlTreeNode, Set<string>>();
  private readonly subtreesRead = new Set<XmlTreeNode>();
  readonly issues: ReadIssue[] = [];

  issue(issue: ReadIssue): void {
    this.issues.push(issue);
  }

  /** Marks an element's own text as read. */
  markText(node: XmlTreeNode): void {
    this.textRead.add(node);
  }

  markAttribute(node: XmlTreeNode, name: string): void {
    const names = this.attributesRead.get(node) ?? new Set<string>();
    names.add(name);
    this.attributesRead.set(node, names);
  }

  /** Marks an element and everything in it as handled, e.g. after reporting it. */
  markHandled(node: XmlTreeNode): void {
    this.subtreesRead.add(node);
  }

  /** Reports each repeat once, however often its parent is read. */
  repeats(nodes: readonly XmlTreeNode[], what: string): void {
    for (const node of nodes) {
      if (this.subtreesRead.has(node)) continue;
      this.issue({ severity: 'warning', message: `Only the first ${what} is read; this repeat was not kept.`, xmlPath: node.path });
      this.markHandled(node);
    }
  }

  /**
   * Reports what no mapping read: element text, text between elements and attributes. Attributes
   * for which `ignore` returns true are syntax bookkeeping, such as schema locations.
   */
  reportUnread(node: XmlTreeNode, ignore: (node: XmlTreeNode, attribute: XmlTreeAttribute) => boolean): void {
    if (this.subtreesRead.has(node)) return;
    const attributesRead = this.attributesRead.get(node);
    for (const attribute of node.attributes) {
      if (attributesRead?.has(attribute.name) === true || ignore(node, attribute)) continue;
      this.issue({
        severity: 'info',
        message: 'Not carried: an attribute the official mapping does not use.',
        xmlPath: `${node.path}/@${attribute.name}`,
        value: attribute.value,
      });
    }
    if (!this.textRead.has(node) && node.text.trim() !== '') {
      this.issue({
        severity: 'info',
        message:
          node.children.length === 0
            ? 'Not carried: the official mapping has no business term for this element.'
            : 'Not carried: text between elements.',
        xmlPath: node.path,
        value: node.text,
      });
    }
    for (const child of node.children) this.reportUnread(child, ignore);
  }
}

/** Replaces each RawAmount with its text, recording which model field it was in. */
function settleAmounts(value: unknown, path: readonly (string | number)[], found: Map<string, RawAmount>): unknown {
  if (value instanceof RawAmount) {
    found.set(path.join('.'), value);
    return value.text;
  }
  if (Array.isArray(value)) return value.map((item: unknown, index) => settleAmounts(item, [...path, index], found));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, settleAmounts(item, [...path, key], found)]));
  }
  return value;
}

/**
 * Checks the data read against the model. Model errors name the business term and field; an
 * amount that cents couldn't hold is explained with its place in the XML.
 */
export function checkModel(read: Data, issues: readonly ReadIssue[]): ReadResult {
  const amounts = new Map<string, RawAmount>();
  const data = settleAmounts(read, [], amounts) as Data;
  const parsed = Invoice.safeParse(data);
  const modelIssues = (parsed.error?.issues ?? []).map((issue): ReadIssue => {
    const field = issue.path.join('.');
    const term = termAt(issue.path);
    const amount = amounts.get(field);
    const details = amount === undefined ? { message: issue.message } : { message: amount.message, xmlPath: amount.xmlPath, value: amount.text };
    return term === undefined ? { severity: 'error', ...details, field } : { severity: 'error', ...details, term, field };
  });
  return {
    invoice: parsed.success ? parsed.data : undefined,
    data,
    issues: [...issues, ...modelIssues],
  };
}
