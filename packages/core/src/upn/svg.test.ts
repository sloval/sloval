import { describe, expect, it } from 'vitest';
import type { UpnQr } from '../model/upn-qr.ts';
import { upnQrSymbol } from './qr-code.ts';
import { readUpnQr } from './read.ts';
import { upnQrSvg } from './svg.ts';
import { createUpnQr } from './write.ts';

const parties = {
  payer: { name: 'Janez Novak', street: 'Dunajska 1', city: '1000 Ljubljana' },
  recipient: { name: 'Novo podjetje d.o.o.', street: 'Lepa cesta 15', city: '3698 Loški Potok' },
};

// The examples of the UPN QR standard v1.1 (Annex H, an RF reference) and of the ZBS reference rules
// v1.4 (Annex 1, an SI reference by model 12), with the purpose printed on their forms.
const EXAMPLES: Record<string, UpnQr> = {
  'annex-h-rf': {
    payer: parties.payer,
    amount: 8105,
    purposeCode: 'RENT',
    purpose: 'Plačilo najemnine 10/2016',
    deadline: '2016-11-15',
    recipient: { ...parties.recipient, iban: 'SI56051008010486080', reference: 'RF45SBO2010' },
  },
  'model-12-si': {
    payer: parties.payer,
    amount: 8105,
    purposeCode: 'RENT',
    purpose: 'Plačilo najemnine 10/2016',
    deadline: '2016-11-15',
    recipient: { ...parties.recipient, iban: 'SI56051008010486080', reference: 'SI129990000359896' },
  },
};

/** The dark modules an SVG's path draws, read back from its rectangles. */
function modulesOf(svg: string, size: number): boolean[][] {
  const modules = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  for (const match of svg.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    const [x, y, width] = [Number(match[1]) - 4, Number(match[2]) - 4, Number(match[3])];
    for (let offset = 0; offset < width; offset++) {
      const row = modules[y];
      if (row !== undefined) row[x + offset] = true;
    }
  }
  return modules;
}

describe('upnQrSvg', () => {
  it.each(Object.entries(EXAMPLES))('writes %s as a golden file, which reads back to the same fields', async (name, upn) => {
    const created = createUpnQr(upn);
    expect(created.problems).toEqual([]);
    const bytes = created.bytes ?? new Uint8Array();
    await expect(created.text).toMatchFileSnapshot(`../../../../fixtures/upn-qr/${name}.txt`);
    const svg = upnQrSvg(bytes);
    await expect(svg).toMatchFileSnapshot(`../../../../fixtures/upn-qr/${name}.svg`);
    expect(modulesOf(svg, 77)).toEqual(upnQrSymbol(bytes).modules);
    expect(readUpnQr(bytes)).toMatchObject({ upnQr: upn, valid: true });
  });

  it("is sized as the standard's QR space with its border: 85 modules of 0.42333 mm", () => {
    const svg = upnQrSvg(createUpnQr(EXAMPLES['annex-h-rf']).bytes ?? new Uint8Array());
    expect(svg).toContain('viewBox="0 0 85 85" width="35.98333mm" height="35.98333mm"');
  });
});
