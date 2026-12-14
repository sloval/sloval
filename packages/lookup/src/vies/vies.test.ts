import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkVatNumber, splitVatNumber, VIES_ERRORS, ViesError } from './vies.ts';

// Answers written by hand in VIES's form (fixtures/vies/; `pnpm vies:check` compares them with VIES's) are
// replayed by a fake fetch that also requires the request each one answers.
interface Fixture {
  vatNumber: string;
  testService: boolean;
  url: string;
  request: unknown;
  status: number;
  body: unknown;
}

const FIXTURES = new URL('../../../../fixtures/vies/', import.meta.url);
const ANSWERS = new Map(
  readdirSync(FIXTURES).map((file) => [file.replace(/\.json$/, ''), JSON.parse(readFileSync(new URL(file, FIXTURES), 'utf8')) as Fixture]),
);

function fixture(name: string): Fixture {
  const found = ANSWERS.get(name);
  if (found === undefined) throw new Error(`No fixture ${name}`);
  return found;
}

/** A fetch that answers as the fixture says VIES does, after checking that the request is the one it answers. */
function replay(name: string): typeof fetch {
  const { url, request, status, body } = fixture(name);
  return ((requested: string, init?: RequestInit) => {
    expect(requested).toBe(url);
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
    expect(typeof init?.body === 'string' ? JSON.parse(init.body) : undefined).toEqual(request);
    return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
  }) as typeof fetch;
}

/** A fetch that answers with this status and body. */
function answer(status: number, body: string): typeof fetch {
  return (() => Promise.resolve(new Response(body, { status })));
}

/** VIES's way of refusing a request: actionSucceed false and an error code. */
function refusal(status: number, code: unknown): typeof fetch {
  return answer(status, JSON.stringify({ actionSucceed: false, errorWrappers: [{ error: code, message: 'text from VIES' }] }));
}

async function failure(promise: Promise<unknown>): Promise<ViesError> {
  const error: unknown = await promise.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(ViesError);
  return error as ViesError;
}

const KRKA = 'SI82646716';

describe('checkVatNumber', () => {
  it('checks a valid number, with the name and address its member state shares', async () => {
    expect(await checkVatNumber('SI 8264 6716', { fetch: replay('valid-krka') })).toEqual({
      vatNumber: KRKA,
      countryCode: 'SI',
      valid: true,
      checkedAt: (fixture('valid-krka').body as { requestDate: string }).requestDate,
      name: 'KRKA, TOVARNA ZDRAVIL, D.D., NOVO MESTO',
      address: 'ŠMARJEŠKA CESTA 6, 8501 NOVO MESTO',
    });
  });

  it("finds a Slovenian VAT group member's own number invalid, and the group's valid", async () => {
    const member = await checkVatNumber('si91132550', { fetch: replay('invalid-vat-group-member') });
    expect(member).toMatchObject({ vatNumber: 'SI91132550', valid: false });
    expect(member).not.toHaveProperty('name');
    const group = await checkVatNumber('SI74126261', { fetch: replay('valid-vat-group') });
    expect(group).toMatchObject({ valid: true });
    expect(group.name).toMatch(/^VAT group \/ DDV skupina/);
    expect(group).not.toHaveProperty('address');
  });

  it('leaves out what VIES marks as not shared: »---«, empty or spaces', async () => {
    expect(await checkVatNumber('SIABC', { fetch: replay('invalid-letters') })).toEqual({ vatNumber: 'SIABC', countryCode: 'SI', valid: false, checkedAt: expect.any(String) as string });
    const unshared = JSON.stringify({ countryCode: 'DE', vatNumber: '123456789', requestDate: '2026-10-18T17:42:13.279Z', valid: true, name: '---', address: '---' });
    expect(await checkVatNumber('DE123456789', { fetch: answer(200, unshared) })).toEqual({ vatNumber: 'DE123456789', countryCode: 'DE', valid: true, checkedAt: '2026-10-18T17:42:13.279Z' });
  });

  it('uses the test service when asked', async () => {
    expect(await checkVatNumber('SI100', { fetch: replay('test-service-valid'), testService: true })).toMatchObject({ valid: true });
    expect(await checkVatNumber('SI200', { fetch: replay('test-service-invalid'), testService: true })).toMatchObject({ valid: false });
  });

  it("reports VIES's refusal of an unknown country, which it sends with HTTP 200", async () => {
    const error = await failure(checkVatNumber('XX12345678', { fetch: replay('unknown-country') }));
    expect(error).toMatchObject({ code: 'INVALID_INPUT', retry: false });
    expect(error.message).toContain('Greece is EL');
  });

  it('explains every listed error code, saying which may pass if tried again', async () => {
    for (const [code, { message, retry }] of VIES_ERRORS) {
      expect(await failure(checkVatNumber(KRKA, { fetch: refusal(200, code) }))).toMatchObject({ code, message, retry });
    }
    expect([...VIES_ERRORS].filter(([, { retry }]) => retry).map(([code]) => code)).toEqual([
      'MS_MAX_CONCURRENT_REQ',
      'GLOBAL_MAX_CONCURRENT_REQ',
      'MS_UNAVAILABLE',
      'TIMEOUT',
      'SERVICE_UNAVAILABLE',
      'IO_ERROR',
      'TECHNICAL_ERROR',
    ]);
  });

  it('passes an unknown code on, retrying unless the request was refused', async () => {
    expect(await failure(checkVatNumber(KRKA, { fetch: refusal(200, 'MS_MAX_CONCURRENT_REQ_TIME') }))).toMatchObject({ code: 'MS_MAX_CONCURRENT_REQ_TIME', retry: true });
    expect(await failure(checkVatNumber(KRKA, { fetch: refusal(500, 'VOW-ERR-1') }))).toMatchObject({ code: 'VOW-ERR-1', retry: true });
    expect(await failure(checkVatNumber(KRKA, { fetch: refusal(400, 'VOW-ERR-99') }))).toMatchObject({ code: 'VOW-ERR-99', retry: false });
  });

  it("doesn't repeat anything from VIES that isn't an error code", async () => {
    for (const code of ['constructor', '__proto__', 'toString', '<script>alert(1)</script>', 'X'.repeat(41), 42, null]) {
      const error = await failure(checkVatNumber(KRKA, { fetch: refusal(200, code) }));
      expect(error).toMatchObject({ code: 'HTTP_200', message: 'VIES answered HTTP 200 without an error code.' });
    }
    expect(await failure(checkVatNumber(KRKA, { fetch: answer(200, '{"actionSucceed":false}') }))).toMatchObject({ code: 'HTTP_200' });
  });

  it('fails clearly when VIES answers something other than a check', async () => {
    expect(await failure(checkVatNumber(KRKA, { fetch: answer(503, '<html>Service Unavailable</html>') }))).toMatchObject({ code: 'HTTP_503', retry: true });
    expect(await failure(checkVatNumber(KRKA, { fetch: answer(404, '<html>Not Found</html>') }))).toMatchObject({ code: 'HTTP_404', retry: false });
    expect(await failure(checkVatNumber(KRKA, { fetch: answer(404, '{}') }))).toMatchObject({ code: 'HTTP_404', retry: false });
    expect(await failure(checkVatNumber(KRKA, { fetch: answer(200, '<html></html>') }))).toMatchObject({ code: 'UNREADABLE' });
    const check = { countryCode: 'SI', vatNumber: '82646716', requestDate: '2026-10-18T17:42:13.279Z', valid: true };
    for (const body of [
      { ...check, valid: 'yes' },
      { ...check, requestDate: 'anything at all' },
      { ...check, requestDate: '1' },
      { ...check, vatNumber: '91132550' },
      { ...check, countryCode: 'AT' },
      { ...check, name: 'x'.repeat(1001) },
    ]) {
      expect(await failure(checkVatNumber(KRKA, { fetch: answer(200, JSON.stringify(body)) }))).toMatchObject({ code: 'UNREADABLE' });
    }
    expect(await failure(checkVatNumber(KRKA, { fetch: answer(200, `{"name":"${'x'.repeat(70_000)}"}`) }))).toMatchObject({ code: 'UNREADABLE' });
  });

  it("fails as unreachable when VIES can't be reached or is too slow, also while its answer arrives", async () => {
    const unreachable = (() => Promise.reject(new TypeError('fetch failed'))) as typeof fetch;
    expect(await failure(checkVatNumber(KRKA, { fetch: unreachable }))).toMatchObject({ code: 'UNREACHABLE', retry: true });
    const hanging = ((_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason as Error);
        });
      })) as typeof fetch;
    expect(await failure(checkVatNumber(KRKA, { fetch: hanging, timeoutMs: 10 }))).toMatchObject({ code: 'UNREACHABLE', retry: true });
    const trickling = ((_url: string, init?: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"countryCode":'));
          init?.signal?.addEventListener('abort', () => {
            controller.error(init.signal?.reason);
          });
        },
      });
      return Promise.resolve(new Response(body));
    }) as typeof fetch;
    expect(await failure(checkVatNumber(KRKA, { fetch: trickling, timeoutMs: 10 }))).toMatchObject({ code: 'UNREACHABLE', retry: true });
  });

  it('stops when the caller cancels', async () => {
    const controller = new AbortController();
    const hanging = ((_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason as Error);
        });
        controller.abort();
      })) as typeof fetch;
    expect(await failure(checkVatNumber(KRKA, { fetch: hanging, signal: controller.signal }))).toMatchObject({ code: 'ABORTED', retry: false });
  });

  it('refuses malformed options before asking VIES', async () => {
    const never = (() => Promise.reject(new Error('VIES was asked'))) as typeof fetch;
    for (const options of [{ timeoutMs: 0 }, { timeoutMs: -1 }, { timeoutMs: Number.NaN }, { timeoutMs: 2 ** 32 }, { baseUrl: 'not a url' }]) {
      await expect(checkVatNumber(KRKA, { fetch: never, ...options })).rejects.toThrow(RangeError);
    }
    await expect(checkVatNumber('82646716', { fetch: never })).rejects.toThrow(RangeError);
  });
});

describe('splitVatNumber', () => {
  it('splits a VAT number into its country code and number, ignoring spaces, dots and dashes', () => {
    expect(splitVatNumber('si 82.646-716')).toEqual({ countryCode: 'SI', number: '82646716' });
    expect(splitVatNumber('ATU12345678')).toEqual({ countryCode: 'AT', number: 'U12345678' });
    expect(splitVatNumber('IE1234567FA')).toEqual({ countryCode: 'IE', number: '1234567FA' });
    expect(splitVatNumber('BE 0123.456.789')).toEqual({ countryCode: 'BE', number: '0123456789' });
  });

  it('requires the country code, and 2 to 12 letters, digits, + or * after it', () => {
    for (const vatNumber of ['82646716', 'S1234', '', 'SI', 'SI1', `SI${'1'.repeat(13)}`, 'SI 1234/5']) {
      expect(() => splitVatNumber(vatNumber)).toThrow(RangeError);
    }
    expect(splitVatNumber('RO12')).toEqual({ countryCode: 'RO', number: '12' });
    expect(splitVatNumber(`NL${'1'.repeat(12)}`).number).toHaveLength(12);
  });
});
