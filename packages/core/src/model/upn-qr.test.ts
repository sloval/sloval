import * as z from 'zod';
import { describe, expect, it } from 'vitest';
import { UpnQr } from './upn-qr.ts';

const minimal = { purposeCode: 'OTHR', purpose: 'Plačilo računa 1' };
const issuePaths = (data: unknown): string[] => {
  const result = UpnQr.safeParse(data);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.map(String).join('.'));
};

describe('UpnQr', () => {
  it('needs only the purpose code and purpose, which every use of the form has', () => {
    expect(issuePaths(minimal)).toEqual([]);
    expect(issuePaths({})).toEqual(['purposeCode', 'purpose']);
  });

  it('checks shape only, leaving formats and check digits to checkUpnQr', () => {
    expect(issuePaths({ ...minimal, purposeCode: 'x', recipient: { iban: 'not an IBAN' } })).toEqual([]);
    expect(issuePaths({ ...minimal, amount: 1.5, deadline: '2026-02-30', urgent: 'X', recipient: { bic: 'X' } })).toEqual([
      'amount',
      'urgent',
      'deadline',
      'recipient',
    ]);
  });

  it('matches the committed JSON Schema', async () => {
    const schema = `${JSON.stringify(z.toJSONSchema(UpnQr), null, 2)}\n`;
    await expect(schema).toMatchFileSnapshot('../../schema/upn-qr.schema.json');
  });
});
