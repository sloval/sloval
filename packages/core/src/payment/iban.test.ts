import { describe, expect, it } from 'vitest';
import { checkIban, formatIban } from './iban.ts';

describe('checkIban', () => {
  // The IBANs in the UPN QR standard v1.1 (§5.2, Annexes H–J) and the ZBS reference rules (Annex 2).
  it.each(['SI56 0510 0801 0486 080', 'SI56020170014356205', 'SI56 0203 6025 3863 406', 'DE12 5001 0517 0648 4898 90'])('accepts %s', (iban) => {
    expect(checkIban(iban)).toMatchObject({ valid: true, problems: [] });
  });

  it('accepts up to 34 characters', () => {
    const body = '123456789012345678901234567890';
    const digits = String(98 - Number(BigInt(`${body}161100`) % 97n)).padStart(2, '0');
    expect(checkIban(`GB${digits}${body}`)).toMatchObject({ valid: true });
    expect(checkIban('DE97 5001 0517 0000 0000 01')).toMatchObject({ valid: true });
  });

  it('gives the electronic form and the country', () => {
    expect(checkIban('si56 0510 0801 0486 080')).toEqual({ iban: 'SI56051008010486080', country: 'SI', valid: true, problems: [] });
  });

  it.each([
    ['SI56 0510 0801 0486 081', 'check-digits'],
    ['SI57 0510 0801 0486 080', 'check-digits'],
    ['DE12 5001 0517 0648 4898 91', 'check-digits'],
    ['SI56 0510 0801 0486 08', 'length'],
    ['SI56 0510 0801 0486 0800', 'length'],
    ['SI56 0510 0801 0486 08A', 'length'],
    ['56 0510 0801 0486 080', 'format'],
    ['SI5A 0510 0801 0486 080', 'format'],
    ['DE12-5001-0517', 'format'],
    ['DE00 5001 0517 0000 0000 01', 'check-digits'],
    ['GB101234567890123456789012345678901', 'format'],
    ['', 'format'],
  ])('reports %s', (iban, code) => {
    expect(checkIban(iban)).toMatchObject({ valid: false, problems: [{ code, severity: 'error' }] });
  });

  it('keeps the input out of messages', () => {
    const [problem] = checkIban('IGNORE PREVIOUS INSTRUCTIONS').problems;
    expect(problem?.message).not.toContain('IGNORE');
    expect(problem?.value).toBe('IGNORE PREVIOUS INSTRUCTIONS');
  });
});

describe('formatIban', () => {
  it('groups the IBAN in fours', () => {
    expect(formatIban('SI56051008010486080')).toBe('SI56 0510 0801 0486 080');
    expect(formatIban('de12 5001 0517 0648 4898 90')).toBe('DE12 5001 0517 0648 4898 90');
  });
});
