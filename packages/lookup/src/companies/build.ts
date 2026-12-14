import { readdir, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseDate } from '../calendar/dates.ts';
import { COMPANY_SOURCES, SourceFormatError, sourceRecords, type SourceId } from './sources.ts';

// Builds the company database, one SQLite file, from the downloaded source files. The FURS lists give
// the taxpayers: legal entities, and natural persons with a registered activity, whose VAT status is on
// a third list. Each is joined to its unit in the business register (PRS) by registration number, for
// the register's name, legal form and address. Register units that aren't taxpayers, such as business
// units, are kept too. VAT-registered natural persons with no registered activity aren't, as they are
// private persons rather than businesses.
//
// The file is built beside the target, under a name with the process ID, and renamed over the target
// at the end. So a reader never sees half a database, a failed import leaves the old one in place, and
// two imports at once don't disturb each other: the one that finishes last wins. A build whose process
// is gone, such as a killed import, leaves its file behind, and the next import removes it.

/** Bumped whenever the tables change, so an old file is refused rather than misread. */
export const SCHEMA_VERSION = '1';

export interface SourceFile {
  /** The downloaded file. */
  path: string;
  /** The day it was downloaded, YYYY-MM-DD. */
  retrieved: string;
  /** When the publisher last changed it, from the Last-Modified header, if it sent one. */
  modified?: string;
}

export type SourceFiles = Record<SourceId, SourceFile>;

export interface BuildReport {
  records: Record<SourceId, number>;
  companies: number;
  /** FURS taxpayers joined to a PRS unit. */
  matched: number;
  /** PRS units on no FURS list, such as business units. */
  registerOnly: number;
  /** Dates that weren't real dates written dd.mm.yyyy, which were left out. */
  unreadableDates: number;
  /** Records whose key repeated an earlier one and were left out. */
  repeated: number;
}

const VAT_STATUS: Record<string, string> = { P: 'limited', O: 'road-passenger-transport', S: 'group', Č: 'group-member' };
const DATE = /^(\d{2})\.(\d{2})\.(\d{4})$/;
const TAX_NUMBER = /^\d{8}$/;

const STAGING = `
CREATE TABLE prs_unit (
  registration_number TEXT PRIMARY KEY, name TEXT, legal_form TEXT,
  street TEXT, house_number TEXT, settlement TEXT, postcode TEXT, post TEXT, country TEXT
) WITHOUT ROWID;
CREATE TABLE furs_vat_person (tax_number TEXT PRIMARY KEY, status TEXT, since TEXT) WITHOUT ROWID;
CREATE TABLE furs_taxpayer (
  taxpayer TEXT, tax_number TEXT, registration_number TEXT, name TEXT, address TEXT, activity_code TEXT,
  vat INTEGER, vat_since TEXT, vat_status TEXT, vat_group TEXT
);
`;

const TABLES = `
CREATE TABLE company (
  id INTEGER PRIMARY KEY,
  name TEXT, furs_name TEXT, tax_number TEXT, registration_number TEXT, taxpayer TEXT, legal_form TEXT,
  address TEXT, street TEXT, house_number TEXT, settlement TEXT, postcode TEXT, post TEXT, country TEXT,
  activity_code TEXT, vat_number TEXT, vat_since TEXT, vat_status TEXT, vat_group TEXT
);
CREATE TABLE source (
  id TEXT PRIMARY KEY, publisher TEXT, title TEXT, url TEXT, licence TEXT, retrieved TEXT, modified TEXT, records INTEGER
);
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
`;

const FINISH = `
CREATE INDEX furs_taxpayer_registration ON furs_taxpayer (registration_number);
INSERT INTO company (
  name, furs_name, tax_number, registration_number, taxpayer, legal_form, address,
  street, house_number, settlement, postcode, post, country, activity_code, vat_number, vat_since, vat_status, vat_group
)
SELECT
  coalesce(p.name, f.name), f.name, f.tax_number, f.registration_number, f.taxpayer, p.legal_form, f.address,
  p.street, p.house_number, p.settlement, p.postcode, p.post, p.country, f.activity_code,
  CASE WHEN f.vat = 1 OR v.tax_number IS NOT NULL THEN 'SI' || f.tax_number END,
  coalesce(f.vat_since, v.since), coalesce(f.vat_status, v.status), f.vat_group
FROM furs_taxpayer f
LEFT JOIN prs_unit p ON p.registration_number = f.registration_number
LEFT JOIN furs_vat_person v ON f.taxpayer = 'natural-person' AND v.tax_number = f.tax_number
ORDER BY f.rowid;
INSERT INTO company (name, registration_number, legal_form, street, house_number, settlement, postcode, post, country)
SELECT p.name, p.registration_number, p.legal_form, p.street, p.house_number, p.settlement, p.postcode, p.post, p.country
FROM prs_unit p
WHERE NOT EXISTS (SELECT 1 FROM furs_taxpayer f WHERE f.registration_number = p.registration_number)
ORDER BY p.registration_number;
CREATE INDEX company_tax_number ON company (tax_number);
CREATE INDEX company_registration_number ON company (registration_number);
CREATE VIRTUAL TABLE company_name USING fts5 (
  name, furs_name, content = 'company', content_rowid = 'id', tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3'
);
INSERT INTO company_name (company_name) VALUES ('rebuild');
`;

/** A field's text, or null when it is empty. */
function text(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** PRS writes house numbers with leading zeros (»006«) and the letter apart. */
function houseNumber(number: string, addition: string): string | null {
  return text(`${number.trim().replace(/^0+/, '')}${addition.trim()}`);
}

/** Checks that SQLite has full-text search, which Node.js includes from 22.16 on. */
function requireFts5(database: DatabaseSync): void {
  try {
    database.exec('CREATE VIRTUAL TABLE temp.fts5_probe USING fts5 (x); DROP TABLE temp.fts5_probe;');
  } catch {
    throw new Error("This Node.js's SQLite has no full-text search (FTS5). Use Node.js 22.16 or later.");
  }
}

/** Whether a process is running. A process of another user counts, as signalling it isn't allowed. */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Removes the files of builds whose process is gone, such as an import that was killed. */
async function removeAbandonedBuilds(output: string): Promise<void> {
  const prefix = `${basename(output)}.`;
  for (const name of await readdir(dirname(output)).catch(() => [])) {
    const pid = Number(/^(\d+)\.building$/.exec(name.slice(prefix.length))?.[1]);
    if (name.startsWith(prefix) && Number.isSafeInteger(pid) && pid !== process.pid && !running(pid)) await rm(join(dirname(output), name), { force: true });
  }
}

/** Builds the company database at `output` from the source files, replacing any database there. */
export async function buildCompanyDatabase(files: SourceFiles, output: string): Promise<BuildReport> {
  await removeAbandonedBuilds(output);
  const building = `${output}.${String(process.pid)}.building`;
  await rm(building, { force: true });
  const database = new DatabaseSync(building);
  try {
    const report = await fill(database, files);
    database.exec('VACUUM;');
    database.close();
    await rename(building, output);
    return report;
  } catch (error) {
    if (database.isOpen) database.close();
    await rm(building, { force: true });
    throw error;
  }
}

async function fill(database: DatabaseSync, files: SourceFiles): Promise<BuildReport> {
  requireFts5(database);
  database.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;');
  database.exec(STAGING + TABLES);
  const records: Record<SourceId, number> = { 'furs-legal-entities': 0, 'furs-natural-persons': 0, 'furs-vat-natural-persons': 0, prs: 0 };
  let unreadableDates = 0;
  let repeated = 0;
  const date = (value: string): string | null => {
    if (value.trim() === '') return null;
    const match = DATE.exec(value.trim());
    const iso = match === null ? undefined : `${match[3] ?? ''}-${match[2] ?? ''}-${match[1] ?? ''}`;
    if (iso === undefined || parseDate(iso) === undefined) {
      unreadableDates++;
      return null;
    }
    return iso;
  };
  const taxNumber = (id: SourceId, value: string): string => {
    if (!TAX_NUMBER.test(value)) throw new SourceFormatError(`${COMPANY_SOURCES[id].title}: a tax number isn't 8 digits.`);
    return value;
  };
  const vatStatus = (id: SourceId, value: string): string | null => {
    if (value === '') return null;
    const status = VAT_STATUS[value];
    if (status === undefined) throw new SourceFormatError(`${COMPANY_SOURCES[id].title}: an unknown mark in the first column.`);
    return status;
  };

  database.exec('BEGIN;');
  const prs = database.prepare(
    'INSERT OR IGNORE INTO prs_unit (registration_number, name, legal_form, street, house_number, settlement, postcode, post, country) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  for await (const [registration = '', name = '', , legalForm = '', , street = '', number = '', addition = '', settlement = '', postcode = '', post = '', country = ''] of sourceRecords(
    'prs',
    files.prs.path,
  )) {
    records.prs++;
    const registrationNumber = text(registration);
    if (registrationNumber === null) continue;
    const { changes } = prs.run(registrationNumber, text(name), text(legalForm), text(street), houseNumber(number, addition), text(settlement), text(postcode), text(post), text(country));
    if (changes === 0) repeated++;
  }

  const vatPerson = database.prepare('INSERT OR IGNORE INTO furs_vat_person (tax_number, status, since) VALUES (?, ?, ?)');
  for await (const [status = '', tax = '', , , since = ''] of sourceRecords('furs-vat-natural-persons', files['furs-vat-natural-persons'].path)) {
    records['furs-vat-natural-persons']++;
    const { changes } = vatPerson.run(taxNumber('furs-vat-natural-persons', tax), vatStatus('furs-vat-natural-persons', status), date(since));
    if (changes === 0) repeated++;
  }

  const taxpayer = database.prepare(
    'INSERT INTO furs_taxpayer (taxpayer, tax_number, registration_number, name, address, activity_code, vat, vat_since, vat_status, vat_group) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  for await (const [status = '', vat = '', tax = '', registration = '', since = '', activity = '', name = '', address = '', , group = ''] of sourceRecords(
    'furs-legal-entities',
    files['furs-legal-entities'].path,
  )) {
    records['furs-legal-entities']++;
    if (vat !== '' && vat !== '*') throw new SourceFormatError(`${COMPANY_SOURCES['furs-legal-entities'].title}: an unknown mark in the VAT column.`);
    const groupNumber = text(group);
    taxpayer.run(
      'legal-entity',
      taxNumber('furs-legal-entities', tax),
      text(registration),
      text(name),
      text(address),
      text(activity),
      vat === '*' ? 1 : 0,
      date(since),
      vatStatus('furs-legal-entities', status),
      groupNumber === null ? null : `SI${groupNumber}`,
    );
  }
  for await (const [tax = '', registration = '', activity = '', name = '', address = ''] of sourceRecords('furs-natural-persons', files['furs-natural-persons'].path)) {
    records['furs-natural-persons']++;
    taxpayer.run('natural-person', taxNumber('furs-natural-persons', tax), text(registration), text(name), text(address), text(activity), 0, null, null, null);
  }

  database.exec(FINISH);
  const count = (sql: string): number => Number(database.prepare(sql).get()?.['count'] ?? 0);
  const report: BuildReport = {
    records,
    companies: count('SELECT count(*) AS count FROM company'),
    matched: count('SELECT count(*) AS count FROM furs_taxpayer f JOIN prs_unit p ON p.registration_number = f.registration_number'),
    registerOnly: count('SELECT count(*) AS count FROM company WHERE taxpayer IS NULL'),
    unreadableDates,
    repeated,
  };
  database.exec('DROP TABLE furs_taxpayer; DROP TABLE furs_vat_person; DROP TABLE prs_unit;');

  const source = database.prepare('INSERT INTO source (id, publisher, title, url, licence, retrieved, modified, records) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  for (const id of Object.keys(COMPANY_SOURCES) as SourceId[]) {
    const { publisher, title, url, licence } = COMPANY_SOURCES[id];
    source.run(id, publisher, title, url, licence, files[id].retrieved, files[id].modified ?? null, records[id]);
  }
  database.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('schema_version', SCHEMA_VERSION);
  database.exec('COMMIT;');
  return report;
}
