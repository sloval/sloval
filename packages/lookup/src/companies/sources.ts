import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { TextDecoder } from 'node:util';
import { csvRecords } from './csv.ts';
import { readZipEntry } from './zip.ts';

// The open data that company lookups are built from. FURS publishes its taxpayer lists daily as ZIP
// files of CSV (the columns are described in docs/sources/lookup/Opisi_datotek.txt, for the fixed-width
// version), and AJPES the business register (PRS) twice a month as one CSV. Both are under CC BY 4.0,
// as the national open data portal (OPSI) states, so results must name them.

export type SourceId = 'furs-legal-entities' | 'furs-natural-persons' | 'furs-vat-natural-persons' | 'prs';

export interface CompanySource {
  id: SourceId;
  publisher: 'FURS' | 'AJPES';
  title: string;
  url: string;
  licence: 'CC BY 4.0';
}

export const COMPANY_SOURCES: Record<SourceId, CompanySource> = {
  'furs-legal-entities': {
    id: 'furs-legal-entities',
    publisher: 'FURS',
    title: 'Seznam davčnih zavezancev – pravne osebe',
    url: 'https://www.fu.gov.si/fileadmin/prenosi/DURS_zavezanci_PO_csv.zip',
    licence: 'CC BY 4.0',
  },
  'furs-natural-persons': {
    id: 'furs-natural-persons',
    publisher: 'FURS',
    title: 'Seznam davčnih zavezancev – fizične osebe, ki opravljajo dejavnost',
    url: 'https://www.fu.gov.si/fileadmin/prenosi/DURS_zavezanci_DEJ_csv.zip',
    licence: 'CC BY 4.0',
  },
  'furs-vat-natural-persons': {
    id: 'furs-vat-natural-persons',
    publisher: 'FURS',
    title: 'Seznam davčnih zavezancev za DDV – fizične osebe',
    url: 'https://www.fu.gov.si/fileadmin/prenosi/DURS_zavezanci_FO_csv.zip',
    licence: 'CC BY 4.0',
  },
  prs: {
    id: 'prs',
    publisher: 'AJPES',
    title: 'Poslovni register Slovenije',
    url: 'https://podatki.gov.si/dataset/9ee1a9aa-c224-4995-b2ad-3760d7af0748/resource/beb70929-3d0d-41c6-9af2-25d525d906d3/download/opsiprs.csv',
    licence: 'CC BY 4.0',
  },
};

/** The columns each file must have, exactly as published, trailing spaces included. */
export const COLUMNS: Record<SourceId, readonly string[]> = {
  'furs-legal-entities': [
    'Omejen obseg identifikacije',
    'Zavezanost za DDV',
    'Davčna številka zavezanca',
    'Matična številka',
    'Datum registracije za DDV',
    'Šifra dejavnosti',
    'Ime zavezanca',
    'Naslov zavezanca',
    'Finančni urad',
    'ID skupine za DDV',
  ],
  'furs-natural-persons': ['Davčna številka', 'Matična številka', 'Šifra dejavnosti', 'Ime zavezanca', 'Naslov zavezanca', 'Finančni urad'],
  'furs-vat-natural-persons': [
    'Omejen obseg identifikacije',
    'Davčna številka',
    'Ime in priimek zavezanca',
    'Naslov zavezanca',
    'Datum registracije za DDV',
    'Finančni urad ',
  ],
  prs: [
    'Matična številka',
    'Popolno ime',
    'HSEID',
    'Pravnoorganizacijska oblika',
    'Registrski organ',
    'Ulica',
    'Hišna št ',
    'Hišna št  dodatek',
    'Naselje',
    'Poštna št ',
    'Pošta',
    'Država',
  ],
};

/** A FURS CSV is some tens of MB. A file is decoded as one string, and V8's strings stop at about 512 MB. */
const MAX_ZIP_ENTRY = 256 * 1024 * 1024;

export class SourceFormatError extends Error {
  override name = 'SourceFormatError';
}

/** The text of a file, as chunks: UTF-8, or UTF-16 when it starts with that byte order mark. */
async function* textChunks(path: string): AsyncGenerator<string> {
  let decoder: TextDecoder | undefined;
  for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
    if (decoder === undefined) {
      const utf16 = chunk[0] === 0xff && chunk[1] === 0xfe ? 'utf-16le' : chunk[0] === 0xfe && chunk[1] === 0xff ? 'utf-16be' : undefined;
      decoder = new TextDecoder(utf16 ?? 'utf-8', { fatal: true });
    }
    yield decoder.decode(chunk, { stream: true });
  }
  if (decoder !== undefined) yield decoder.decode();
}

/**
 * The records of a source file, each with as many fields as the source has columns. The FURS lists are
 * read from their ZIP, PRS from its CSV. A different header or a record of another length is a
 * SourceFormatError, so a change in the published format stops the import instead of filling the
 * database with misread data.
 */
export async function* sourceRecords(id: SourceId, path: string): AsyncGenerator<string[]> {
  const fursZip = id !== 'prs';
  const chunks = fursZip ? [new TextDecoder('utf-8', { fatal: true }).decode(readZipEntry(await readFile(path), '.csv', MAX_ZIP_ENTRY))] : textChunks(path);
  const expected = COLUMNS[id];
  let header = true;
  let line = 1;
  for await (const record of csvRecords(chunks, fursZip ? ';' : ',')) {
    if (header) {
      // Only the expected names are reported: without its header row, a file's first record would be
      // data, perhaps a person's.
      const differs = expected.findIndex((name, index) => record[index] !== name);
      if (differs !== -1 || record.length !== expected.length) {
        const detail = differs === -1 ? `there are ${String(record.length)} columns, not ${String(expected.length)}` : `column ${String(differs + 1)} isn't »${expected[differs] ?? ''}«`;
        throw new SourceFormatError(`${COMPANY_SOURCES[id].title}: the columns changed: ${detail}.`);
      }
      header = false;
      continue;
    }
    line++;
    if (record.length !== expected.length) {
      throw new SourceFormatError(`${COMPANY_SOURCES[id].title}: record ${String(line)} has ${String(record.length)} fields, not ${String(expected.length)}.`);
    }
    yield record;
  }
  if (header) throw new SourceFormatError(`${COMPANY_SOURCES[id].title}: the file is empty.`);
}
