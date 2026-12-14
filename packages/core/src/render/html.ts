import type { Invoice } from '../model/invoice.ts';
import type { PaymentProblem } from '../payment/problems.ts';
import { qrSvg } from '../upn/svg.ts';
import { invoiceView, type Field, type InvoiceView, type ViewOptions } from './view.ts';

// Renders an invoice as one self-contained HTML page, laid out for printing on A4. The UPN QR code is
// inline SVG at the standard's print size. Every value comes from the invoice and is escaped, so the
// invoice's text can never become markup. The page is also well-formed XML, which tests check.

export interface InvoiceHtml {
  readonly html: string;
  /** Why the invoice has no UPN QR code, or what to know about it. Text from the invoice goes only in `value`. */
  readonly problems: readonly PaymentProblem[];
}

const STYLE = `
@page { size: A4; margin: 15mm 15mm 18mm; }
* { box-sizing: border-box; }
html { background: #fff; color: #111; }
body { margin: 0; font: 9.5pt/1.35 "Noto Sans", "Helvetica Neue", Arial, sans-serif; }
main { max-width: 180mm; margin: 0 auto; }
h1 { font-size: 20pt; margin: 0; }
h2 { font-size: 9.5pt; margin: 0 0 1.5mm; text-transform: uppercase; letter-spacing: 0.04em; color: #555; break-after: avoid; }
header { display: flex; justify-content: space-between; align-items: flex-start; gap: 10mm; margin-bottom: 8mm; }
header > * { min-width: 0; }
header > dl { flex: none; }
.number { overflow-wrap: anywhere; }
.number { font-size: 12pt; margin: 1mm 0 0; }
dl { display: grid; grid-template-columns: max-content auto; gap: 0.5mm 4mm; margin: 0; }
dt { color: #555; }
dd { margin: 0; white-space: pre-line; }
td, dd, li, .party p, .notes p { overflow-wrap: anywhere; }
.parties > *, .summary > *, .payment > *, dl > * { min-width: 0; }
.parties { display: grid; grid-template-columns: 1fr 1fr; gap: 6mm 10mm; margin-bottom: 6mm; }
.party p { margin: 0; }
.party .name { font-weight: 700; }
.party .address { margin-bottom: 1.5mm; }
section { margin-bottom: 6mm; break-inside: avoid; }
section.lines { break-inside: auto; }
table { width: 100%; border-collapse: collapse; }
th { text-align: left; font-weight: 600; color: #555; border-bottom: 0.4mm solid #111; padding: 1mm 1.5mm; }
td { vertical-align: top; border-bottom: 0.2mm solid #ccc; padding: 1.2mm 1.5mm; }
tr { break-inside: avoid; }
.number-cell { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.details { margin: 0.5mm 0 0; padding: 0; list-style: none; color: #555; font-size: 8.5pt; white-space: pre-line; }
.summary { display: grid; grid-template-columns: 1fr 75mm; gap: 10mm; }
.totals td { border: 0; padding: 0.6mm 1.5mm; }
.totals .strong td { font-weight: 700; font-size: 11pt; border-top: 0.4mm solid #111; padding-top: 1.5mm; }
.payment { display: flex; justify-content: space-between; gap: 10mm; }
figure { margin: 0; text-align: center; flex: none; }
figcaption { font-size: 8pt; color: #555; margin-top: 1mm; }
.notes p { margin: 0 0 1.5mm; white-space: pre-line; }
`;

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
// Characters XML doesn't allow: control characters, U+FFFE, U+FFFF and unpaired surrogates.
// eslint-disable-next-line no-control-regex -- finding control characters is the point
const NOT_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
// Bidirectional embeddings, overrides and isolates, which could reorder the text around them.
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g;

/**
 * Text for HTML content or an attribute value: markup characters escaped, a character XML doesn't
 * allow replaced by U+FFFD, and bidirectional controls dropped.
 */
export function escapeHtml(text: string): string {
  return text
    .replace(NOT_XML, '\uFFFD')
    .replace(BIDI_CONTROLS, '')
    .replace(/[&<>"']/g, (character) => ESCAPES[character] ?? character);
}

function list(fields: readonly Field[], className?: string): string {
  if (fields.length === 0) return '';
  const items = fields.map(({ label, value }) => `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd>`).join('');
  return `<dl${className === undefined ? '' : ` class="${className}"`}>${items}</dl>`;
}

function parties(view: InvoiceView): string {
  const blocks = view.parties.map(
    (party) =>
      `<div class="party"><h2>${escapeHtml(party.role)}</h2>` +
      (party.name === '' ? '' : `<p class="name">${escapeHtml(party.name)}</p>`) +
      (party.address.length === 0 ? '' : `<p class="address">${party.address.map(escapeHtml).join('<br/>')}</p>`) +
      `${list(party.fields)}</div>`,
  );
  return `<section class="parties">${blocks.join('')}</section>`;
}

function lines(view: InvoiceView): string {
  const { columns } = view;
  const head = `<tr><th>${escapeHtml(columns.lineId)}</th><th>${escapeHtml(columns.item)}</th><th class="number-cell">${escapeHtml(columns.quantity)}</th><th>${escapeHtml(columns.unit)}</th><th class="number-cell">${escapeHtml(columns.price)}</th><th class="number-cell">${escapeHtml(columns.vat)}</th><th class="number-cell">${escapeHtml(columns.amount)}</th></tr>`;
  const rows = view.lines.map(
    (line) =>
      `<tr><td>${escapeHtml(line.id)}</td><td>${escapeHtml(line.name)}` +
      (line.details.length === 0 ? '' : `<ul class="details">${line.details.map((detail) => `<li>${escapeHtml(detail)}</li>`).join('')}</ul>`) +
      `</td><td class="number-cell">${escapeHtml(line.quantity)}</td><td>${escapeHtml(line.unit)}</td><td class="number-cell">${escapeHtml(line.price)}</td>` +
      `<td class="number-cell">${escapeHtml(line.vat)}</td><td class="number-cell">${escapeHtml(line.amount)}</td></tr>`,
  );
  return `<section class="lines"><h2>${escapeHtml(view.text.lines)}</h2><table><thead>${head}</thead><tbody>${rows.join('')}</tbody></table></section>`;
}

function summary(view: InvoiceView): string {
  const { vatColumns } = view;
  const vatHead = `<tr><th>${escapeHtml(vatColumns.category)}</th><th class="number-cell">${escapeHtml(vatColumns.rate)}</th><th class="number-cell">${escapeHtml(vatColumns.taxable)}</th><th class="number-cell">${escapeHtml(vatColumns.tax)}</th></tr>`;
  const vatRows = view.vat.map(
    (row) =>
      `<tr><td>${escapeHtml(row.category)}${row.exemption === undefined ? '' : `<ul class="details"><li>${escapeHtml(row.exemption)}</li></ul>`}</td>` +
      `<td class="number-cell">${escapeHtml(row.rate)}</td><td class="number-cell">${escapeHtml(row.taxable)}</td><td class="number-cell">${escapeHtml(row.tax)}</td></tr>`,
  );
  const totals = view.totals.map(
    (total) => `<tr${total.strong === true ? ' class="strong"' : ''}><td>${escapeHtml(total.label)}</td><td class="number-cell">${escapeHtml(total.value)}</td></tr>`,
  );
  return (
    `<section class="summary"><div class="vat"><h2>${escapeHtml(view.text.vatBreakdown)}</h2><table><thead>${vatHead}</thead><tbody>${vatRows.join('')}</tbody></table></div>` +
    `<div class="totals"><table><tbody>${totals.join('')}</tbody></table></div></section>`
  );
}

function payment(view: InvoiceView): string {
  if (view.payment.length === 0 && view.upnQr === undefined) return '';
  const qr =
    view.upnQr === undefined ? '' : `<figure class="upn-qr">${qrSvg(view.upnQr.symbol).trim()}<figcaption>${escapeHtml(view.upnQr.caption)}</figcaption></figure>`;
  return `<section class="payment"><div><h2>${escapeHtml(view.text.payment)}</h2>${list(view.payment)}</div>${qr}</section>`;
}

function notes(view: InvoiceView): string {
  if (view.notes.length === 0) return '';
  return `<section class="notes"><h2>${escapeHtml(view.text.notes)}</h2>${view.notes.map((note) => `<p>${escapeHtml(note)}</p>`).join('')}</section>`;
}

/** The HTML page of an invoice's display model. */
export function viewHtml(view: InvoiceView): string {
  const references = view.references.length === 0 ? '' : `<section class="references">${list(view.references)}</section>`;
  return [
    '<!doctype html>',
    `<html lang="${escapeHtml(view.language)}">`,
    `<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><title>${escapeHtml(`${view.title} ${view.number}`)}</title><style>${STYLE}</style></head>`,
    '<body><main class="invoice">',
    `<header><div><h1>${escapeHtml(view.title)}</h1><p class="number">${escapeHtml(view.number)}</p></div>${list(view.dates, 'dates')}</header>`,
    parties(view),
    references,
    lines(view),
    summary(view),
    payment(view),
    notes(view),
    '</main></body>',
    '</html>',
  ]
    .filter((part) => part !== '')
    .join('\n')
    .concat('\n');
}

/** Renders an invoice as an HTML page for A4, with the UPN QR code the buyer pays with when it can have one. */
export function renderInvoiceHtml(invoice: Invoice, options: ViewOptions = {}): InvoiceHtml {
  const { view, problems } = invoiceView(invoice, options);
  return { html: viewHtml(view), problems };
}
