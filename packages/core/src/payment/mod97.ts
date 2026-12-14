/**
 * The remainder of a string of digits and letters under ISO 7064 MOD 97-10, with each letter read as
 * 10 (A) to 35 (Z), ignoring case. IBANs, RF references and LEIs are valid when it is 1. The caller
 * checks the characters first.
 */
export function mod97(text: string): number {
  let remainder = 0;
  for (const character of text) {
    // Letters add two digits to the running number, digits one.
    const value = Number.parseInt(character, 36);
    remainder = (remainder * (value < 10 ? 10 : 100) + value) % 97;
  }
  return remainder;
}
