import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildCompanyDatabase, type SourceFiles } from './build.ts';
import { csvRecords } from './csv.ts';
import { CompanyDatabaseError, CompanyDirectory } from './directory.ts';
import { DownloadError, downloadCompanySources } from './download.ts';
import { COMPANY_SOURCES, SourceFormatError } from './sources.ts';
import { readZipEntry, ZipError } from './zip.ts';

// The fixtures are in the published formats (fixtures/README.md). Their large legal entities are real
// rows; their natural persons and small companies are made up, with tax numbers starting with 0, which
// no real one does.
const FIXTURES = new URL('../../../../fixtures/lookup/', import.meta.url);
const fixture = (name: string) => new URL(name, FIXTURES).pathname;

const FILES: SourceFiles = {
  'furs-legal-entities': { path: fixture('DURS_zavezanci_PO_csv.zip'), retrieved: '2026-10-18', modified: '2026-10-18T05:00:35.000Z' },
  'furs-natural-persons': { path: fixture('DURS_zavezanci_DEJ_csv.zip'), retrieved: '2026-10-18' },
  'furs-vat-natural-persons': { path: fixture('DURS_zavezanci_FO_csv.zip'), retrieved: '2026-10-18' },
  prs: { path: fixture('opsiprs.csv'), retrieved: '2026-10-18', modified: '2026-10-14T00:00:00.000Z' },
};

async function collect(chunks: string[], separator = ','): Promise<string[][]> {
  const records: string[][] = [];
  for await (const record of csvRecords(chunks, separator)) records.push(record);
  return records;
}

describe('csvRecords', () => {
  it('reads quoted fields with separators, doubled quotes and line breaks', async () => {
    expect(await collect(['﻿"a";"b ""c""; d"\r\n"e\r\nf";g\r\n\r\n', '"";h'], ';')).toEqual([
      ['a', 'b "c"; d'],
      ['e\r\nf', 'g'],
      ['', 'h'],
    ]);
  });

  it('reads the same records however the text is split into chunks', async () => {
    const text = '"x","y ""z"""\r\n"1",2,"3\n4"\r\n';
    const whole = await collect([text]);
    for (let split = 0; split <= text.length; split++) {
      expect(await collect([text.slice(0, split), text.slice(split)])).toEqual(whole);
    }
    expect(whole).toEqual([
      ['x', 'y "z"'],
      ['1', '2', '3\n4'],
    ]);
  });

  it('refuses a quoted field that never ends', async () => {
    await expect(collect(['"a,b\n'])).rejects.toThrow('ends inside a quoted field');
  });
});

describe('readZipEntry', () => {
  it("reads the CSV out of a ZIP written by Python's zipfile", async () => {
    const zip = await readFile(fixture('DURS_zavezanci_PO_csv.zip'));
    expect(readZipEntry(zip, '.csv', 1_000_000)).toEqual(await readFile(fixture('DURS_zavezanci_PO.csv')));
  });

  it('refuses a damaged entry, an oversized one and a missing one', async () => {
    const zip = await readFile(fixture('DURS_zavezanci_PO_csv.zip'));
    expect(() => readZipEntry(zip, '.csv', 100)).toThrow(ZipError);
    expect(() => readZipEntry(zip, '.txt', 1_000_000)).toThrow('Expected one file ending with .txt');
    const damaged = Buffer.from(zip);
    damaged[60] = (damaged[60] ?? 0) ^ 0xff;
    expect(() => readZipEntry(damaged, '.csv', 1_000_000)).toThrow(ZipError);
    expect(() => readZipEntry(Buffer.from('not a zip at all, just text'), '.csv', 1_000_000)).toThrow('no end of central directory');
  });

  it('refuses data that inflates beyond its stated size', () => {
    const data = deflateRawSync(Buffer.alloc(10_000));
    const name = Buffer.from('a.csv');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(10, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(10, 24);
    central.writeUInt16LE(name.length, 28);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(central.length + name.length, 12);
    end.writeUInt32LE(local.length + name.length + data.length, 16);
    const zip = Buffer.concat([local, name, data, central, name, end]);
    expect(() => readZipEntry(zip, '.csv', 1_000_000)).toThrow("can't be inflated to its stated size");
  });

  it('refuses damaged or unsupported headers', () => {
    const data = Buffer.from('"a"\r\n');
    const zip = storedZip('a.csv', data);
    expect(readZipEntry(zip, '.csv', 100)).toEqual(data);
    // storedZip lays out: local header (30 bytes), name, data, central entry (46 bytes), name, end record.
    const central = 30 + 5 + data.length;
    const end = central + 46 + 5;
    const patched = (offset: number, value: number, write: 'writeUInt16LE' | 'writeUInt32LE' = 'writeUInt32LE') => {
      const copy = Buffer.from(zip);
      copy[write](value, offset);
      return copy;
    };
    expect(() => readZipEntry(patched(end + 16, 0x7fffffff), '.csv', 100)).toThrow('central directory is damaged');
    expect(() => readZipEntry(patched(central + 8, 1, 'writeUInt16LE'), '.csv', 100)).toThrow('Encrypted');
    expect(() => readZipEntry(patched(central + 20, 0xffffffff), '.csv', 100)).toThrow('ZIP64');
    expect(() => readZipEntry(patched(central + 42, 0x7fffffff), '.csv', 100)).toThrow('local header is damaged');
    expect(() => readZipEntry(patched(central + 10, 12, 'writeUInt16LE'), '.csv', 100)).toThrow('compression method 12');
  });
});

describe('company lookups', () => {
  let directory: string;
  let companies: CompanyDirectory;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'sloval-lookup-'));
    const report = await buildCompanyDatabase(FILES, join(directory, 'companies.sqlite'));
    expect(report).toEqual({
      records: { 'furs-legal-entities': 11, 'furs-natural-persons': 3, 'furs-vat-natural-persons': 3, prs: 8 },
      companies: 17,
      matched: 5,
      registerOnly: 3,
      unreadableDates: 0,
      repeated: 0,
    });
    companies = CompanyDirectory.open(join(directory, 'companies.sqlite'));
  });

  afterAll(async () => {
    companies.close();
    await rm(directory, { recursive: true, force: true });
  });

  it('finds a company by tax number, with its register data and VAT registration', () => {
    expect(companies.lookup('82646716')).toMatchObject({
      by: 'tax-number',
      query: '82646716',
      companies: [
        {
          name: 'KRKA, tovarna zdravil, d.d., Novo mesto',
          taxNumber: '82646716',
          registrationNumber: '5043611000',
          taxpayer: 'legal-entity',
          legalForm: 'Delniška družba d.d.',
          address: {
            text: 'ŠMARJEŠKA CESTA 6, 8501 NOVO MESTO',
            street: 'Šmarješka cesta',
            houseNumber: '6',
            settlement: 'Novo mesto',
            postcode: '8000',
            post: 'Novo mesto',
            country: 'SLOVENIJA',
          },
          activityCode: '21.200',
          vat: { number: 'SI82646716', since: '1999-07-01' },
        },
      ],
    });
  });

  it('finds a company by VAT number, and names its VAT group', () => {
    const { by, companies: found } = companies.lookup('si 9113 2550');
    expect(by).toBe('tax-number');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ name: 'NOVA LJUBLJANSKA BANKA d.d., Ljubljana', vat: { number: 'SI91132550', status: 'group-member', group: 'SI74126261' } });
    expect(companies.lookup('74126261').companies[0]).toEqual({
      name: 'NLB - SKUPINA ZA DDV',
      taxNumber: '74126261',
      taxpayer: 'legal-entity',
      address: { text: 'TRG REPUBLIKE 2, 1000 LJUBLJANA' },
      activityCode: '64.190',
      vat: { number: 'SI74126261', since: '2026-06-01', status: 'group' },
    });
  });

  it('finds a company by registration number, of 10 digits or the 7 of its main unit', () => {
    expect(companies.lookup('5043611000').companies.map((company) => company.taxNumber)).toEqual(['82646716']);
    expect(companies.lookup('5043611')).toMatchObject({ by: 'registration-number', query: '5043611000', companies: [{ taxNumber: '82646716' }] });
    expect(companies.lookup('5043611011').companies).toEqual([
      {
        name: 'KRKA TOVARNA ZDRAVIL, D.D. NOVO MESTO',
        registrationNumber: '5043611011',
        legalForm: 'Poslovna enota',
        address: { street: 'Šmarješka cesta', houseNumber: '6', settlement: 'Novo mesto', postcode: '8000', post: 'Novo mesto', country: 'SLOVENIJA' },
      },
    ]);
  });

  it('finds companies by part of their name, taxpayers before business units', () => {
    expect(companies.lookup('krka').companies.map((company) => company.registrationNumber)).toEqual(['5043611000', '5043611011']);
    expect(companies.lookup('Ljubljanska ban').companies[0]?.taxNumber).toBe('91132550');
    expect(companies.lookup('kovač računal').companies[0]?.name).toBe('PREIZKUSNO PODJETJE "KOVAČ"; RAČUNALNIŠTVO D.O.O.');
  });

  it('puts whole words before the start of words, then names that start with the first word', () => {
    const found = companies.lookup('preizkus', 50).companies;
    expect(found[0]?.name).toBe('VRT SONČNIC PREIZKUS D.O.O.');
    // Among the other taxpayers, those whose name starts with the word come first.
    const startsWith = found.slice(1).flatMap((company) => (company.taxNumber === undefined ? [] : [/^preizkus/i.test(company.name ?? '')]));
    expect(startsWith).toEqual([true, true, true, true, false, false, false]);
    expect(found.at(-1)?.name).toBe('Preizkusno društvo ljubiteljev vrtnarjenja');
    expect(companies.lookup('sončnic preizkus').companies.map((company) => company.taxNumber)).toEqual(['01000005', '01000004']);
  });

  it('ignores case and diacritics in names', () => {
    for (const query of ['čebelica', 'CEBELICA', 'Čebel']) {
      expect(companies.lookup(query).companies.map((company) => company.taxNumber)).toEqual(['01000001']);
    }
    expect(companies.lookup('frizerski scuka').companies.map((company) => company.registrationNumber)).toEqual(['0100012000']);
  });

  it('keeps every registration of a sole proprietor, with the VAT status from the natural persons list', () => {
    const { companies: found } = companies.lookup('01000012');
    expect(found.map((company) => [company.registrationNumber, company.taxpayer, company.vat])).toEqual([
      ['0100012000', 'natural-person', { number: 'SI01000012', since: '2025-02-02', status: 'limited' }],
      ['0100013000', 'natural-person', { number: 'SI01000012', since: '2025-02-02', status: 'limited' }],
    ]);
    expect(found[0]?.name).toBe('Špela Preizkusna - frizerski salon Ščuka s.p.');
    expect(found[1]?.name).toBe('ŠPELA PREIZKUSNA');
  });

  it("leaves out VAT-registered private persons with no registered activity, and finds nothing for an unknown number", () => {
    expect(companies.lookup('01000099').companies).toEqual([]);
    expect(companies.lookup('zasebna').companies).toEqual([]);
    expect(companies.lookup('99999999').companies).toEqual([]);
    expect(companies.lookup(' -- ')).toMatchObject({ by: 'name', query: '', companies: [] });
  });

  it('keeps the marks for limited identification and the road transport scheme, and taxpayers without VAT', () => {
    expect(companies.lookup('10031251').companies[0]?.vat).toEqual({ number: 'SI10031251', since: '2025-09-26', status: 'limited' });
    expect(companies.lookup('01000006').companies[0]?.vat).toEqual({ number: 'SI01000006', since: '2024-03-29', status: 'road-passenger-transport' });
    expect(companies.lookup('10001514').companies[0]).not.toHaveProperty('vat');
  });

  it('keeps a taxpayer that neither source names', () => {
    expect(companies.lookup('01000003').companies).toEqual([
      { taxNumber: '01000003', taxpayer: 'legal-entity', address: { text: 'ULICA BREZ IMENA 1, 1000 LJUBLJANA' }, activityCode: '94.990' },
    ]);
  });

  it('names its sources for attribution', () => {
    const { sources } = companies.lookup('krka');
    expect(sources.map((source) => [source.id, source.publisher, source.licence, source.retrieved, source.records])).toEqual([
      ['furs-legal-entities', 'FURS', 'CC BY 4.0', '2026-10-18', 11],
      ['furs-natural-persons', 'FURS', 'CC BY 4.0', '2026-10-18', 3],
      ['furs-vat-natural-persons', 'FURS', 'CC BY 4.0', '2026-10-18', 3],
      ['prs', 'AJPES', 'CC BY 4.0', '2026-10-18', 8],
    ]);
    expect(sources[3]).toMatchObject({ url: COMPANY_SOURCES.prs.url, modified: '2026-10-14T00:00:00.000Z' });
  });

  it('limits the results', () => {
    expect(companies.lookup('preizkus', 1).companies).toHaveLength(1);
    expect(() => companies.lookup('krka', 0)).toThrow(RangeError);
    expect(() => companies.lookup('krka', 51)).toThrow(RangeError);
  });

  it('keeps name queries short: 200 characters and 8 different words at most', () => {
    expect(() => companies.lookup('k'.repeat(201))).toThrow('at most 200 characters');
    expect(() => companies.lookup('a b c d e f g h i')).toThrow('at most 8 different words');
    expect(companies.lookup(Array.from({ length: 20 }, () => 'krka').join(' ')).companies[0]?.taxNumber).toBe('82646716');
  });

  it('matches a single letter as a whole word only, like the »d« of »d.d.«', () => {
    expect(companies.lookup('krka d').companies.map((company) => company.registrationNumber)).toEqual(['5043611000', '5043611011']);
    expect(companies.lookup('k').companies).toEqual([]);
  });

  it('reads search syntax in a query as plain words', () => {
    for (const query of ['"krka" OR nlb', 'name:krka', 'NEAR(krka', '^krka', 'krka*', 'krka"', '(krka)', '-krka']) {
      expect(companies.lookup(query).by).toBe('name');
    }
    expect(companies.lookup('^krka*').companies[0]?.taxNumber).toBe('82646716');
    expect(companies.lookup('"krka" OR nlb').companies).toEqual([]);
  });
});

describe('buildCompanyDatabase', () => {
  let directory: string;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'sloval-lookup-'));
  });

  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('stops at a change in the published columns and keeps the old database', async () => {
    const output = join(directory, 'companies.sqlite');
    await buildCompanyDatabase(FILES, output);
    const prs = join(directory, 'opsiprs.csv');
    const original = await readFile(fixture('opsiprs.csv'));
    await writeFile(prs, Buffer.concat([original.subarray(0, 2), Buffer.from(original.subarray(2).toString('utf16le').replace('Pošta', 'Posta'), 'utf16le')]));
    await expect(buildCompanyDatabase({ ...FILES, prs: { ...FILES.prs, path: prs } }, output)).rejects.toThrow(SourceFormatError);
    const companies = CompanyDirectory.open(output);
    expect(companies.lookup('krka').companies).toHaveLength(2);
    companies.close();
  });

  it("reports a missing header without quoting the first record, which may be a person's", async () => {
    const prs = join(directory, 'opsiprs.csv');
    const original = (await readFile(fixture('opsiprs.csv'))).subarray(2).toString('utf16le');
    await writeFile(prs, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(original.slice(original.indexOf('\n') + 1), 'utf16le')]));
    const error: unknown = await buildCompanyDatabase({ ...FILES, prs: { ...FILES.prs, path: prs } }, join(directory, 'other.sqlite')).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SourceFormatError);
    expect((error as Error).message).toBe('Poslovni register Slovenije: the columns changed: column 1 isn\'t »Matična številka«.');
  });

  it('counts records that repeat a key and dates that are not real, and leaves them out', async () => {
    const fo = (await readFile(fixture('DURS_zavezanci_FO.csv'), 'utf8')).replace('02.02.2025', '31.02.2025');
    const repeatedRow = fo.split('\r\n')[1] ?? '';
    const zip = join(directory, 'DURS_zavezanci_FO_csv.zip');
    await writeFile(zip, storedZip('DURS_zavezanci_FO.csv', Buffer.from(`${fo}${repeatedRow}\r\n`)));
    const output = join(directory, 'counted.sqlite');
    const report = await buildCompanyDatabase({ ...FILES, 'furs-vat-natural-persons': { path: zip, retrieved: '2026-10-18' } }, output);
    expect(report).toMatchObject({ records: { 'furs-vat-natural-persons': 4 }, repeated: 1, unreadableDates: 1 });
    const companies = CompanyDirectory.open(output);
    expect(companies.lookup('01000012').companies[0]?.vat).toEqual({ number: 'SI01000012', status: 'limited' });
    companies.close();
  });

  it("removes a killed import's file, but not a running one's", async () => {
    const output = join(directory, 'abandoned.sqlite');
    // Linux process IDs stop at 2^22, so this one isn't running.
    const abandoned = `${output}.99999999.building`;
    const running = `${output}.${String(process.ppid)}.building`;
    await writeFile(abandoned, 'left by a killed import');
    await writeFile(running, 'another import, still running');
    await buildCompanyDatabase(FILES, output);
    expect((await readdir(directory)).filter((name) => name.startsWith('abandoned.sqlite'))).toEqual(['abandoned.sqlite', `abandoned.sqlite.${String(process.ppid)}.building`]);
  });

  it('refuses a malformed tax number or an unknown mark', async () => {
    const csv = (await readFile(fixture('DURS_zavezanci_DEJ.csv'), 'utf8')).replace('"01000011"', '"1000011"');
    const zip = join(directory, 'DURS_zavezanci_DEJ_csv.zip');
    await writeFile(zip, storedZip('DURS_zavezanci_DEJ.csv', Buffer.from(csv)));
    await expect(buildCompanyDatabase({ ...FILES, 'furs-natural-persons': { path: zip, retrieved: '2026-10-18' } }, join(directory, 'other.sqlite'))).rejects.toThrow(
      "a tax number isn't 8 digits",
    );
    const fo = (await readFile(fixture('DURS_zavezanci_FO.csv'), 'utf8')).replace('"P";"01000012"', '"X";"01000012"');
    await writeFile(zip, storedZip('DURS_zavezanci_FO.csv', Buffer.from(fo)));
    await expect(buildCompanyDatabase({ ...FILES, 'furs-vat-natural-persons': { path: zip, retrieved: '2026-10-18' } }, join(directory, 'other.sqlite'))).rejects.toThrow(
      'an unknown mark in the first column',
    );
  });

  it('opens only a company database of this version', async () => {
    expect(() => CompanyDirectory.open(join(directory, 'missing.sqlite'))).toThrow(CompanyDatabaseError);
    await copyFile(fixture('opsiprs.csv'), join(directory, 'not-a-database.sqlite'));
    expect(() => CompanyDirectory.open(join(directory, 'not-a-database.sqlite'))).toThrow(CompanyDatabaseError);
  });
});

/** A ZIP archive holding one stored (uncompressed) file. */
function storedZip(name: string, data: Buffer): Buffer {
  const nameBytes = Buffer.from(name);
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBytes.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameBytes.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + nameBytes.length, 12);
  end.writeUInt32LE(local.length + nameBytes.length + data.length, 16);
  return Buffer.concat([local, nameBytes, data, central, nameBytes, end]);
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

describe('downloadCompanySources', () => {
  let directory: string;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'sloval-download-'));
  });

  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('downloads every source and records when it was retrieved and last changed', async () => {
    const requested: string[] = [];
    const fakeFetch = ((url: string) => {
      requested.push(url);
      return Promise.resolve(new Response(`content of ${url}`, { headers: { 'last-modified': 'Sun, 18 Oct 2026 05:00:35 GMT' } }));
    }) as typeof fetch;
    const files = await downloadCompanySources(directory, { fetch: fakeFetch, today: '2026-10-18' });
    expect(requested).toEqual(Object.values(COMPANY_SOURCES).map((source) => source.url));
    expect(files.prs).toEqual({ path: join(directory, 'opsiprs.csv'), retrieved: '2026-10-18', modified: '2026-10-18T05:00:35.000Z' });
    expect(await readFile(files['furs-legal-entities'].path, 'utf8')).toBe(`content of ${COMPANY_SOURCES['furs-legal-entities'].url}`);
  });

  it('refuses a file larger than the limit, by its header or as it arrives, leaving no file', async () => {
    for (const headers of [{ 'content-length': '100' }, {}]) {
      const other = await mkdtemp(join(tmpdir(), 'sloval-download-'));
      const fakeFetch = (() => Promise.resolve(new Response('x'.repeat(100), { headers }))) as typeof fetch;
      await expect(downloadCompanySources(other, { fetch: fakeFetch, today: '2026-10-18', maxBytes: 10 })).rejects.toThrow('larger than 10 bytes');
      expect(await readdir(other)).toEqual([]);
      await rm(other, { recursive: true, force: true });
    }
  });

  it('removes the partial file when the connection breaks', async () => {
    const other = await mkdtemp(join(tmpdir(), 'sloval-download-'));
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('the start of a file'));
        controller.error(new Error('connection reset'));
      },
    });
    const fakeFetch = (() => Promise.resolve(new Response(body))) as typeof fetch;
    await expect(downloadCompanySources(other, { fetch: fakeFetch, today: '2026-10-18' })).rejects.toThrow("couldn't be downloaded");
    expect(await readdir(other)).toEqual([]);
    await rm(other, { recursive: true, force: true });
  });

  it('fails on an HTTP error, leaving no partial file', async () => {
    const fakeFetch = (() => Promise.resolve(new Response('gone', { status: 404 }))) as typeof fetch;
    const other = await mkdtemp(join(tmpdir(), 'sloval-download-'));
    await expect(downloadCompanySources(other, { fetch: fakeFetch, today: '2026-10-18' })).rejects.toThrow(DownloadError);
    await expect(readFile(join(other, 'DURS_zavezanci_PO_csv.zip.part'))).rejects.toThrow();
    await rm(other, { recursive: true, force: true });
  });
});
