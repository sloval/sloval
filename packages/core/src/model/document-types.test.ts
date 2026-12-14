import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { cenSchematron } from '../../../../scripts/peppol-sources.ts';
import { CREDIT_NOTE_TYPE_CODES } from './document-types.ts';

const schematron = readFileSync(cenSchematron('CEN-EN16931-UBL.sch'), 'utf8');

it("holds the credit note type codes of the CEN Schematron's BR-CL-01", () => {
  const rule = /<assert id="BR-CL-01"[^>]*test="([^"]*)"/.exec(schematron)?.[1] ?? '';
  const list = /self::cbc:CreditNoteTypeCode and .*?contains\(' ([\d ]+) '/.exec(rule)?.[1];
  expect(list?.split(' ')).toEqual([...CREDIT_NOTE_TYPE_CODES]);
});
