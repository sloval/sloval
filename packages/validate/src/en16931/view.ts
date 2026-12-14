import { decimalFromCents, parseDecimal, type Decimal } from '@sloval/core';

// A typed view over what a reader read. Field names are checked against the model's types, but the
// values are trusted for nothing: any field may be missing or hold the wrong type, such as an amount
// the reader kept as text. Rules read through a view, so they also run on documents that fail the
// model check, and every value they report comes with its place in the model.

type Element<T> = T extends readonly (infer Item)[] ? Item : never;
type Key<T> = keyof T & string;

/** xs:decimal: an optional sign, then digits with an optional decimal point. */
const XS_DECIMAL = /^([+-]?)(\d*)(?:\.(\d*))?$/;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export class View<T> {
  readonly value: unknown;
  /** Location in the model, e.g. "lines.2.price"; empty for the invoice itself. */
  readonly path: string;

  constructor(value: unknown, path = '') {
    this.value = value;
    this.path = path;
  }

  private raw(key: string): unknown {
    return isRecord(this.value) ? this.value[key] : undefined;
  }

  /** The location of one of this object's fields. */
  field(key: Key<T>): string {
    return this.path === '' ? key : `${this.path}.${key}`;
  }

  /** A nested object; an empty view when it is missing or isn't an object. */
  get<K extends Key<T>>(key: K): View<NonNullable<T[K]>> {
    return new View(this.raw(key), this.field(key));
  }

  /** The items of an array field; none when it is missing or isn't an array. */
  items<K extends Key<T>>(key: K): View<Element<NonNullable<T[K]>>>[] {
    const value = this.raw(key);
    return Array.isArray(value) ? value.map((item: unknown, index) => new View<Element<NonNullable<T[K]>>>(item, `${this.field(key)}.${index}`)) : [];
  }

  /** Whether this object exists. */
  exists(): boolean {
    return isRecord(this.value);
  }

  /** Whether a field holds something: text that isn't blank, a number, an object, or a non-empty array. */
  has(key: Key<T>): boolean {
    const value = this.raw(key);
    if (typeof value === 'string') return value.trim() !== '';
    if (Array.isArray(value)) return value.length > 0;
    return value !== undefined && value !== null;
  }

  /** A text field, unless it is missing, blank or not text. */
  text(key: Key<T>): string | undefined {
    const value = this.raw(key);
    return typeof value === 'string' && value.trim() !== '' ? value : undefined;
  }

  /** An amount in integer cents, unless it is missing or the reader couldn't make cents of it. */
  cents(key: Key<T>): number | undefined {
    const value = this.raw(key);
    return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;
  }

  /**
   * An amount as an exact decimal, the way XPath reads it: from cents, or from the text a reader
   * kept because cents couldn't hold it (more than two decimals, or another currency, in which case
   * the text is followed by that currency, which XPath's sums ignore).
   */
  amount(key: Key<T>): Decimal | undefined {
    const value = this.raw(key);
    if (typeof value === 'number') return Number.isSafeInteger(value) ? decimalFromCents(value) : undefined;
    if (typeof value !== 'string') return undefined;
    const match = XS_DECIMAL.exec(value.trim().split(/\s+/)[0] ?? '');
    if (match === null) return undefined;
    const [, sign = '', whole = '', fraction = ''] = match;
    if (whole === '' && fraction === '') return undefined;
    return parseDecimal(`${sign === '-' ? '-' : ''}${whole === '' ? '0' : whole}${fraction === '' ? '' : `.${fraction}`}`);
  }

  /** A decimal field (price, quantity, rate, percentage), unless it is missing or not a decimal. */
  decimal(key: Key<T>): Decimal | undefined {
    const value = this.raw(key);
    return typeof value === 'string' ? parseDecimal(value) : undefined;
  }

  /** A field's value as text for a report: what the invoice holds, which is untrusted. */
  shown(key: Key<T>): string | undefined {
    const value = this.raw(key);
    return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined;
  }
}
