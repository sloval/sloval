// e-SLOG keeps VAT exemption reasons (BT-120/121) once per document, while EN 16931 keeps them
// on a VAT breakdown. The writer and reader share these rules for tying them back together.

/** VAT categories whose breakdown carries an exemption reason. */
export const EXEMPT_CATEGORIES: ReadonlySet<string> = new Set(['E', 'AE', 'K', 'G', 'O']);

/**
 * VATEX codes that name exactly one VAT category: their names in the CEF VATEX code list match
 * the meanings required by EN 16931 rules BR-AE-10, BR-IC-10, BR-G-10 and BR-O-10. Other codes,
 * including all the exemption codes for category E, don't identify a breakdown.
 */
export const CATEGORY_OF_VATEX: ReadonlyMap<string, string> = new Map([
  ['VATEX-EU-AE', 'AE'],
  ['VATEX-EU-IC', 'K'],
  ['VATEX-EU-G', 'G'],
  ['VATEX-EU-O', 'O'],
]);
