// Asks VIES each check in fixtures/vies/ again, through the client, and compares VIES's answer with the
// hand-written one there. It compares the client's verdict on each (valid or not, with a name and address
// or not, or its error's code), the URL and request the client sent, the HTTP status, and the fields:
// for each, whether VIES shares it, marks it as not shared (»---«, empty or spaces), or gives true, false
// or a code. The fixtures are written by hand, not recorded, as VIES's terms forbid copying its contents
// (docs/SOURCES.md); this is how they stay true to what VIES answers. It prints only what differs, by
// field name, and the client's verdicts, never VIES's values, and exits with 1 when anything differs.
// Usage:
//
//   pnpm vies:check
import { readdirSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { checkVatNumber, ViesError } from '../packages/lookup/src/vies/index.ts';

interface Exchange {
  url: string;
  request: unknown;
  status: number;
  body: unknown;
}

interface Fixture extends Exchange {
  vatNumber: string;
  testService: boolean;
}

/** What kind of value a field holds: its value if it is true, false or a code, else what kind of text it is. */
function kind(key: string, value: unknown): unknown {
  if (Array.isArray(value)) return value.map(shape);
  if (typeof value !== 'string') return value;
  if (['countryCode', 'vatNumber', 'error'].includes(key) || key.endsWith('Match')) return value;
  if (value === '---') return 'not shared (---)';
  if (value.trim() === '') return value === '' ? 'not shared (empty)' : 'not shared (spaces)';
  return key === 'requestDate' ? 'a time' : 'text';
}

/** The fields of an answer's body by kind, or what the body is when it isn't an object. */
function shape(body: unknown): unknown {
  if (body === undefined) return 'not JSON';
  if (body === null) return 'null';
  if (Array.isArray(body)) return 'an array';
  if (typeof body !== 'object') return typeof body;
  return Object.fromEntries(Object.entries(body).map(([key, value]) => [key, kind(key, value)]));
}

/** A field's name as printed: VIES chooses it, so only a name of a field's usual form is. */
function label(key: string): string {
  return /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) ? key : 'a field with an unusual name';
}

/** What differs between the hand-written exchange and VIES's, by name. */
function differences(fixture: Fixture, answer: Exchange): string[] {
  const found: string[] = [];
  if (answer.url !== fixture.url) found.push('url');
  if (!isDeepStrictEqual(answer.request, fixture.request)) found.push('request');
  if (answer.status !== fixture.status) found.push('status');
  const expected = shape(fixture.body) as Record<string, unknown>;
  const actual = shape(answer.body);
  if (typeof actual !== 'object' || actual === null) return [...found, `the body (${String(actual)})`];
  const fields = actual as Record<string, unknown>;
  for (const key of new Set([...Object.keys(expected), ...Object.keys(fields)])) {
    if (!Object.hasOwn(fields, key)) found.push(`${label(key)} (missing)`);
    else if (!Object.hasOwn(expected, key)) found.push(`${label(key)} (new)`);
    else if (!isDeepStrictEqual(fields[key], expected[key])) found.push(label(key));
  }
  return found;
}

/** The client's verdict on a check: whether the number is valid and what is shared, or its error's code. */
async function verdict(fixture: Fixture, fetch: typeof globalThis.fetch): Promise<string> {
  try {
    const check = await checkVatNumber(fixture.vatNumber, { fetch, testService: fixture.testService });
    return [check.valid ? 'valid' : 'invalid', ...(check.name === undefined ? [] : ['with a name']), ...(check.address === undefined ? [] : ['with an address'])].join(', ');
  } catch (error) {
    // A ViesError's code is VIES's only when it has a code's form, so it can be printed.
    if (error instanceof ViesError) return `error ${error.code}`;
    if (error instanceof RangeError) return 'refused by the client';
    throw error;
  }
}

const directory = new URL('../fixtures/vies/', import.meta.url);
let failed = false;
for (const file of readdirSync(directory).filter((name) => name.endsWith('.json')).sort()) {
  const fixture = JSON.parse(readFileSync(new URL(file, directory), 'utf8')) as Fixture;
  const replay = (() => Promise.resolve(new Response(JSON.stringify(fixture.body), { status: fixture.status, headers: { 'content-type': 'application/json' } }))) as typeof fetch;
  let answer: Exchange | undefined;
  const capture = (async (url: string, init?: RequestInit) => {
    const response = await fetch(url, init);
    const text = await response.text();
    let body: unknown;
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = undefined;
    }
    answer = { url, request: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined, status: response.status, body };
    return new Response(text, { status: response.status, headers: response.headers });
  }) as typeof fetch;
  const expected = await verdict(fixture, replay);
  const live = await verdict(fixture, capture);
  const name = file.replace(/\.json$/, '');
  if (answer === undefined) {
    console.log(`${name}: no answer from VIES (${live})`);
    failed = true;
    continue;
  }
  const found = differences(fixture, answer);
  if (live !== expected) found.unshift(`the client's verdict (${live}, where the fixture gives ${expected})`);
  console.log(found.length === 0 ? `${name}: same (${live})` : `${name}: differs in ${found.join(', ')}`);
  if (found.length > 0) failed = true;
}
if (failed) process.exitCode = 1;
