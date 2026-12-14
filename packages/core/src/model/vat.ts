// Slovenian VAT rates under ZDDV-1, as the VAT-code guide states them
// (docs/sources/eslog-2-0-guidance/Pojasnilo-o-uporabi-davcnih-kod-v-eSLOG-2.0.pdf, December 2024):
// a supply in Slovenia with VAT category S is charged at one of these. This is the one table of
// VAT rates in sloval; update it, with its source, when the law changes.

export interface SlovenianVatRate {
  /** The rate in percent, as a model decimal string. */
  readonly rate: string;
  readonly name: { readonly en: string; readonly sl: string };
}

export const SLOVENIAN_VAT_RATES: readonly SlovenianVatRate[] = [
  { rate: '22', name: { en: 'general rate', sl: 'splošna stopnja' } },
  { rate: '9.5', name: { en: 'reduced rate', sl: 'nižja stopnja' } },
  { rate: '5', name: { en: 'special reduced rate', sl: 'posebna nižja stopnja' } },
];
