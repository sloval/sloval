import { decimalCompare, parseDecimal, SLOVENIAN_VAT_RATES, type Decimal, type Invoice } from '@sloval/core';
import { rule, type Rule, type Violation } from '../en16931/engine.ts';
import type { View } from '../en16931/view.ts';
import { at } from '../en16931/rules/support.ts';

// Slovenian checks, beyond EN 16931. Each states its source: the VAT-code guide of the Nacionalni
// forum za e-račun, FURS and UJP (docs/sources/eslog-2-0-guidance/
// Pojasnilo-o-uporabi-davcnih-kod-v-eSLOG-2.0.pdf, December 2024), or what bizBox, the main e-SLOG
// exchange network, was seen to reject.

const GUIDE = 'Pojasnilo o uporabi davčnih kod v e-računih e-SLOG 2.0 (December 2024)';
const BIZBOX = "ZZI bizBox's e-SLOG 2.0 validator (v2.0.0 of December 2023), tested on 2026-10-18";
const RATES = SLOVENIAN_VAT_RATES.map((each) => parseDecimal(each.rate)).filter((rate) => rate !== undefined);

type InvoiceView = View<Invoice>;

/** A Slovenian seller, by the SI prefix of its VAT identifier: its supplies are charged Slovenian VAT. */
function slovenianSeller(invoice: InvoiceView): boolean {
  return invoice.get('seller').text('vatId')?.trim().toUpperCase().startsWith('SI') === true;
}

interface Rated {
  readonly category: string | undefined;
  readonly rate: Decimal | undefined;
  /** Where to report a problem with the rate. */
  readonly violation: Violation;
}

/** Each place a VAT category and rate are given: lines, document allowances and charges, and breakdowns. */
function rated(invoice: InvoiceView): Rated[] {
  return [
    ...invoice.items('lines').map((line) => {
      const vat = line.get('vat');
      return { category: vat.text('categoryCode')?.trim(), rate: vat.decimal('rate'), violation: at(vat, 'rate') };
    }),
    ...[...invoice.items('allowances'), ...invoice.items('charges')].map((item) => ({
      category: item.text('vatCategoryCode')?.trim(),
      rate: item.decimal('vatRate'),
      violation: at(item, 'vatRate'),
    })),
    ...invoice.items('vatBreakdown').map((breakdown) => ({
      category: breakdown.text('categoryCode')?.trim(),
      rate: breakdown.decimal('rate'),
      violation: at(breakdown, 'rate'),
    })),
  ];
}

/** The VAT categories of lines, document allowances and charges: what BR-S-2, BR-S-3 and BR-S-4 look at. */
function itemCategories(invoice: InvoiceView): (string | undefined)[] {
  return [
    ...invoice.items('lines').map((line) => line.get('vat').text('categoryCode')?.trim()),
    ...[...invoice.items('allowances'), ...invoice.items('charges')].map((item) => item.text('vatCategoryCode')?.trim()),
  ];
}

export const SLOVENIAN_RULES: readonly Rule[] = [
  rule(
    'SI-VAT-01',
    function* (invoice) {
      if (!slovenianSeller(invoice)) return;
      for (const { category, rate, violation } of rated(invoice)) {
        if (category === 'S' && rate !== undefined && !RATES.some((allowed) => decimalCompare(allowed, rate) === 0)) yield violation;
      }
    },
    {
      flag: 'fatal',
      text: `A supply by a seller with a Slovenian VAT identifier that is charged VAT at the standard rate (category S) uses one of the Slovenian rates: 22 %, 9.5 % or 5 %. Source: ${GUIDE}, code S.`,
    },
  ),
  rule(
    'SI-VAT-02',
    function* (invoice) {
      if (!slovenianSeller(invoice)) return;
      for (const { category, violation } of rated(invoice)) if (category === 'Z') yield violation;
    },
    {
      flag: 'fatal',
      text: `VAT category Z (rate 0 %) cannot be used for supplies in Slovenia, because ZDDV-1 has no 0 % rate; an exempt supply uses E with the exemption clause. Source: ${GUIDE}, code Z.`,
    },
  ),
  rule(
    'SI-VAT-03',
    (invoice) =>
      invoice
        .items('vatBreakdown')
        .filter((breakdown) => ['E', 'AE', 'K', 'G'].includes(breakdown.text('categoryCode')?.trim() ?? '') && !breakdown.has('exemptionReasonCode'))
        .map((breakdown) => at(breakdown, 'exemptionReasonCode')),
    {
      flag: 'information',
      text: `For VAT categories E, AE, K and G, the guidance recommends giving the VATEX code of the exemption (BT-121) besides the clause. Source: ${GUIDE}, codes E, AE, K and G.`,
    },
  ),
  // bizBox reported BR-S-2 and BR-S-4 for an invoice whose seller gave only BT-31, and for one that gave
  // only BT-32, and accepted it with both. With a tax representative (BT-63) it wasn't tried, so that is
  // left alone. UBL is left out, as it doesn't pass bizBox's e-SLOG validator; model data may be written
  // as e-SLOG.
  rule(
    'SI-BIZBOX-01',
    function* (invoice, context) {
      if (context.syntax === 'ubl' || invoice.get('taxRepresentative').has('vatId') || !itemCategories(invoice).includes('S')) return;
      const seller = invoice.get('seller');
      const [vatId, taxRegistrationId] = [seller.has('vatId'), seller.has('taxRegistrationId')];
      if (vatId && !taxRegistrationId) yield at(seller, 'taxRegistrationId');
      if (taxRegistrationId && !vatId) yield at(seller, 'vatId');
    },
    {
      flag: 'warning',
      text: `bizBox rejects an invoice with standard rated supplies (category S) under BR-S-2, BR-S-3 and BR-S-4 unless the seller gives both its VAT identifier (BT-31) and its tax registration identifier (BT-32), where EN 16931 accepts either. Not tried with a tax representative (BT-63). Source: ${BIZBOX}.`,
    },
  ),
];
