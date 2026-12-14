import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PEPPOL_RULE_TEXT, PEPPOL_TEXT_LEFT_OUT } from '../../test/kosit-daemon.ts';
import { KositError, kositClient, readKositReport } from './client.ts';

// The daemon's responses to the samples in packages/validate/test/kosit-daemon.ts, recorded by
// `pnpm kosit:daemon-check --record` as fixtures/kosit-daemon/<sample>.<HTTP status>.xml, with the
// texts of Peppol's and national rules left out.
const directory = new URL('../../../../fixtures/kosit-daemon/', import.meta.url);
const recorded = new Map(
  readdirSync(directory).flatMap((file) => {
    const match = /^(.+)\.(\d{3})\.xml$/.exec(file);
    return match?.[1] === undefined ? [] : [[match[1], { status: Number(match[2]), body: readFileSync(new URL(file, directory), 'utf8') }] as const];
  }),
);
const response = (name: string): { status: number; body: string } => {
  const found = recorded.get(name);
  if (found === undefined) throw new Error(`No recorded response ${name}.`);
  return found;
};
const corpusRecording = JSON.parse(readFileSync(new URL('../../../../fixtures/kosit-corpus.json', import.meta.url), 'utf8')) as Record<string, { messages: string[] }>;

describe('the recordings', () => {
  it("carry no text of Peppol's or national rules, for which OpenPeppol states no licence", () => {
    const texts = [...recorded.values()].flatMap(({ body }) => [...body.matchAll(PEPPOL_RULE_TEXT)].map((match) => match[2]));
    expect(texts.length).toBeGreaterThan(0);
    expect(new Set(texts)).toEqual(new Set([PEPPOL_TEXT_LEFT_OUT]));
  });
});

describe('readKositReport', () => {
  it('reads an accepted invoice', () => {
    expect(readKositReport(response('accepted').body)).toEqual({ acceptable: true, scenario: 'Peppol Billing BIS 3 - UBL Invoice', messages: [] });
  });

  it('reads a Schematron error with its step, code, text and location', () => {
    const report = readKositReport(response('en16931-error').body);
    expect(report.acceptable).toBe(false);
    expect(report.messages).toEqual([
      expect.objectContaining({ step: 'val-sch.1', level: 'error', code: 'BR-07', text: '[BR-07]-An Invoice shall contain the Buyer name (BT-44).', xpath: expect.stringContaining('Invoice') as unknown }),
    ]);
  });

  it('reads EN 16931, Peppol and national messages, errors and warnings, as the command line reports them', () => {
    const report = readKositReport(response('peppol-errors').body);
    expect(report.messages.map((message) => `${message.level} ${message.code ?? ''}`).sort()).toEqual(corpusRecording['golden-eslog-sample']?.messages);
    expect(new Set(report.messages.map((message) => message.step))).toEqual(new Set(['val-sch.1', 'val-sch.2']));
  });

  it('reads a report where no scenario applied', () => {
    expect(readKositReport(response('not-peppol').body)).toEqual({ acceptable: false, scenario: undefined, messages: [] });
  });

  it('reads an XSD error with its line and column', () => {
    const report = readKositReport(response('xsd-error').body);
    expect(report.messages).toHaveLength(1);
    expect(report.messages[0]).toMatchObject({ step: 'val-xsd', level: 'error', line: expect.any(Number) as unknown, column: expect.any(Number) as unknown });
    expect(report.messages[0]?.code).toMatch(/^cvc-/);
  });

  it('reads the report for input that is not XML', () => {
    const report = readKositReport(response('not-xml').body);
    expect(report.scenario).toBeUndefined();
    expect(report.messages).toEqual([expect.objectContaining({ step: 'val-xml', level: 'error', code: 'generic-error' })]);
  });

  it('refuses what is not a KoSIT report', () => {
    expect(() => readKositReport('<html><body>Bad gateway</body></html>')).toThrow(KositError);
    expect(() => readKositReport('Bad gateway')).toThrow(KositError);
    expect(() => readKositReport('<rep:report xmlns:rep="http://www.xoev.de/de/validator/varl/1"/>')).toThrow(KositError);
  });
});

type Fetch = typeof fetch;

/** A fetch that records its requests and answers with the given response. */
function fakeFetch(answer: (url: string) => Response | Promise<Response>): { fetch: Fetch; requests: { url: string; init: RequestInit | undefined }[] } {
  const requests: { url: string; init: RequestInit | undefined }[] = [];
  const doFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    requests.push({ url, init });
    return answer(url);
  }) as Fetch;
  return { fetch: doFetch, requests };
}

describe('kositClient', () => {
  it.each([...recorded.keys()])('posts the XML and reads the %s response', async (name) => {
    const { status, body } = response(name);
    const fake = fakeFetch(() => new Response(body, { status }));
    const report = await kositClient({ url: 'http://kosit:8080', fetch: fake.fetch }).validate('<Invoice/>');
    expect(report).toEqual(readKositReport(body));
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]?.url).toBe('http://kosit:8080/');
    expect(fake.requests[0]?.init).toMatchObject({ method: 'POST', body: '<Invoice/>', headers: { 'Content-Type': 'application/xml; charset=UTF-8' } });
  });

  it('sends the document as UTF-8 and says so in its XML declaration', async () => {
    const fake = fakeFetch(() => new Response(response('accepted').body));
    const client = kositClient({ url: 'http://kosit:8080', fetch: fake.fetch });
    await client.validate(`<?xml version="1.0" encoding='ISO-8859-2' standalone="yes"?>\n<Invoice>Žiga</Invoice>`);
    await client.validate('\uFEFF<?xml version="1.0" encoding="windows-1250"?><Invoice/>');
    await client.validate('<Invoice encoding="ISO-8859-2"/>');
    expect(fake.requests.map((request) => request.init?.body)).toEqual([
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Invoice>Žiga</Invoice>',
      '\uFEFF<?xml version="1.0" encoding="UTF-8"?><Invoice/>',
      '<Invoice encoding="ISO-8859-2"/>',
    ]);
    expect(fake.requests[0]?.init?.headers).toEqual({ 'Content-Type': 'application/xml; charset=UTF-8' });
  });

  it('keeps a path in the address', async () => {
    const fake = fakeFetch((url) => new Response(url.endsWith('/server/health') ? '<status>UP</status>' : response('accepted').body));
    const client = kositClient({ url: 'https://internal.example/kosit', fetch: fake.fetch });
    await client.validate('<Invoice/>');
    await client.healthy();
    expect(fake.requests.map((request) => request.url)).toEqual(['https://internal.example/kosit/', 'https://internal.example/kosit/server/health']);
  });

  it('throws KositError for other HTTP statuses, an unreachable daemon or a timeout', async () => {
    const failing = fakeFetch(() => new Response('Internal error', { status: 500 }));
    await expect(kositClient({ url: 'http://kosit:8080', fetch: failing.fetch }).validate('<Invoice/>')).rejects.toThrow(/HTTP 500/);
    const unreachable = fakeFetch(() => Promise.reject(new TypeError('fetch failed')));
    await expect(kositClient({ url: 'http://kosit:8080', fetch: unreachable.fetch }).validate('<Invoice/>')).rejects.toThrow(KositError);
    const slow = ((_input: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason as Error);
        });
      })) as Fetch;
    await expect(kositClient({ url: 'http://kosit:8080', fetch: slow, timeoutMs: 10 }).validate('<Invoice/>')).rejects.toThrow(/did not answer within 10 ms/);
  });

  it('times out while reading a report that stalls after its headers', async () => {
    const stalling = ((_input: string | URL | Request, init?: RequestInit) =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('<rep:report'));
              init?.signal?.addEventListener('abort', () => {
                controller.error(init.signal?.reason);
              });
            },
          }),
          { status: 200 },
        ),
      )) as Fetch;
    const client = kositClient({ url: 'http://kosit:8080', fetch: stalling, timeoutMs: 10 });
    await expect(client.validate('<Invoice/>')).rejects.toThrow(KositError);
    await expect(client.validate('<Invoice/>')).rejects.toThrow(/did not answer within 10 ms/);
    await expect(client.healthy()).resolves.toBe(false);
  });

  it('reports health', async () => {
    const health = (answer: () => Response | Promise<Response>): Promise<boolean> => kositClient({ url: 'http://kosit:8080', fetch: fakeFetch(answer).fetch }).healthy();
    await expect(health(() => new Response('<healthtype><ns2:status>UP</ns2:status></healthtype>'))).resolves.toBe(true);
    await expect(health(() => new Response('<healthtype><ns2:status>DOWN</ns2:status></healthtype>'))).resolves.toBe(false);
    await expect(health(() => new Response('', { status: 503 }))).resolves.toBe(false);
    await expect(health(() => Promise.reject(new TypeError('fetch failed')))).resolves.toBe(false);
  });
});
