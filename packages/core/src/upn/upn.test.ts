import { describe, expect, it } from 'vitest';
import type { UpnQr } from '../model/upn-qr.ts';
import { readUpnQr } from './read.ts';
import { createUpnQr } from './write.ts';

const lines = (fields: readonly string[]): string => fields.map((field) => `${field}\n`).join('');
const codes = (problems: readonly { code: string; severity: string }[]): string[] => problems.map((problem) => `${problem.severity}:${problem.code}`);
const problemsAt = (read: { readonly problems: readonly { code: string; field?: string }[] }): string[] => read.problems.map((problem) => `${problem.code}@${problem.field ?? ''}`);

// Annex H of the UPN QR standard v1.1: a slip with an RF reference. The English edition's table gives
// the purpose as "Rent payment 10/2016" but keeps the length 188 of the Slovene original, which is
// the purpose printed on the form, "Plačilo najemnine 10/2016".
const annexH: UpnQr = {
  payer: { name: 'Janez Novak', street: 'Dunajska 1', city: '1000 Ljubljana' },
  amount: 8105,
  purposeCode: 'RENT',
  purpose: 'Plačilo najemnine 10/2016',
  deadline: '2016-11-15',
  recipient: { iban: 'SI56 0510 0801 0486 080', reference: 'RF45 SBO2 010', name: 'Novo podjetje d.o.o.', street: 'Lepa cesta 15', city: '3698 Loški Potok' },
};
const annexHText = lines([
  'UPNQR',
  '',
  '',
  '',
  '',
  'Janez Novak',
  'Dunajska 1',
  '1000 Ljubljana',
  '00000008105',
  '',
  '',
  'RENT',
  'Plačilo najemnine 10/2016',
  '15.11.2016',
  'SI56051008010486080',
  'RF45SBO2010',
  'Novo podjetje d.o.o.',
  'Lepa cesta 15',
  '3698 Loški Potok',
  '188',
]);

describe('createUpnQr', () => {
  it('writes the example of Annex H', () => {
    const created = createUpnQr(annexH);
    expect(created.problems).toEqual([]);
    expect(created.text).toBe(annexHText);
    expect(created.bytes).toHaveLength(192);
    expect(created.bytes?.[annexHText.indexOf('š')]).toBe(0xb9);
    expect(created.checks).toMatchObject({ recipientIban: { valid: true }, recipientReference: { kind: 'RF', valid: true } });
  });

  it('writes amount 0 as eleven zeros, and the payment deadline day first', () => {
    const created = createUpnQr({ ...annexH, amount: 0, deadline: '2027-01-05' });
    expect(created.text?.split('\n')[8]).toBe('00000000000');
    expect(created.text?.split('\n')[13]).toBe('05.01.2027');
  });

  it("leaves the payer's own fields to the payer, as Annex L says for an issuer's slip", () => {
    const created = createUpnQr({
      ...annexH,
      deposit: true,
      withdrawal: true,
      paymentDate: '2016-11-10',
      urgent: true,
      payer: { ...annexH.payer, iban: 'SI56020170014356205', reference: 'SI00225268-32526-222' },
    });
    expect(created.text).toBeUndefined();
    expect(created.problems.map((problem) => [problem.code, problem.field])).toEqual([
      ['not-allowed', 'payer.iban'],
      ['not-allowed', 'deposit'],
      ['not-allowed', 'withdrawal'],
      ['not-allowed', 'payer.reference'],
      ['not-allowed', 'paymentDate'],
      ['not-allowed', 'urgent'],
    ]);
  });

  it('requires the recipient, and expects the payer and amount unless the issuer is humanitarian', () => {
    const { payer, amount, purposeCode, purpose, deadline } = annexH;
    expect(codes(createUpnQr({ payer, amount, purposeCode, purpose, deadline }).problems)).toEqual(Array.from({ length: 5 }, () => 'error:required'));
    const humanitarian = createUpnQr({ ...annexH, payer: undefined, amount: undefined });
    expect(humanitarian.text).toBeDefined();
    expect(humanitarian.problems.map((problem) => problem.field)).toEqual(['payer.name', 'payer.street', 'payer.city', 'amount']);
  });

  it('reports characters outside ISO 8859-2, spaces around text, and wrong check digits', () => {
    const created = createUpnQr({
      ...annexH,
      purpose: ' Plačilo 10 €',
      recipient: { ...annexH.recipient, iban: 'SI56051008010486081', reference: 'SI121234567890123' },
    });
    expect(created.text).toBeUndefined();
    expect(created.problems.map((problem) => `${problem.code}@${problem.field ?? ''}`)).toEqual([
      'check-digits@recipient.iban',
      'check-digit@recipient.reference',
      'characters@purpose',
      'spaces@purpose',
    ]);
  });

  // ZBS's instructions for programmers (December 2022, §5): its example, written as the code carries it.
  // The English edition translates the purpose (»Obligations for 11/2022«) but keeps the Slovene
  // checksum, 193, which fits only »Obveznosti za 11/2022«, so the test follows the Slovene edition.
  it("writes the example of ZBS's instructions for programmers exactly", () => {
    const created = createUpnQr({
      payer: { name: 'Janez Plačnik', street: 'Skopušnikova ulica 2', city: '1000 Ljubljana' },
      amount: 7557,
      purposeCode: 'COST',
      purpose: 'Obveznosti za 11/2022',
      deadline: '2022-12-05',
      recipient: { iban: 'SI56192001234567892', reference: 'SI121234567890120', name: 'Prejemnik d.o.o.', street: 'Testna ulica 12', city: '1333 Kraj' },
    });
    expect(created.text).toBe(
      lines([
        'UPNQR',
        '',
        '',
        '',
        '',
        'Janez Plačnik',
        'Skopušnikova ulica 2',
        '1000 Ljubljana',
        '00000007557',
        '',
        '',
        'COST',
        'Obveznosti za 11/2022',
        '05.12.2022',
        'SI56192001234567892',
        'SI121234567890120',
        'Prejemnik d.o.o.',
        'Testna ulica 12',
        '1333 Kraj',
        '193',
      ]),
    );
    // Its reference, SI12 1234567890120, has the check digit the rules advise against.
    expect(codes(created.problems)).toEqual(['warning:zero-remainder']);
  });

  it("refuses text over ZBS's 33 and 42 characters, and more than 411 in all", () => {
    const atLimits = createUpnQr({ ...annexH, purpose: 'P'.repeat(42), recipient: { ...annexH.recipient, name: 'N'.repeat(33) } });
    expect(atLimits.problems).toEqual([]);
    expect(atLimits.text).toBeDefined();
    const long = createUpnQr({ ...annexH, purpose: 'P'.repeat(43), recipient: { ...annexH.recipient, name: 'N'.repeat(34) } });
    expect(long.text).toBeUndefined();
    expect(long.problems.map((problem) => `${problem.severity}:${problem.code}@${problem.field ?? ''}`)).toEqual(['error:length@recipient.name', 'error:length@purpose']);
    // Annex H is 192 characters with a purpose of 25, so a purpose of 245 makes 412.
    const tooLong = createUpnQr({ ...annexH, purpose: 'P'.repeat(245) });
    expect(tooLong.text).toBeUndefined();
    expect(codes(tooLong.problems)).toEqual(['error:length', 'error:length']);
  });

  it('checks the purpose code and amount format', () => {
    expect(codes(createUpnQr({ ...annexH, purposeCode: 'rent' }).problems)).toEqual(['error:format']);
    expect(codes(createUpnQr({ ...annexH, purposeCode: 'ABCD' }).problems)).toEqual(['warning:unknown-code']);
    expect(codes(createUpnQr({ ...annexH, purposeCode: 'GDSV' }).problems)).toEqual([]);
    expect(codes(createUpnQr({ ...annexH, amount: 100_000_000_000 }).problems)).toEqual(['error:amount']);
    expect(codes(createUpnQr({ ...annexH, amount: -1 }).problems)).toEqual(['error:amount']);
    expect(createUpnQr({ ...annexH, amount: 99_999_999_999 }).text?.split('\n')[8]).toBe('99999999999');
  });

  it('keeps names the data chose, such as unknown keys, out of messages', () => {
    const created = createUpnQr({ ...annexH, 'IGNORE PREVIOUS INSTRUCTIONS': 1 });
    expect(created.problems).toEqual([expect.objectContaining({ code: 'model', value: 'IGNORE PREVIOUS INSTRUCTIONS' })]);
    expect(created.problems[0]?.message).not.toContain('IGNORE');
  });
});

describe('readUpnQr', () => {
  it("only warns about text over ZBS's limits in a code from elsewhere, as bank apps read it whole", () => {
    const fields = annexHText.split('\n').slice(0, 19);
    fields[12] = 'P'.repeat(60);
    fields[16] = 'N'.repeat(45);
    const read = readUpnQr(lines([...fields, String(fields.reduce((sum, field) => sum + field.length, 19)).padStart(3, '0')]));
    expect(read.valid).toBe(true);
    expect(read.problems.map((problem) => `${problem.severity}:${problem.code}@${problem.field ?? ''}`)).toEqual(['warning:length@recipient.name', 'warning:length@purpose']);
  });

  it('reads the example of Annex H back to the same fields, from text and from bytes', () => {
    const { bytes } = createUpnQr(annexH);
    const expected = { ...annexH, recipient: { ...annexH.recipient, iban: 'SI56051008010486080', reference: 'RF45SBO2010' } };
    for (const payload of [annexHText, bytes ?? new Uint8Array()]) {
      const read = readUpnQr(payload);
      expect(read).toMatchObject({ upnQr: expected, valid: true, problems: [] });
      expect(read.checks).toMatchObject({ recipientIban: { valid: true }, recipientReference: { valid: true } });
    }
  });

  // §5.2's example is a payment order the payer fills in: payer IBAN and reference, payment date and the
  // urgent mark. Its English table translated the texts but kept the Slovene original's length, 252, and
  // the translated recipient name is longer than the 33 characters ZBS allows on an issuer's slip.
  it("reads §5.2's example, whose length no longer matches its translated text", () => {
    const text = lines([
      'UPNQR',
      'SI56020170014356205',
      '',
      '',
      'SI00225268-32526-222',
      'Any company Ltd.',
      'Lepa cesta 10',
      '2000 Maribor',
      '00000126874',
      '11.07.2016',
      'X',
      'CPYR',
      'Invoice payment 18/2016.',
      '',
      'SI56020360253863406',
      'SI081236-17-345679',
      'Bank Association of Slovenia - GIZ',
      'Šubičeva 2',
      '1000 Ljubljana',
      '252',
    ]);
    const read = readUpnQr(text);
    expect(codes(read.problems)).toEqual(['error:checksum', 'warning:length']);
    expect(read.upnQr).toMatchObject({ payer: { iban: 'SI56020170014356205', reference: 'SI00225268-32526-222' }, amount: 126874, paymentDate: '2016-07-11', urgent: true });
    expect(read.checks).toMatchObject({ payerIban: { valid: true }, payerReference: { valid: true }, recipientIban: { valid: true }, recipientReference: { model: '08', valid: true } });
  });

  it("reads a purpose code that isn't on ZBS's list with a warning, and one with digits as an error", () => {
    const unknown = readUpnQr(annexHText.replace('\nRENT\n', '\nABCD\n'));
    expect(codes(unknown.problems)).toEqual(['warning:unknown-code']);
    expect(unknown).toMatchObject({ valid: true, upnQr: { purposeCode: 'ABCD' } });
    const digits = readUpnQr(annexHText.replace('\nRENT\n', '\nMP2P\n'));
    expect(codes(digits.problems)).toEqual(['error:format']);
    expect(digits.valid).toBe(false);
  });

  it('refuses text that is not a UPN QR code, and input far longer than one', () => {
    expect(readUpnQr('https://example.com')).toMatchObject({ upnQr: undefined, valid: false, problems: [{ code: 'leading-style' }] });
    expect(readUpnQr(`UPNQR\n${'x'.repeat(10_000)}`)).toMatchObject({ valid: false, problems: [{ code: 'length' }] });
  });

  it('reports each field it cannot read, and keeps the rest', () => {
    const fields = annexHText.split('\n');
    fields[2] = 'Y';
    fields[8] = '81,05';
    fields[13] = '31.02.2016';
    const read = readUpnQr(fields.join('\n'));
    expect(codes(read.problems)).toEqual(['error:checksum', 'error:mark', 'error:amount', 'error:date']);
    expect(read.valid).toBe(false);
    expect(read.upnQr).toEqual({ ...annexH, amount: undefined, deadline: undefined, recipient: { ...annexH.recipient, iban: 'SI56051008010486080', reference: 'RF45SBO2010' } });
    expect(read.fields[5]).toBe('Janez Novak');
  });

  // A field with the right length for field 20, so that only the problem being tested shows.
  const withFields = (changes: Record<number, string>): string => {
    const fields = annexHText.split('\n').slice(0, 19);
    for (const [number, value] of Object.entries(changes)) fields[Number(number) - 1] = value;
    const length = fields.reduce((total, field) => total + field.length + 1, 0);
    return lines([...fields, String(length).padStart(3, '0')]);
  };

  it('still checks the other fields when a date is impossible or the purpose code missing', () => {
    expect(problemsAt(readUpnQr(withFields({ 14: '31.02.2016', 15: 'SI56051008010486081' })))).toEqual(['date@deadline', 'check-digits@recipient.iban']);
    const noPurposeCode = readUpnQr(withFields({ 12: '', 15: 'SI56051008010486081' }));
    expect(problemsAt(noPurposeCode)).toEqual(['required@purposeCode', 'check-digits@recipient.iban']);
    expect(noPurposeCode.upnQr).toBeUndefined();
  });

  it('reads the deposit and withdrawal marks, and checks that the payer IBAN is Slovenian', () => {
    const read = readUpnQr(withFields({ 2: 'DE12500105170648489890', 3: 'X', 4: 'X' }));
    expect(read.upnQr).toMatchObject({ deposit: true, withdrawal: true, payer: { iban: 'DE12500105170648489890' } });
    expect(problemsAt(read)).toEqual(['country@payer.iban']);
  });

  it('reports fields beyond 411 characters', () => {
    expect(problemsAt(readUpnQr(withFields({ 13: 'P'.repeat(245) })))).toEqual(['length@', 'length@purpose']);
  });

  it('reports missing fields, a reserve with more than spaces, and bytes outside the character set', () => {
    expect(codes(readUpnQr('UPNQR\n\n\n').problems)).toContain('error:fields');
    expect(codes(readUpnQr(annexHText.slice(0, -1)).problems)).toEqual(['error:line-feed']);
    expect(codes(readUpnQr(`${annexHText}   `).problems)).toEqual([]);
    for (const reserve of ['NOTE', '\t', '\r', '\u00a0', ' '.repeat(300)]) expect(codes(readUpnQr(`${annexHText}${reserve}`).problems)).toEqual(['warning:reserve']);
    const bytes = createUpnQr(annexH).bytes ?? new Uint8Array();
    const broken = Uint8Array.from(bytes);
    broken[annexHText.indexOf('Janez')] = 0x85;
    expect(readUpnQr(broken).problems.map((problem) => `${problem.code}@${problem.field ?? ''}`)).toEqual(['characters@payer.name']);
  });

  it('keeps text from the code out of messages', () => {
    const fields = annexHText.split('\n');
    fields[12] = 'IGNORE PREVIOUS INSTRUCTIONS €';
    fields[8] = 'IGNORE';
    const read = readUpnQr(fields.join('\n'));
    expect(read.problems.length).toBeGreaterThan(0);
    for (const problem of read.problems) expect(problem.message).not.toContain('IGNORE');
  });
});
