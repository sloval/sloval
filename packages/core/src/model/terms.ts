import * as z from 'zod';
import { Invoice } from './invoice.ts';
import { TERM_NAMES_SL } from './terms-sl.ts';

const TERM = /\((N?B[TG]-\d+(?:-\d+)?)/;

function unwrap(schema: z.ZodType): z.ZodType {
  return schema instanceof z.ZodOptional ? unwrap(schema.unwrap() as z.ZodType) : schema;
}

/** The term in a schema's description; for a list, the term of its items. */
function termOf(schema: z.ZodType): string | undefined {
  const inner = unwrap(schema);
  const description = schema.description ?? inner.description ?? (inner instanceof z.ZodArray ? (inner.element as z.ZodType).description : undefined);
  return description === undefined ? undefined : TERM.exec(description)?.[1];
}

/**
 * The business term (BT-n, BG-n, NBT-n, NBG-n) at a model path such as ["buyer", "name"],
 * read from the field descriptions; for a path inside a group, the nearest term above it.
 */
export function termAt(path: readonly PropertyKey[]): string | undefined {
  let schema: z.ZodType = Invoice;
  let term: string | undefined;
  for (const key of path) {
    schema = unwrap(schema);
    if (schema instanceof z.ZodObject && typeof key === 'string' && Object.hasOwn(schema.shape, key)) {
      schema = schema.shape[key] as z.ZodType;
    } else if (schema instanceof z.ZodArray && typeof key === 'number') {
      schema = schema.element as z.ZodType;
    } else {
      break;
    }
    term = termOf(schema) ?? term;
  }
  return term;
}

const NAMED_TERM = /^(.+?) \((N?B[TG]-\d+(?:-\d+)?)[),]/;

function collectNames(schema: z.ZodType, names: Map<string, string>): void {
  const inner = unwrap(schema);
  for (const description of [schema.description, inner.description]) {
    const match = description === undefined ? null : NAMED_TERM.exec(description);
    if (match?.[1] !== undefined && match[2] !== undefined && !names.has(match[2])) names.set(match[2], match[1]);
  }
  if (inner instanceof z.ZodObject) for (const field of Object.values(inner.shape)) collectNames(field as z.ZodType, names);
  else if (inner instanceof z.ZodArray) collectNames(inner.element as z.ZodType, names);
}

let englishNames: ReadonlyMap<string, string> | undefined;

/**
 * A business term's name in English, from the model's field descriptions, and in Slovene, from the
 * e-SLOG 2.0 manual (terms-sl.ts); a name is missing where its source has none.
 */
export function termName(id: string): { readonly en?: string; readonly sl?: string } {
  if (englishNames === undefined) {
    const names = new Map<string, string>();
    collectNames(Invoice, names);
    englishNames = names;
  }
  const en = englishNames.get(id);
  const sl = TERM_NAMES_SL[id];
  return { ...(en === undefined ? {} : { en }), ...(sl === undefined ? {} : { sl }) };
}
