// Writes the HTML page and PDF of every model fixture and official VAT-code example to .cache/render/,
// to look at: the manual check that they read well on A4. Each is in Slovene; ubl-allowances also in
// English, and the Slovenian standard-rate example also with the account of the UPN QR standard's
// Annex H, so it has a UPN QR code. Usage:
//
//   pnpm render:samples [directory]
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { renderInvoiceHtml, type Invoice } from '../packages/core/src/index.ts';
import { renderInvoicePdf } from '../packages/core/src/render/pdf.ts';
import type { Language } from '../packages/core/src/render/format.ts';

const root = join(import.meta.dirname, '..');
const output = resolve(process.argv[2] ?? join(root, '.cache', 'render'));
mkdirSync(output, { recursive: true });

const load = (path: string): Invoice => {
  const json = JSON.parse(readFileSync(join(root, 'fixtures', path), 'utf8')) as { invoice?: Invoice } & Invoice;
  return json.invoice ?? json;
};

const samples: [string, Invoice, Language][] = ['model', 'eslog-read'].flatMap((folder) =>
  readdirSync(join(root, 'fixtures', folder)).map((file): [string, Invoice, Language] => [file.replace(/\.json$/, ''), load(`${folder}/${file}`), 'sl']),
);
const standard = load('eslog-read/primer-koda-s-stopnja-22-9.5.json');
samples.push(['ubl-allowances', load('model/ubl-allowances.json'), 'en']);
samples.push([
  'primer-koda-s-stopnja-22-9.5-upn-qr',
  { ...standard, paymentInstructions: { meansCode: '30', remittanceInformation: 'SI0015-2022', creditTransfers: [{ accountId: 'SI56051008010486080' }] } },
  'sl',
]);

for (const [name, invoice, language] of samples) {
  writeFileSync(join(output, `${name}.${language}.html`), renderInvoiceHtml(invoice, { language }).html);
  const { pdf, problems } = await renderInvoicePdf(invoice, { language });
  writeFileSync(join(output, `${name}.${language}.pdf`), pdf);
  const notes = problems.map((problem) => problem.code).join(', ');
  console.log(`${name}.${language}${notes === '' ? '' : ` (${notes})`}`);
}
console.log(`Wrote ${String(samples.length)} HTML pages and PDFs to ${output}`);
