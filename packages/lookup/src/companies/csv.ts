// A reader for the CSV files of the FURS and PRS open data: fields separated by one character, any of
// them in double quotes, which may hold the separator, line breaks and doubled quotes. Records end with
// LF or CRLF, as both publishers write them; a CR outside quotes is dropped. A byte order mark at the
// start is dropped too.

const QUOTE = 34;
const LF = 10;
const CR = 13;

/** The records of a CSV text that arrives in chunks, each as its fields. Empty lines are skipped. */
export async function* csvRecords(chunks: AsyncIterable<string> | Iterable<string>, separator: string): AsyncGenerator<string[]> {
  const separatorCode = separator.charCodeAt(0);
  let record: string[] = [];
  let field = '';
  let fieldStart = true;
  let quoted = false;
  // A quote inside quotes ends them, unless the next character is another quote.
  let closingQuote = false;
  let first = true;
  for await (let chunk of chunks) {
    if (first) {
      if (chunk.startsWith('﻿')) chunk = chunk.slice(1);
      first = chunk.length === 0;
    }
    let runStart = 0;
    for (let index = 0; index < chunk.length; index++) {
      const code = chunk.charCodeAt(index);
      if (quoted) {
        if (code !== QUOTE) continue;
        field += chunk.slice(runStart, index);
        quoted = false;
        closingQuote = true;
        runStart = index + 1;
        continue;
      }
      if (closingQuote) {
        closingQuote = false;
        if (code === QUOTE) {
          field += '"';
          quoted = true;
          runStart = index + 1;
          continue;
        }
      }
      if (code === QUOTE && fieldStart) {
        quoted = true;
        fieldStart = false;
        runStart = index + 1;
      } else if (code === separatorCode) {
        record.push(field + chunk.slice(runStart, index));
        field = '';
        fieldStart = true;
        runStart = index + 1;
      } else if (code === LF || code === CR) {
        field += chunk.slice(runStart, index);
        runStart = index + 1;
        if (code === CR) continue;
        record.push(field);
        if (record.length > 1 || field !== '') yield record;
        record = [];
        field = '';
        fieldStart = true;
      } else {
        fieldStart = false;
      }
    }
    if (runStart < chunk.length) field += chunk.slice(runStart);
  }
  if (quoted) throw new Error('The CSV ends inside a quoted field.');
  if (record.length > 0 || field !== '') yield [...record, field];
}
