// Which invoice type codes (BT-3, UNTDID 1001) are credit notes in EN 16931: those the CEN Schematron's
// BR-CL-01 allows for a UBL CreditNote (docs/sources/peppol-bis-3/…/rules/sch/CEN-EN16931-UBL.sch). A
// test holds this copy to the Schematron. Peppol allows fewer; the UBL writer has its own list.
export const CREDIT_NOTE_TYPE_CODES: ReadonlySet<string> = new Set(['81', '83', '261', '262', '296', '308', '381', '396', '420', '458', '502', '503', '532']);
