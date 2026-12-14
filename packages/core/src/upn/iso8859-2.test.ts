import { describe, expect, it } from 'vitest';
import { decodeIso88592, encodeIso88592, firstUnencodable } from './iso8859-2.ts';

const used = Array.from({ length: 256 }, (_, byte) => byte).filter((byte) => (byte >= 0x20 && byte < 0x7f) || byte >= 0xa0);

describe('ISO 8859-2', () => {
  it("matches the platform's decoder for every byte the standard uses", () => {
    const bytes = Uint8Array.from(used);
    expect(decodeIso88592(bytes)).toBe(new TextDecoder('iso-8859-2').decode(bytes));
    expect(encodeIso88592(decodeIso88592(bytes))).toEqual(bytes);
  });

  it('keeps the Slovene letters and LF', () => {
    const text = 'Plačilo čšž ČŠŽ đ ć\n';
    expect(decodeIso88592(encodeIso88592(text) ?? new Uint8Array())).toBe(text);
    expect(encodeIso88592('č')).toEqual(Uint8Array.from([0xe8]));
  });

  it('has no byte for characters outside the set, nor for the unused control bytes', () => {
    expect(encodeIso88592('€')).toBeUndefined();
    expect(firstUnencodable('Plačilo € 10')).toBe('€');
    expect(firstUnencodable('\tx')).toBe('\t');
    expect(firstUnencodable('Plačilo 10')).toBeUndefined();
    expect(decodeIso88592(Uint8Array.from([0x41, 0x09, 0x85, 0x7f]))).toBe('A���');
  });
});
