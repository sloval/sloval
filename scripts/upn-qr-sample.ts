// Writes a page of UPN QR test slips for scanning with bank apps (the manual check of T7). Each slip
// shows its code and the fields an app should fill in from it. Usage:
//
//   pnpm upn-qr:sample <recipient IBAN> [output.html]
//
// Use an account of your own as the recipient, so a payment confirmed by mistake goes back to you, but
// not the account the app pays from: mBank@Net refuses a payment from an account into itself, with an
// error about an undeterminable tariff. The amounts are 1,23 to 4,56 EUR. The page goes to
// .cache/upn-qr-sample.html unless another path is given.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { checkIban, createRfReference, createSiReference, createUpnQr, formatIban, formatReference, upnQrSvg, type UpnQr } from '../packages/core/src/index.ts';

const [ibanArgument, outputArgument] = process.argv.slice(2);
if (ibanArgument === undefined) {
  console.error('Usage: pnpm upn-qr:sample <recipient IBAN> [output.html]');
  process.exit(2);
}
const iban = checkIban(ibanArgument);
if (!iban.valid) {
  console.error(`Not a valid IBAN: ${iban.problems.map((problem) => problem.message).join(' ')}`);
  process.exit(2);
}

const reference = (created: { reference: string | undefined }): string => {
  if (created.reference === undefined) throw new Error('A sample reference could not be created.');
  return created.reference;
};
const recipient = { iban: iban.iban, name: 'Preizkusni prejemnik d.o.o.', street: 'Šubičeva ulica 2', city: '1000 Ljubljana' };
const payer = { name: 'Janez Čebašek', street: 'Žabja ulica 7', city: '2000 Maribor' };

const SLIPS: { title: string; note: string; upn: UpnQr }[] = [
  {
    title: '1. SI12 reference and Slovene letters',
    note: 'Check that č, š and ž show correctly in every field.',
    upn: {
      payer,
      amount: 123,
      purposeCode: 'OTHR',
      purpose: 'Preizkus sloval: čšž ČŠŽ đ ć',
      deadline: '2026-12-31',
      recipient: { ...recipient, reference: reference(createSiReference('12', ['20261018'])) },
    },
  },
  {
    title: '2. RF reference',
    note: 'An international creditor reference with letters.',
    upn: {
      payer,
      amount: 234,
      purposeCode: 'GDSV',
      purpose: 'Preizkus sloval: referenca RF',
      deadline: '2026-12-31',
      recipient: { ...recipient, reference: reference(createRfReference('SLOVAL2026')) },
    },
  },
  {
    title: '3. SI00 reference with hyphens',
    note: 'Model 00 has no check digit; the hyphens must stay.',
    upn: {
      payer,
      amount: 345,
      purposeCode: 'OTHR',
      purpose: 'Preizkus sloval: model 00 z vezaji',
      recipient: { ...recipient, reference: reference(createSiReference('00', ['2026', '10', '18'])) },
    },
  },
  {
    title: "4. Text at ZBS's limits: 33 and 42 characters",
    note: 'The name and street are 33 characters, the purpose 42. Check that nothing is cut.',
    upn: {
      payer: { name: 'Janez Ščebašek Novak-Kovač Žnidar', street: 'Ulica heroja Šlandra 133a, vhod B', city: '2000 Maribor' },
      amount: 456,
      purposeCode: 'OTHR',
      purpose: 'Preizkus sloval: najdaljši namen 42 znakov',
      deadline: '2026-12-31',
      recipient: { ...recipient, reference: reference(createSiReference('12', ['4'])) },
    },
  },
];

const escape = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const euros = (cents: number | undefined): string => (cents === undefined ? '' : `EUR ${(cents / 100).toFixed(2).replace('.', ',')}`);
const dayFirst = (date: string | undefined): string => (date === undefined ? '' : date.split('-').reverse().join('.'));

const sections = SLIPS.map(({ title, note, upn }) => {
  const created = createUpnQr(upn);
  if (created.bytes === undefined) throw new Error(`${title}: ${created.problems.map((problem) => problem.message).join(' ')}`);
  const warnings = created.problems.map((problem) => problem.message);
  const rows: [string, string][] = [
    ['Ime, ulica in kraj plačnika', [upn.payer?.name, upn.payer?.street, upn.payer?.city].filter((part) => part !== undefined).join(', ')],
    ['Znesek', euros(upn.amount)],
    ['Koda namena', upn.purposeCode],
    ['Namen plačila', upn.purpose],
    ['Rok plačila', dayFirst(upn.deadline)],
    ['IBAN prejemnika', formatIban(upn.recipient?.iban ?? '')],
    ['Referenca prejemnika', formatReference(upn.recipient?.reference ?? '')],
    ['Ime, ulica in kraj prejemnika', [upn.recipient?.name, upn.recipient?.street, upn.recipient?.city].filter((part) => part !== undefined).join(', ')],
  ];
  return `<section>
<h2>${escape(title)}</h2>
<p>${escape(note)}</p>
<div class="slip">
${upnQrSvg(created.bytes)}
<table>${rows.map(([label, value]) => `<tr><th>${escape(label)}</th><td>${escape(value)}</td></tr>`).join('')}</table>
</div>
${warnings.length === 0 ? '' : `<p class="warning">sloval's warnings: ${escape(warnings.join(' '))}</p>`}
</section>`;
});

const page = `<!doctype html>
<html lang="sl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>UPN QR test slips</title>
<style>
body { font: 16px/1.4 system-ui, sans-serif; margin: 24px; background: #fff; color: #111; }
.slip { display: flex; gap: 24px; align-items: flex-start; flex-wrap: wrap; }
.slip svg { width: 320px; height: 320px; flex: none; }
table { border-collapse: collapse; }
th { text-align: left; font-weight: 600; padding: 4px 12px 4px 0; vertical-align: top; }
td { padding: 4px 0; font-family: ui-monospace, monospace; }
section { border-top: 1px solid #ccc; padding: 16px 0; }
.warning { color: #8a5a00; }
</style>
</head>
<body>
<h1>UPN QR test slips</h1>
<p>Scan each code in your bank app and compare what it fills in with the table beside it. Then cancel: don't confirm the payment. The recipient is the IBAN you gave.</p>
${sections.join('\n')}
</body>
</html>
`;

const output = resolve(outputArgument ?? join(import.meta.dirname, '..', '.cache', 'upn-qr-sample.html'));
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, page);
console.log(`Wrote ${String(SLIPS.length)} slips to ${output}`);
