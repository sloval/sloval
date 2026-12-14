import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { Invoice } from '../model/invoice.ts';
import type { PaymentProblem } from '../payment/problems.ts';
import type { QrSymbol } from '../upn/qr-code.ts';
import { decodeBase64 } from './base64.ts';
import { NOTO_SANS_BOLD, NOTO_SANS_REGULAR } from './fonts.generated.ts';
import { invoiceView, type Field, type InvoiceView, type ViewOptions } from './view.ts';

// Renders an invoice as a PDF on A4, laid out like the HTML page from the same display model. It
// embeds Noto Sans (a subset of the characters used), so every letter looks the same in every viewer;
// a character the font lacks is drawn as »?« and reported. The UPN QR code is drawn as one vector path
// at the standard's print size: 25.4/60 mm a module, with a border of four. The document is the same
// for the same invoice: it carries no creation date.
//
// Everything is laid out as rows, each at most a line high. A block that fits on a page moves to the
// next page whole; a taller one flows on, row by row, so nothing is ever drawn below the page. Text is
// measured by the widths of its characters, so wrapping takes time in proportion to the text, however
// long its words: the text is the invoice's, and untrusted.

export interface InvoicePdf {
  readonly pdf: Uint8Array;
  /** Why the invoice has no UPN QR code, characters the font lacks, and the like. Text from the invoice goes only in `value`. */
  readonly problems: readonly PaymentProblem[];
}

const MM = 72 / 25.4;
const PAGE = { width: 210 * MM, height: 297 * MM };
const MARGIN = { top: 15 * MM, right: 15 * MM, bottom: 18 * MM, left: 15 * MM };
const WIDTH = PAGE.width - MARGIN.left - MARGIN.right;
const BOTTOM = PAGE.height - MARGIN.bottom;
const USABLE = BOTTOM - MARGIN.top;
const SIZE = { body: 9, small: 7.8, heading: 7.8, title: 20, number: 12, strong: 10.5, footer: 7.5 };
const LEADING = 1.35;
const INK = rgb(0.067, 0.067, 0.067);
const MUTED = rgb(0.333, 0.333, 0.333);
const RULE = rgb(0.8, 0.8, 0.8);
const GAP = 4 * MM;
const COLUMN_GAP = 10 * MM;
const MODULE = 25.4 / 60;
const QUIET_ZONE = 4;
// Subset fonts are named with a tag of six capitals and »+« (ISO 32000-1, §9.6.4).
const FONT_NAMES = { regular: 'SLOVAA+NotoSans-Regular', bold: 'SLOVAB+NotoSans-Bold' };
// Bidirectional embeddings, overrides and isolates, which the HTML drops too.
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g;

let fontBytes: { regular: Uint8Array; bold: Uint8Array } | undefined;

function fonts(): { regular: Uint8Array; bold: Uint8Array } {
  fontBytes ??= { regular: decodeBase64(NOTO_SANS_REGULAR), bold: decodeBase64(NOTO_SANS_BOLD) };
  return fontBytes;
}

interface Style {
  bold?: boolean;
  size?: number;
  muted?: boolean;
}

/** One line of a block: its height, and how to draw it with its top at `top`, in a column starting at `x`. */
interface Row {
  readonly height: number;
  draw(x: number, top: number): void;
}

const heightOf = (rows: readonly Row[]) => rows.reduce((sum, row) => sum + row.height, 0);
const gap = (height: number): Row => ({
  height,
  draw: () => undefined,
});

/** Places text on pages from the top down, starting a new page when the next row doesn't fit. */
class Writer {
  readonly pages: PDFPage[] = [];
  /** The characters the font lacks, which were drawn as »?«. */
  readonly missing = new Set<number>();
  /** The distance from the top of the page. */
  y = MARGIN.top;
  private page: PDFPage;
  private readonly document: PDFDocument;
  private readonly regular: PDFFont;
  private readonly bold: PDFFont;
  private readonly supported: ReadonlySet<number>;
  private readonly widths = new Map<string, number>();
  private readonly trace: string[] | undefined;

  constructor(document: PDFDocument, regular: PDFFont, bold: PDFFont, supported: ReadonlySet<number>, trace?: string[]) {
    this.trace = trace;
    this.document = document;
    this.regular = regular;
    this.bold = bold;
    this.supported = supported;
    this.page = this.addPage();
  }

  private addPage(): PDFPage {
    const page = this.document.addPage([PAGE.width, PAGE.height]);
    this.pages.push(page);
    return page;
  }

  newPage(): void {
    this.page = this.addPage();
    this.y = MARGIN.top;
  }

  /** Whether `height` fits below on this page. */
  fits(height: number): boolean {
    return this.y + height <= BOTTOM;
  }

  /** Starts a new page unless `height` fits below, or the page is still empty. */
  ensure(height: number): void {
    if (!this.fits(height) && this.y > MARGIN.top) this.newPage();
  }

  font(style: Style): PDFFont {
    return style.bold === true ? this.bold : this.regular;
  }

  lineHeight(style: Style = {}): number {
    return (style.size ?? SIZE.body) * LEADING;
  }

  /**
   * The text as the font can draw it: line breaks as LF, tabs as spaces, bidirectional controls
   * dropped, and each character the font lacks as »?«.
   */
  clean(text: string): string {
    let result = '';
    for (const character of text.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(BIDI_CONTROLS, '')) {
      const code = character.codePointAt(0) ?? 0;
      if (character === '\n' || this.supported.has(code)) result += character;
      else {
        this.missing.add(code);
        result += '?';
      }
    }
    return result;
  }

  /** The width of one character, measured once per font and size. */
  private characterWidth(character: string, style: Style): number {
    const key = `${style.bold === true ? 'b' : 'r'}${String(style.size ?? SIZE.body)}:${character}`;
    let width = this.widths.get(key);
    if (width === undefined) {
      width = this.font(style).widthOfTextAtSize(character, style.size ?? SIZE.body);
      this.widths.set(key, width);
    }
    return width;
  }

  /** The width of cleaned text: the sum of its characters' widths. */
  width(text: string, style: Style = {}): number {
    let width = 0;
    for (const character of text) width += this.characterWidth(character, style);
    return width;
  }

  /**
   * The lines of a text wrapped to a width, keeping its line breaks. A word wider than the width is
   * broken, unless `breakWords` is false: then it keeps a line of its own, as a number must.
   */
  wrap(text: string, width: number, style: Style = {}, breakWords = true): string[] {
    const space = this.width(' ', style);
    const lines: string[] = [];
    for (const paragraph of this.clean(text).split('\n')) {
      let line = '';
      let lineWidth = 0;
      for (const word of paragraph.split(/ +/)) {
        const wordWidth = this.width(word, style);
        if (line === '' && wordWidth <= width) {
          line = word;
          lineWidth = wordWidth;
          continue;
        }
        if (line !== '' && lineWidth + space + wordWidth <= width) {
          line += ` ${word}`;
          lineWidth += space + wordWidth;
          continue;
        }
        if (line !== '') lines.push(line);
        if (!breakWords) {
          line = word;
          lineWidth = wordWidth;
          continue;
        }
        // The word starts a line, and is broken wherever it reaches the width.
        line = '';
        lineWidth = 0;
        for (const character of word) {
          const characterWidth = this.characterWidth(character, style);
          if (line !== '' && lineWidth + characterWidth > width) {
            lines.push(line);
            line = '';
            lineWidth = 0;
          }
          line += character;
          lineWidth += characterWidth;
        }
      }
      lines.push(line);
    }
    return lines;
  }

  /** One line of text, cut short with »…« when it is wider than `width`. */
  fit(text: string, width: number, style: Style = {}): string {
    const line = this.clean(text).replace(/\n/g, ' ');
    if (this.width(line, style) <= width) return line;
    let result = '';
    let used = this.width('…', style);
    for (const character of line) {
      used += this.characterWidth(character, style);
      if (used > width) break;
      result += character;
    }
    return `${result}…`;
  }

  /** Draws one line of cleaned text with its top at `top`, aligned left of `x` or right of it. */
  text(text: string, x: number, top: number, style: Style = {}, align: 'left' | 'right' = 'left'): void {
    this.trace?.push(text);
    const size = style.size ?? SIZE.body;
    const left = align === 'right' ? x - this.width(text, style) : x;
    this.page.drawText(text, { x: left, y: PAGE.height - top - size * 1.05, size, font: this.font(style), color: style.muted === true ? MUTED : INK });
  }

  rule(top: number, x: number, width: number, thickness: number, color = INK): void {
    this.page.drawLine({ start: { x, y: PAGE.height - top }, end: { x: x + width, y: PAGE.height - top }, thickness, color });
  }

  /**
   * Draws a QR code with its quiet zone, its top left corner at (x, top): one path of the dark
   * modules' runs, in module units, so no seams show between them.
   */
  qr(symbol: QrSymbol, x: number, top: number): void {
    const parts: string[] = [];
    for (const [row, modules] of symbol.modules.entries()) {
      for (let column = 0; column < modules.length; column++) {
        if (modules[column] !== true) continue;
        const start = column;
        while (modules[column + 1] === true) column++;
        parts.push(`M${String(QUIET_ZONE + start)} ${String(QUIET_ZONE + row)}h${String(column - start + 1)}v1h-${String(column - start + 1)}z`);
      }
    }
    this.page.drawSvgPath(parts.join(''), { x, y: PAGE.height - top, scale: MODULE * MM, color: rgb(0, 0, 0), borderWidth: 0 });
  }

  /** Draws rows one below the other in a column at `x`: on this page or the next when they fit on one, flowing on otherwise. */
  place(rows: readonly Row[], x: number): void {
    this.ensure(heightOf(rows));
    for (const row of rows) {
      this.ensure(row.height);
      row.draw(x, this.y);
      this.y += row.height;
    }
  }

  /**
   * Draws columns side by side from the same top when the tallest fits on a page, and otherwise one
   * after the other, each flowing on, so none runs off a page.
   */
  columns(columns: readonly { x: number; rows: readonly Row[] }[]): void {
    const height = Math.max(0, ...columns.map((column) => heightOf(column.rows)));
    if (height > USABLE) {
      for (const column of columns) this.place(column.rows, column.x);
      return;
    }
    this.ensure(height);
    const top = this.y;
    for (const column of columns) {
      let y = top;
      for (const row of column.rows) {
        row.draw(column.x, y);
        y += row.height;
      }
    }
    this.y = top + height;
  }
}

const HEADING: Style = { bold: true, size: SIZE.heading, muted: true };

function headingRows(writer: Writer, text: string, width = WIDTH): Row[] {
  const line = writer.fit(text.toUpperCase(), width, HEADING);
  return [
    {
      height: writer.lineHeight(HEADING) + 0.8 * MM,
      draw: (x, top) => {
        writer.text(line, x, top, HEADING);
      },
    },
  ];
}

/** Text in a column `width` wide, one row a line, aligned left or right within the column. */
function textRows(writer: Writer, texts: readonly string[], width: number, style: Style = {}, align: 'left' | 'right' = 'left'): Row[] {
  return texts
    .flatMap((text) => writer.wrap(text, width, style))
    .map((line) => ({
      height: writer.lineHeight(style),
      draw: (x: number, top: number) => {
        writer.text(line, align === 'right' ? x + width : x, top, style, align);
      },
    }));
}

/**
 * A number in a column `width` wide, such as an amount with its currency. It is never cut or split
 * inside: it wraps only between its words (»123.456.789,01« and »EUR«), and a word still wider than
 * the column is set smaller until it fits.
 */
function numberRows(writer: Writer, text: string, width: number, style: Style = {}, align: 'left' | 'right' = 'right'): Row[] {
  const size = style.size ?? SIZE.body;
  return writer.wrap(text.replace(/\u00A0/g, ' '), width, style, false).map((line) => {
    const lineWidth = writer.width(line, style);
    const fitted: Style = lineWidth > width ? { ...style, size: Math.max(4, (size * width) / lineWidth) } : style;
    // A number set smaller moves down, so its baseline stays on the row's.
    const drop = (size - (fitted.size ?? size)) * 1.05;
    return {
      height: writer.lineHeight(style),
      draw: (x: number, top: number) => {
        writer.text(line, align === 'right' ? x + width : x, top + drop, fitted, align);
      },
    };
  });
}

/** Labels and values in two columns; the values wrap. */
function fieldRows(writer: Writer, fields: readonly Field[], width: number, style: Style = {}): Row[] {
  const labelStyle = { ...style, muted: true };
  const labelWidth = Math.min(Math.max(0, ...fields.map(({ label }) => writer.width(writer.clean(label), labelStyle))), width * 0.45);
  const valueWidth = width - labelWidth - GAP;
  return fields.flatMap(({ label, value }) => {
    const labels = writer.wrap(label, labelWidth, labelStyle);
    const values = writer.wrap(value, valueWidth, style);
    return Array.from({ length: Math.max(labels.length, values.length) }, (_, index) => ({
      height: writer.lineHeight(style),
      draw: (x: number, top: number) => {
        const labelLine = labels[index];
        const valueLine = values[index];
        if (labelLine !== undefined) writer.text(labelLine, x, top, labelStyle);
        if (valueLine !== undefined) writer.text(valueLine, x + labelWidth + GAP, top, style);
      },
    }));
  });
}

interface Cell {
  width: number;
  rows: Row[];
}

/**
 * Draws a table row of cells side by side with padding and a rule below. A row that doesn't fit on
 * this page but would on the next moves there; a row taller than a page continues on the next pages,
 * each cell where it stopped. `head` draws the table's header on each new page.
 */
function tableRow(writer: Writer, left: number, cells: readonly Cell[], pad: number, head: () => void, rule: { thickness: number; color: typeof INK }): void {
  const total = Math.max(...cells.map((cell) => heightOf(cell.rows))) + 2 * pad;
  if (total <= USABLE && !writer.fits(total)) {
    writer.newPage();
    head();
  }
  const pending = cells.map((cell) => [...cell.rows]);
  const width = cells.reduce((sum, cell) => sum + cell.width, 0);
  for (;;) {
    if (!writer.fits(2 * pad + writer.lineHeight())) {
      writer.newPage();
      head();
    }
    const available = BOTTOM - writer.y - 2 * pad;
    let used = 0;
    let x = left;
    pending.forEach((rows, index) => {
      let height = 0;
      for (let row = rows[0]; row !== undefined && (height === 0 || height + row.height <= available); row = rows[0]) {
        row.draw(x + pad, writer.y + pad + height);
        height += row.height;
        rows.shift();
      }
      used = Math.max(used, height);
      x += cells[index]?.width ?? 0;
    });
    writer.rule(writer.y + used + 2 * pad, left, width, rule.thickness, rule.color);
    writer.y += used + 2 * pad;
    if (pending.every((rows) => rows.length === 0)) return;
    writer.newPage();
    head();
  }
}

/** A column's width: as wide as its heading and widest value, within limits in mm. A value wider than the limit wraps. */
function columnWidth(writer: Writer, heading: string, values: readonly string[], pad: number, [min, max]: [number, number]): number {
  const widest = Math.max(writer.width(writer.clean(heading), { bold: true }), ...values.map((value) => writer.width(writer.clean(value))));
  // A point of slack, so a column sized to its heading never cuts it for rounding.
  return Math.min(Math.max(widest + 2 * pad + 1, min * MM), max * MM);
}

function header(writer: Writer, view: InvoiceView): void {
  const datesWidth = 75 * MM;
  const leftWidth = WIDTH - datesWidth - COLUMN_GAP;
  writer.columns([
    { x: MARGIN.left, rows: [...textRows(writer, [view.title], leftWidth, { bold: true, size: SIZE.title }), ...textRows(writer, [view.number], leftWidth, { size: SIZE.number })] },
    { x: PAGE.width - MARGIN.right - datesWidth, rows: [gap(1 * MM), ...fieldRows(writer, view.dates, datesWidth)] },
  ]);
  writer.y += 8 * MM;
}

function parties(writer: Writer, view: InvoiceView): void {
  const width = (WIDTH - COLUMN_GAP) / 2;
  for (let index = 0; index < view.parties.length; index += 2) {
    writer.columns(
      view.parties.slice(index, index + 2).map((party, column) => ({
        x: MARGIN.left + column * (width + COLUMN_GAP),
        rows: [
          ...headingRows(writer, party.role, width),
          ...textRows(writer, party.name === '' ? [] : [party.name], width, { bold: true }),
          ...textRows(writer, party.address, width),
          gap(1.2 * MM),
          ...fieldRows(writer, party.fields, width),
        ],
      })),
    );
    writer.y += 6 * MM;
  }
}

function lineTable(writer: Writer, view: InvoiceView): void {
  const { columns } = view;
  const pad = 1.5 * MM;
  const width = (key: Exclude<keyof typeof columns, 'item'>, limits: [number, number]) =>
    columnWidth(writer, columns[key], view.lines.map((line) => line[key === 'lineId' ? 'id' : key]), pad, limits);
  // The number, quantity, unit, price, VAT and amount columns are as wide as they need; the item takes the rest.
  const widths = { lineId: width('lineId', [7, 16]), quantity: width('quantity', [12, 30]), unit: width('unit', [10, 22]), price: width('price', [16, 40]), vat: width('vat', [12, 24]), amount: width('amount', [20, 40]) };
  const cells: { key: keyof typeof columns; width: number; align: 'left' | 'right' }[] = [
    { key: 'lineId', width: widths.lineId, align: 'left' },
    { key: 'item', width: WIDTH - Object.values(widths).reduce((sum, value) => sum + value, 0), align: 'left' },
    { key: 'quantity', width: widths.quantity, align: 'right' },
    { key: 'unit', width: widths.unit, align: 'left' },
    { key: 'price', width: widths.price, align: 'right' },
    { key: 'vat', width: widths.vat, align: 'right' },
    { key: 'amount', width: widths.amount, align: 'right' },
  ];
  const head: Style = { bold: true, muted: true };
  const headHeight = writer.lineHeight(head) + 2 * pad;
  const drawHead = () => {
    let x = MARGIN.left;
    for (const cell of cells) {
      const text = writer.fit(columns[cell.key], cell.width - 2 * pad, head);
      writer.text(text, cell.align === 'right' ? x + cell.width - pad : x + pad, writer.y + pad, head, cell.align);
      x += cell.width;
    }
    writer.rule(writer.y + headHeight, MARGIN.left, WIDTH, 0.4 * MM);
    writer.y += headHeight;
  };
  const title = headingRows(writer, view.text.lines);
  writer.ensure(heightOf(title) + headHeight + 3 * writer.lineHeight());
  writer.place(title, MARGIN.left);
  drawHead();
  for (const line of view.lines) {
    const values: Record<keyof typeof columns, string> = { lineId: line.id, item: line.name, quantity: line.quantity, unit: line.unit, price: line.price, vat: line.vat, amount: line.amount };
    const row = cells.map((cell) => ({
      width: cell.width,
      rows:
        cell.key === 'item'
          ? [...textRows(writer, [line.name], cell.width - 2 * pad), ...textRows(writer, line.details, cell.width - 2 * pad, { size: SIZE.small, muted: true })]
          : cell.align === 'right'
            ? numberRows(writer, values[cell.key], cell.width - 2 * pad)
            : textRows(writer, [values[cell.key]], cell.width - 2 * pad),
    }));
    tableRow(writer, MARGIN.left, row, pad, drawHead, { thickness: 0.2 * MM, color: RULE });
  }
  writer.y += 6 * MM;
}

function summary(writer: Writer, view: InvoiceView): void {
  const totalsWidth = 75 * MM;
  const vatWidth = WIDTH - totalsWidth - COLUMN_GAP;
  const pad = 1.2 * MM;
  const { vatColumns } = view;
  // The number columns are as wide as their contents, but the category keeps at least 25 mm: when
  // they would leave it less, the two amount columns narrow alike, and their values wrap between the
  // amount and the currency, or are set smaller. The rate's values are short, so it keeps its width.
  const rate = columnWidth(writer, vatColumns.rate, view.vat.map((row) => row.rate), pad, [12, 24]);
  const amounts = [
    columnWidth(writer, vatColumns.taxable, view.vat.map((row) => row.taxable), pad, [18, 60]),
    columnWidth(writer, vatColumns.tax, view.vat.map((row) => row.tax), pad, [16, 60]),
  ];
  const room = vatWidth - 25 * MM - rate;
  const amountsWidth = amounts.reduce((sum, width) => sum + width, 0);
  const numbers = [rate, ...(amountsWidth <= room ? amounts : amounts.map((width) => (width * room) / amountsWidth))];
  const category = vatWidth - numbers.reduce((sum, width) => sum + width, 0);
  const head: Style = { bold: true, muted: true };
  const headHeight = writer.lineHeight(head) + 2 * pad;
  const vatTitle = headingRows(writer, view.text.vatBreakdown, vatWidth);
  const drawHead = () => {
    const texts = [vatColumns.category, vatColumns.rate, vatColumns.taxable, vatColumns.tax];
    let x = MARGIN.left;
    texts.forEach((text, index) => {
      const width = index === 0 ? category : (numbers[index - 1] ?? 0);
      const line = writer.fit(text, width - 2 * pad, head);
      writer.text(line, index === 0 ? x + pad : x + width - pad, writer.y + pad, head, index === 0 ? 'left' : 'right');
      x += width;
    });
    writer.rule(writer.y + headHeight, MARGIN.left, vatWidth, 0.4 * MM);
    writer.y += headHeight;
  };
  const vatRows = view.vat.map((row): Cell[] => [
    {
      width: category,
      rows: [
        ...textRows(writer, [row.category], category - 2 * pad),
        ...textRows(writer, row.exemption === undefined ? [] : [row.exemption], category - 2 * pad, { size: SIZE.small, muted: true }),
      ],
    },
    ...[row.rate, row.taxable, row.tax].map((value, index) => {
      const width = numbers[index] ?? 0;
      return { width, rows: numberRows(writer, value, width - 2 * pad) };
    }),
  ]);
  const vatHeight = heightOf(vatTitle) + headHeight + vatRows.reduce((sum, cells) => sum + Math.max(...cells.map((cell) => heightOf(cell.rows))) + 2 * pad, 0);

  // The values take what their widest needs, from 34 mm up to all but 25 mm of the totals' width.
  const widestValue = Math.max(0, ...view.totals.map((total) => writer.width(writer.clean(total.value), total.strong === true ? { bold: true, size: SIZE.strong } : {})));
  const valueWidth = Math.min(Math.max(widestValue + 1, 34 * MM), totalsWidth - 25 * MM);
  const totalRows = view.totals.flatMap((total): Row[] => {
    const style: Style = total.strong === true ? { bold: true, size: SIZE.strong } : {};
    const labels = writer.wrap(total.label, totalsWidth - valueWidth - GAP, style);
    const values = numberRows(writer, total.value, valueWidth, style);
    const rows: Row[] = Array.from({ length: Math.max(labels.length, values.length) }, (_, index) => ({
      height: writer.lineHeight(style),
      draw: (x: number, top: number) => {
        const label = labels[index];
        if (label !== undefined) writer.text(label, x, top, style);
        values[index]?.draw(x + totalsWidth - valueWidth, top);
      },
    }));
    if (total.strong === true) {
      rows.unshift({
        height: 1.8 * MM,
        draw: (x, top) => {
          writer.rule(top + 0.6 * MM, x, totalsWidth, 0.4 * MM);
        },
      });
    }
    return [...rows, gap(1.2 * MM)];
  });

  const totalsX = PAGE.width - MARGIN.right - totalsWidth;
  const drawVat = () => {
    writer.place(vatTitle, MARGIN.left);
    writer.ensure(headHeight + writer.lineHeight());
    drawHead();
    for (const cells of vatRows) tableRow(writer, MARGIN.left, cells, pad, drawHead, { thickness: 0.2 * MM, color: RULE });
  };
  const height = Math.max(vatHeight, heightOf(totalRows));
  if (height <= USABLE) {
    // Side by side: the VAT breakdown on the left, the totals on the right.
    writer.ensure(height);
    const top = writer.y;
    drawVat();
    const vatBottom = writer.y;
    writer.y = top;
    writer.place(totalRows, totalsX);
    writer.y = Math.max(vatBottom, writer.y);
  } else {
    drawVat();
    writer.y += 4 * MM;
    writer.place(totalRows, totalsX);
  }
  writer.y += 6 * MM;
}

function payment(writer: Writer, view: InvoiceView): void {
  if (view.payment.length === 0 && view.upnQr === undefined) return;
  const qrWidth = view.upnQr === undefined ? 0 : (view.upnQr.symbol.size + 2 * QUIET_ZONE) * MODULE * MM;
  const detailsWidth = WIDTH - (qrWidth === 0 ? 0 : qrWidth + COLUMN_GAP);
  const details = [...headingRows(writer, view.text.payment, detailsWidth), ...fieldRows(writer, view.payment, detailsWidth)];
  const qrRows: Row[] = [];
  if (view.upnQr !== undefined) {
    const { symbol } = view.upnQr;
    const caption: Style = { size: SIZE.small, muted: true };
    const captionLine = writer.fit(view.upnQr.caption, qrWidth, caption);
    qrRows.push({
      height: qrWidth,
      draw: (x, top) => {
        writer.qr(symbol, x, top);
      },
    });
    qrRows.push({
      height: writer.lineHeight(caption),
      draw: (x, top) => {
        writer.text(captionLine, x + (qrWidth + writer.width(captionLine, caption)) / 2, top, caption, 'right');
      },
    });
  }
  writer.columns([{ x: MARGIN.left, rows: details }, ...(qrRows.length === 0 ? [] : [{ x: PAGE.width - MARGIN.right - qrWidth, rows: qrRows }])]);
  writer.y += 6 * MM;
}

function notes(writer: Writer, view: InvoiceView): void {
  if (view.notes.length === 0) return;
  const title = headingRows(writer, view.text.notes);
  writer.ensure(heightOf(title) + writer.lineHeight());
  writer.place(title, MARGIN.left);
  for (const note of view.notes) writer.place([...textRows(writer, [note], WIDTH), gap(1.5 * MM)], MARGIN.left);
}

function footers(writer: Writer, view: InvoiceView): void {
  const style: Style = { size: SIZE.footer, muted: true };
  const y = PAGE.height - BOTTOM - 6 * MM - SIZE.footer * 1.05;
  writer.pages.forEach((page, index) => {
    const pageText = writer.fit(`${view.text.page} ${String(index + 1)} ${view.text.of} ${String(writer.pages.length)}`, WIDTH / 2, style);
    const pageWidth = writer.width(pageText, style);
    const document = writer.fit(`${view.title} ${view.number}`, WIDTH - pageWidth - COLUMN_GAP, style);
    const font = writer.font(style);
    page.drawText(document, { x: MARGIN.left, y, size: SIZE.footer, font, color: MUTED });
    page.drawText(pageText, { x: PAGE.width - MARGIN.right - pageWidth, y, size: SIZE.footer, font, color: MUTED });
  });
}

/**
 * The PDF of an invoice's display model, and the characters the font lacks. `trace`, for tests,
 * collects each line of text drawn, as the PDF stores text as glyph numbers that tests can't read.
 */
export async function viewPdf(view: InvoiceView, trace?: string[]): Promise<{ pdf: Uint8Array; missing: number[] }> {
  const document = await PDFDocument.create({ updateMetadata: false });
  document.registerFontkit(fontkit);
  const { regular: regularBytes, bold: boldBytes } = fonts();
  const regular = await document.embedFont(regularBytes, { subset: true, customName: FONT_NAMES.regular });
  const bold = await document.embedFont(boldBytes, { subset: true, customName: FONT_NAMES.bold });
  const boldCharacters = new Set(bold.getCharacterSet());
  const supported = new Set(regular.getCharacterSet().filter((code) => boldCharacters.has(code)));
  const writer = new Writer(document, regular, bold, supported, trace);
  document.setTitle(writer.fit(`${view.title} ${view.number}`, Number.POSITIVE_INFINITY));
  document.setLanguage(view.language);

  header(writer, view);
  parties(writer, view);
  if (view.references.length > 0) {
    writer.place(fieldRows(writer, view.references, WIDTH), MARGIN.left);
    writer.y += 6 * MM;
  }
  lineTable(writer, view);
  summary(writer, view);
  payment(writer, view);
  notes(writer, view);
  footers(writer, view);
  return { pdf: await document.save(), missing: [...writer.missing].sort((a, b) => a - b) };
}

/** Renders an invoice as a PDF on A4, with the UPN QR code the buyer pays with when it can have one. */
export async function renderInvoicePdf(invoice: Invoice, options: ViewOptions = {}): Promise<InvoicePdf> {
  const { view, problems } = invoiceView(invoice, options);
  const { pdf, missing } = await viewPdf(view);
  const glyphs: PaymentProblem[] =
    missing.length === 0
      ? []
      : [
          {
            code: 'missing-characters',
            severity: 'warning',
            message: "The font lacks some of the invoice's characters, which the PDF shows as »?«; the value lists their code points.",
            value: missing.map((code) => `U+${code.toString(16).toUpperCase().padStart(4, '0')}`).join(' '),
          },
        ];
  return { pdf, problems: [...problems, ...glyphs] };
}
