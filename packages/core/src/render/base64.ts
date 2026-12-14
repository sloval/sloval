// Base64 decoding (RFC 4648), as core has neither atob nor Buffer.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const VALUES = new Map(Array.from({ length: ALPHABET.length }, (_, index) => [ALPHABET.charCodeAt(index), index]));

/** The bytes of a base64 text. Throws a RangeError for a character outside the alphabet. */
export function decodeBase64(text: string): Uint8Array {
  const data = text.replace(/=+$/, '');
  const bytes = new Uint8Array(Math.floor((data.length * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let length = 0;
  for (let index = 0; index < data.length; index++) {
    const value = VALUES.get(data.charCodeAt(index));
    if (value === undefined) throw new RangeError('Not base64.');
    buffer = ((buffer << 6) | value) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[length++] = (buffer >> bits) & 0xff;
    }
  }
  return bytes.subarray(0, length);
}
