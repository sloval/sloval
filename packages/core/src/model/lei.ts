import { mod97 } from '../payment/mod97.ts';

/**
 * Whether an identifier is a well-formed Legal Entity Identifier (ISO 17442): 18 letters or digits
 * followed by two check digits, valid under ISO 7064 MOD 97-10. ICD 0199 identifies LEIs.
 */
export function isLei(id: string): boolean {
  return /^[0-9A-Z]{18}[0-9]{2}$/.test(id) && mod97(id) === 1;
}
