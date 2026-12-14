import { describe, expect, it } from 'vitest';
import { ZBS_FOLLOWED, ZBS_KNOWN, ZBS_PAGES, zbsChanges, zbsDocuments } from '../scripts/zbs-watch-lib.ts';

const UPLOADS = 'https://www.zbs-giz.si/wp-content/uploads/';
const ALL = [...ZBS_KNOWN, ...Object.keys(ZBS_FOLLOWED)];
const [standard = '', list = '', copy = ''] = Object.keys(ZBS_FOLLOWED);

/** A stand-in for ZBS's site, where every page links to `documents`. `answers` replaces the answer for a page or a followed document. */
function site(documents: readonly string[], answers: Readonly<Record<string, () => Response>> = {}): typeof fetch {
  return (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    const answer = answers[url];
    if (answer !== undefined) return Promise.resolve(answer());
    if (init?.method === 'HEAD') return Promise.resolve(new Response(null, { headers: { 'content-length': String(ZBS_FOLLOWED[url.slice(UPLOADS.length)]) } }));
    return Promise.resolve(new Response(JSON.stringify(documents.map((path) => UPLOADS + path)).replaceAll('/', '\\/')));
  };
}

describe("the watch on ZBS's site", () => {
  it('finds the files a page links to, whatever their format and however the link is written', () => {
    const html = String.raw`
      <div data-x="{&quot;url&quot;:&quot;https:\/\/www.zbs-giz.si\/wp-content\/uploads\/2027\/01\/in-attribute.xml&quot;}"></div>
      {"url":"https:\/\/www.zbs-giz.si\/wp-content\/uploads\/2027\/01\/Šifrant.pdf"}
      <a href="/wp-content/uploads/2027/01/%C5%A0ifrant.pdf">the same, relative and encoded</a>
      <a href="http://zbs-giz.si/wp-content/uploads/2027/01/codes.CSV?v=2#a">csv</a>
      <a href='https://www.zbs-giz.si/wp-content/uploads/2027/01/codes(2).zip'>brackets</a>
      <a href="https://www.zbs-giz.si/wp-content/uploads/2027/01/a&#038;b.ods">ampersand</a>
      <a data-x=&#039;https://www.zbs-giz.si/wp-content/uploads/2027/01/c1.pdf&#039; data-y=&#x22;https://www.zbs-giz.si/wp-content/uploads/2027/01/c2.pdf&#x22;>other quotes</a>
      <p>&raquo;https://www.zbs-giz.si/wp-content/uploads/2027/01/c3.pdf&laquo;, (https://www.zbs-giz.si/wp-content/uploads/2027/01/c4.pdf), https://www.zbs-giz.si/wp-content/uploads/2027/01/c5.pdf.</p>`;
    expect(zbsDocuments(html)).toEqual(['2027/01/a&b.ods', '2027/01/c1.pdf', '2027/01/c2.pdf', '2027/01/c3.pdf', '2027/01/c4.pdf', '2027/01/c5.pdf', '2027/01/codes(2).zip', '2027/01/codes.CSV', '2027/01/in-attribute.xml', '2027/01/Šifrant.pdf']);
  });

  it("leaves out pictures and the page's own code", () => {
    const html = `<img src="${UPLOADS}a.png" srcset="${UPLOADS}a-300x200.JPG 300w, ${UPLOADS}b.webp 600w"><style>a{background:url(${UPLOADS}c.jpg)}</style><link href="${UPLOADS}et/style.css"><a href="${UPLOADS}">folder</a>`;
    expect(zbsDocuments(html)).toEqual([]);
  });

  it('finds nothing when the site is as known', async () => {
    expect(await zbsChanges(site(ALL))).toEqual({ changes: [], failures: [] });
  });

  it('reports a new file and one no longer listed', async () => {
    const [first = '', ...rest] = ALL;
    expect(await zbsChanges(site([...rest, '2027/01/Sifrant_2027.xml']))).toEqual({
      changes: [`new: ${UPLOADS}2027/01/Sifrant_2027.xml`, `no longer listed: ${UPLOADS}${first}`],
      failures: [],
    });
  });

  it('reports a new file on a page that links to nothing else, such as the English one', async () => {
    const english = 'https://www.zbs-giz.si/en/standards/';
    expect(ZBS_PAGES).toContain(english);
    const answers = { [english]: () => new Response(`<a href="${UPLOADS}2027/01/EN_standard_2.pdf">new</a>`) };
    const others = ALL.filter((path) => path !== standard);
    expect(await zbsChanges(site(others, answers))).toEqual({ changes: [`new: ${UPLOADS}2027/01/EN_standard_2.pdf`, `no longer listed: ${UPLOADS}${standard}`], failures: [] });
  });

  it('reports a followed document that has another size or is gone', async () => {
    const answers = {
      [UPLOADS + standard]: () => new Response(null, { headers: { 'content-length': '1' } }),
      [UPLOADS + list]: () => new Response(null, { status: 404 }),
    };
    expect(await zbsChanges(site(ALL, answers))).toEqual({
      changes: [`replaced (1 bytes, not ${ZBS_FOLLOWED[standard]}): ${UPLOADS}${standard}`, `gone: ${UPLOADS}${list}`],
      failures: [],
    });
  });

  it("still reports what it found when part of the site can't be read", async () => {
    const [first = '', second = '', third = ''] = ZBS_PAGES;
    const answers = {
      [first]: () => new Response('', { status: 503 }),
      [second]: () => new Response('<p>a redesign without links</p>'),
      [third]: () => {
        throw new Error('fetch failed', { cause: new Error('no such host') });
      },
      [UPLOADS + standard]: () => new Response(null, { status: 403 }),
      [UPLOADS + copy]: () => new Response(null),
    };
    const { changes, failures } = await zbsChanges(site([list, '2027/01/new.zip'], answers));
    // Not "no longer listed", as the pages that can't be read may list them.
    expect(changes).toEqual([`new: ${UPLOADS}2027/01/new.zip`]);
    expect([...failures].sort()).toEqual(
      [
        `${first}: HTTP 503`,
        `${second}: the page links to no files, so it may have changed shape`,
        `${third}: fetch failed (no such host)`,
        `${UPLOADS}${standard}: HTTP 403`,
        `${UPLOADS}${copy}: the server gives no size`,
      ].sort(),
    );
  });
});
