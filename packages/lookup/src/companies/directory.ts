import { DatabaseSync } from 'node:sqlite';
import { SCHEMA_VERSION } from './build.ts';
import type { Company, CompanyAddress, CompanyDataSource, CompanyLookup, CompanyVat, VatStatus } from './company.ts';
import type { SourceId } from './sources.ts';

// Looks companies up in the database that buildCompanyDatabase writes. A query is read as a tax number
// (8 digits, or a Slovenian VAT number: SI and 8 digits), a registration number (10 digits, or the
// entity's 7, for its main unit 000) or else a name. Names are matched word by word from the start of
// each word, ignoring case and diacritics, so »ljubljanska ban« finds NOVA LJUBLJANSKA BANKA.

const DEFAULT_LIMIT = 10;
export const MAX_LIMIT = 50;
/** SQLite runs in the caller's thread, so a name query is kept short enough to answer at once. */
export const MAX_QUERY_LENGTH = 200;
export const MAX_NAME_WORDS = 8;

type Row = Record<string, string | number | bigint | null | Uint8Array>;

export class CompanyDatabaseError extends Error {
  override name = 'CompanyDatabaseError';
}

function value(row: Row, column: string): string | undefined {
  const field = row[column];
  return typeof field === 'string' ? field : undefined;
}

function company(row: Row): Company {
  const result: Company = {};
  const set = <K extends keyof Company>(key: K, field: Company[K] | undefined) => {
    if (field !== undefined) result[key] = field;
  };
  set('name', value(row, 'name'));
  set('taxNumber', value(row, 'tax_number'));
  set('registrationNumber', value(row, 'registration_number'));
  set('taxpayer', value(row, 'taxpayer') as Company['taxpayer']);
  set('legalForm', value(row, 'legal_form'));
  const address: CompanyAddress = {};
  for (const [key, column] of [
    ['text', 'address'],
    ['street', 'street'],
    ['houseNumber', 'house_number'],
    ['settlement', 'settlement'],
    ['postcode', 'postcode'],
    ['post', 'post'],
    ['country', 'country'],
  ] as const) {
    const field = value(row, column);
    if (field !== undefined) address[key] = field;
  }
  if (Object.keys(address).length > 0) result.address = address;
  set('activityCode', value(row, 'activity_code'));
  const vatNumber = value(row, 'vat_number');
  if (vatNumber !== undefined) {
    const vat: CompanyVat = { number: vatNumber };
    const since = value(row, 'vat_since');
    const status = value(row, 'vat_status');
    const group = value(row, 'vat_group');
    if (since !== undefined) vat.since = since;
    if (status !== undefined) vat.status = status as VatStatus;
    if (group !== undefined) vat.group = group;
    result.vat = vat;
  }
  return result;
}

/**
 * The words of a name query as FTS5 terms, all of which must match: as the start of words, or as whole
 * words, and with `start` the first one only at the start of a name. A single letter always matches as
 * a whole word, like the »d« of »d.o.o.«: as the start of words it would match most names, and the
 * index has no prefixes that short.
 */
function nameQuery(words: string[], { whole = false, start = false } = {}): string {
  return `${start ? '^' : ''}${words.map((word) => `"${word}"${whole || word.length === 1 ? '' : '*'}`).join(' ')}`;
}

// The order of name matches:
// 1. taxpayers before the register's other units, such as a company's business units, which usually
//    share its name;
// 2. names with the words whole (»petrol« finds PETROL before PETROLEUM);
// 3. names that start with the first word;
// 4. companies in the Slovenian register before foreign VAT registrants;
// 5. FTS5's relevance (bm25), which favours short names.
const NAME_SEARCH = `
WITH matches AS (SELECT rowid, bm25(company_name) AS relevance FROM company_name WHERE company_name MATCH ?),
whole AS (SELECT rowid FROM company_name WHERE company_name MATCH ?),
starts AS (SELECT rowid FROM company_name WHERE company_name MATCH ?)
SELECT company.* FROM matches JOIN company ON company.id = matches.rowid
ORDER BY company.tax_number IS NULL, matches.rowid NOT IN (SELECT rowid FROM whole), matches.rowid NOT IN (SELECT rowid FROM starts),
  company.registration_number IS NULL, matches.relevance, length(company.name), company.id
LIMIT ?`;

export class CompanyDirectory {
  readonly #database: DatabaseSync;
  readonly #sources: CompanyDataSource[];

  private constructor(database: DatabaseSync) {
    this.#database = database;
    this.#sources = database
      .prepare('SELECT id, publisher, title, url, licence, retrieved, modified, records FROM source ORDER BY id')
      .all()
      .map((row) => {
        const source: CompanyDataSource = {
          id: value(row, 'id') as SourceId,
          publisher: value(row, 'publisher') ?? '',
          title: value(row, 'title') ?? '',
          url: value(row, 'url') ?? '',
          licence: value(row, 'licence') ?? '',
          retrieved: value(row, 'retrieved') ?? '',
          records: Number(row['records'] ?? 0),
        };
        const modified = value(row, 'modified');
        if (modified !== undefined) source.modified = modified;
        return source;
      });
  }

  /** Opens a database that buildCompanyDatabase wrote, read-only. */
  static open(path: string): CompanyDirectory {
    let database: DatabaseSync;
    try {
      database = new DatabaseSync(path, { readOnly: true });
    } catch {
      throw new CompanyDatabaseError(`The company database can't be opened: ${path}. Run the import first.`);
    }
    try {
      const version = database.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get();
      if (version?.['value'] !== SCHEMA_VERSION) throw new CompanyDatabaseError('The company database is from another version of sloval. Run the import again.');
      return new CompanyDirectory(database);
    } catch (error) {
      database.close();
      if (error instanceof CompanyDatabaseError) throw error;
      throw new CompanyDatabaseError(`${path} isn't a company database. Run the import again.`);
    }
  }

  /** Where the data came from, for attribution. */
  get sources(): CompanyDataSource[] {
    return this.#sources.map((source) => ({ ...source }));
  }

  /**
   * Finds companies by tax number, VAT number, registration number or name. A query is at most 200
   * characters, and a name at most 8 different words.
   */
  lookup(query: string, limit = DEFAULT_LIMIT): CompanyLookup {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT) throw new RangeError(`Expected a limit from 1 to ${String(MAX_LIMIT)}.`);
    if (query.length > MAX_QUERY_LENGTH) throw new RangeError(`A query is at most ${String(MAX_QUERY_LENGTH)} characters.`);
    const compact = query.replace(/\s+/g, '').toUpperCase();
    const tax = /^(?:SI)?(\d{8})$/.exec(compact)?.[1];
    if (tax !== undefined) return this.#result('tax-number', tax, 'SELECT * FROM company WHERE tax_number = ? ORDER BY registration_number, id LIMIT ?', [tax, limit]);
    const registration = /^\d{10}$/.test(compact) ? compact : /^\d{7}$/.test(compact) ? `${compact}000` : undefined;
    if (registration !== undefined) {
      return this.#result('registration-number', registration, 'SELECT * FROM company WHERE registration_number = ? ORDER BY id LIMIT ?', [registration, limit]);
    }
    const words = [...new Set(query.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])];
    if (words.length === 0) return { by: 'name', query: '', companies: [], sources: this.sources };
    if (words.length > MAX_NAME_WORDS) throw new RangeError(`A name query is at most ${String(MAX_NAME_WORDS)} different words.`);
    const parameters = [nameQuery(words), nameQuery(words, { whole: true }), nameQuery(words, { start: true }), limit];
    return this.#result('name', words.join(' '), NAME_SEARCH, parameters);
  }

  #result(by: CompanyLookup['by'], query: string, sql: string, parameters: (string | number)[]): CompanyLookup {
    const rows = this.#database.prepare(sql).all(...parameters);
    return { by, query, companies: rows.map(company), sources: this.sources };
  }

  close(): void {
    this.#database.close();
  }
}
