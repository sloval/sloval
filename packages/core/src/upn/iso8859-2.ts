// ISO/IEC 8859-2, the character set of the UPN QR code (standard v1.1, §5.1 d). The standard's table has
// ASCII at 0x20–0x7E and these characters at 0xA0–0xFF, in order; 0x00–0x1F, 0x7F and 0x80–0x9F are
// not used. A test compares this with the platform's ISO 8859-2 decoder.
const UPPER_HALF =
  '\u00a0\u0104\u02d8\u0141\u00a4\u013d\u015a\u00a7\u00a8\u0160\u015e\u0164\u0179\u00ad\u017d\u017b' +
  '\u00b0\u0105\u02db\u0142\u00b4\u013e\u015b\u02c7\u00b8\u0161\u015f\u0165\u017a\u02dd\u017e\u017c' +
  '\u0154\u00c1\u00c2\u0102\u00c4\u0139\u0106\u00c7\u010c\u00c9\u0118\u00cb\u011a\u00cd\u00ce\u010e' +
  '\u0110\u0143\u0147\u00d3\u00d4\u0150\u00d6\u00d7\u0158\u016e\u00da\u0170\u00dc\u00dd\u0162\u00df' +
  '\u0155\u00e1\u00e2\u0103\u00e4\u013a\u0107\u00e7\u010d\u00e9\u0119\u00eb\u011b\u00ed\u00ee\u010f' +
  '\u0111\u0144\u0148\u00f3\u00f4\u0151\u00f6\u00f7\u0159\u016f\u00fa\u0171\u00fc\u00fd\u0163\u02d9';

const ENCODE = new Map<string, number>([
  ...Array.from({ length: 0x7f - 0x20 }, (_, index): [string, number] => [String.fromCharCode(0x20 + index), 0x20 + index]),
  ...Array.from({ length: 0x60 }, (_, index): [string, number] => [UPPER_HALF.charAt(index), 0xa0 + index]),
]);

/** The first character of the text that the UPN QR character set doesn't have, if any. */
export function firstUnencodable(text: string): string | undefined {
  for (const character of text) if (!ENCODE.has(character)) return character;
  return undefined;
}

/** The text as ISO 8859-2 bytes, where LF is kept as the field separator; undefined if a character has no byte. */
export function encodeIso88592(text: string): Uint8Array | undefined {
  const bytes: number[] = [];
  for (const character of text) {
    const byte = character === '\n' ? 0x0a : ENCODE.get(character);
    if (byte === undefined) return undefined;
    bytes.push(byte);
  }
  return Uint8Array.from(bytes);
}

/** Decodes ISO 8859-2 bytes. A byte the standard doesn't use, other than LF, becomes U+FFFD. */
export function decodeIso88592(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) {
    if (byte === 0x0a || (byte >= 0x20 && byte < 0x7f)) text += String.fromCharCode(byte);
    else if (byte >= 0xa0) text += UPPER_HALF.charAt(byte - 0xa0);
    else text += '\ufffd';
  }
  return text;
}
