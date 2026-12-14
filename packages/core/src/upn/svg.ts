import { upnQrSymbol, type QrSymbol } from './qr-code.ts';

// The UPN QR code as SVG, at the print size of the standard v1.1 (§5.1 e–g): modules of 0.42333 mm
// and a light border of four modules, 35.98333 mm in all. The module is 10 dots at the minimum print
// resolution of 600 DPI (§5.1 h), 25.4/60 mm, which gives the standard's sizes exactly.

const QUIET_ZONE = 4;
const MODULE_MM = 25.4 / 60;

/** One path of the dark modules, a rectangle for each horizontal run. */
function darkPath(symbol: QrSymbol): string {
  const parts: string[] = [];
  for (const [y, row] of symbol.modules.entries()) {
    for (let x = 0; x < row.length; x++) {
      if (row[x] !== true) continue;
      const start = x;
      while (row[x + 1] === true) x++;
      parts.push(`M${String(start + QUIET_ZONE)} ${String(y + QUIET_ZONE)}h${String(x - start + 1)}v1h-${String(x - start + 1)}z`);
    }
  }
  return parts.join('');
}

/** An SVG image of a QR code symbol, with its quiet zone, sized for print. */
export function qrSvg(symbol: QrSymbol): string {
  const side = symbol.size + 2 * QUIET_ZONE;
  const millimetres = (side * MODULE_MM).toFixed(5);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(side)} ${String(side)}" width="${millimetres}mm" height="${millimetres}mm" shape-rendering="crispEdges" role="img" aria-label="UPN QR">`,
    `<rect width="${String(side)}" height="${String(side)}" fill="#fff"/>`,
    `<path fill="#000" d="${darkPath(symbol)}"/>`,
    '</svg>',
    '',
  ].join('\n');
}

/** The SVG image of the UPN QR code holding these bytes, from createUpnQr. */
export function upnQrSvg(bytes: Uint8Array): string {
  return qrSvg(upnQrSymbol(bytes));
}
