// What the release watch (scripts/peppol-watch.ts) checks on ZBS's site. ZBS wrote in December 2026 that
// it is preparing new UPN QR documentation and a new list of purpose codes, and will publish them there
// without saying when or on which page (docs/SOURCES.md). So this compares the files that its pages on
// standards and payments link to with the ones known here, and asks whether the documents sloval follows
// are still the same size, as ZBS could also replace one under its old address.

const UPLOADS = 'https://www.zbs-giz.si/wp-content/uploads/';

/** ZBS's pages that list its standards and tools, in Slovene and English. A document on any other page isn't seen. */
export const ZBS_PAGES: readonly string[] = [
  'https://www.zbs-giz.si/standardi-in-prirocniki/',
  'https://www.zbs-giz.si/placilni-promet/',
  'https://www.zbs-giz.si/en/standards/',
  'https://www.zbs-giz.si/sepa/',
  'https://www.zbs-giz.si/zbs-b2b/',
];

/** The documents sloval follows, by their path under ZBS's uploads, with their size in bytes. */
export const ZBS_FOLLOWED: Readonly<Record<string, number>> = {
  '2021/10/EN_Tehnicni_standard_UPN_QR.pdf': 3_242_384,
  // The same list, as each of two pages links to it.
  '2021/07/Sifrant_kod_namenov_placil_javen.zip': 105_110,
  '2021/07/Sifrant_kod_namenov_placil_javen1.zip': 105_110,
  // The Slovene documentation of the UPN QR form.
  '2021/07/objava_dokumentacije_UPN_QR-2016-12-15.zip': 5_149_867,
  '2023/01/Navodila-za-programerje-UPN-QR-registriranih-izdajateljev.zip': 2_785_857,
  '2023/12/Pravila-za-oblikovanje-in-uporabo-standardiziranih-referenc-pri-opravljanju-placilnih-storitev-verzija-1.4.pdf': 340_152,
};

/** Every other file the pages linked to on 14 December 2026. Most have nothing to do with sloval. */
export const ZBS_KNOWN: readonly string[] = [
  '2021/07/CI.zip',
  '2021/07/IzpisUPNQRSetup_objava_mar2017.zip',
  '2021/07/IzpisUPNQRSetup_objava_mar20171.zip',
  '2021/07/Komunikacijski_standard_ZBS_B2B_V212.pdf',
  '2021/07/Komunikacijski_standard_ZBS_B2B_V2121.pdf',
  '2021/07/Navodilo_za_oblikovanje_identifikacijske_oznake_prejemnika_placila_po_shemah_SEPA_sep2009.doc',
  '2021/07/ObrazecProdukcija_B2B_ZbsB2B.docx',
  '2021/07/ObrazecTestZbsB2B.docx',
  '2021/07/OvbsestiloIzdajatelji_uvedbaUPN.docx',
  '2021/07/PodatkovniStandardIzvrsbe.zip',
  '2021/07/Potrdilo_varnostniPregledZBSB2B_Astec.pdf',
  '2021/07/PrirocnikISO20022_SCT.zip',
  '2021/07/PrirocnikISO20022_SCT1.zip',
  '2021/07/Prirocnik_ISO_20022_SCT_B2B_nov_2014.zip',
  '2021/07/SEPAobrazec_za_soglasje_B2B.XLS.zip',
  '2021/07/SEPAobrazec_za_soglasje_Core.zip',
  '2021/07/ZBS_-_ZBSxml2.2_jan2011_prirocnik.pdf',
  '2021/07/ZBS_Prirocnik_Izmenjava_e_racunov_v.2.1._junij2017.zip',
  '2021/07/ZBSxml2.2_jan2011.zip',
  '2021/07/iso20022_2014.zip',
  '2021/07/objava_dokumentacije_UPN_QR-2016-12-151.zip',
  '2021/11/Prirocnik_UporabaStandardaUNIFI_ISO-200222_SDD_22sep2011.zip',
  '2023/01/seznam-izdajateljev-in-tiskarjev-UPN-QR-do-konca-obdobja-preverjanja_31.12.2022.zip',
  '2023/08/CI.exe',
  '2023/08/tocka5-Prirocnik_ISO20022_SCT1.1_jun_2023_dopolnitve_20230614.pdf',
  '2023/12/Prirocnik-ISO20022-SCT-B2B-v.1.1-20231108.zip',
  '2023/12/Prirocnik-ISO20022-SDD-v.2.2-20231108.zip',
  '2024/07/PodatkovniStandardIzvrsbe_1.03.zip',
  '2024/10/Podatkovni-standard-IzvrsbeXML-1.05.zip',
  '2025/09/tocka9-Prirocnik_ISO20022_SCT_1.2.pdf',
  '2026/06/PretvornikEracun.zip',
  '2026/06/Prirocnik-ISO20022-SDD-v.2.3-20260604_brisan-nestrukturiran-naslov.docx',
  '2026/06/Prirocnik_ISO20022_SCT_1.3-20260604_brisan-nestrukturiran-naslov.docx',
];

// Not documents: pictures, fonts and the page's own code.
const ASSET = /\.(?:png|jpe?g|gif|svg|webp|avif|ico|bmp|css|js|woff2?|ttf|eot|otf|mp[34]|webm)$/i;

const ENTITIES: Readonly<Record<string, string>> = { quot: '"', apos: "'", amp: '&', lt: '<', gt: '>' };

/** An HTML entity's character; a named one not listed above, which no address holds, becomes a space. */
function entity(code: string): string {
  if (!code.startsWith('#')) return ENTITIES[code] ?? ' ';
  const point = /^#x/i.test(code) ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
  return point <= 0x10ffff ? String.fromCodePoint(point) : ' ';
}

/**
 * The files a page links to, by their path under ZBS's uploads: whatever isn't a picture or the page's own
 * code, as a new list could come in any format. The links are in JSON inside the page, with escaped slashes.
 */
export function zbsDocuments(html: string): string[] {
  const text = html
    .replaceAll('\\/', '/')
    .replace(/\\u([0-9a-f]{4})/gi, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16)))
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]\w*);/gi, (_, code: string) => entity(code));
  const paths = [...text.matchAll(/\/wp-content\/uploads\/([^"'<>\s\\?#]+)/g)].map(([, found = '']) => {
    // A picture's address in CSS, url(…), takes the closing bracket along.
    const bare = found.includes('(') ? found : found.replace(/\).*$/, '');
    // In running text, a quotation mark or the end of the sentence may follow.
    const path = bare.replace(/[^\p{L}\p{N}]+$/u, '');
    try {
      return decodeURI(path);
    } catch {
      return path;
    }
  });
  return [...new Set(paths)].filter((path) => /\.\w+$/.test(path) && !ASSET.test(path)).sort();
}

/** What the watch found: `changes` on ZBS's site, and `failures`, what it couldn't check. */
export interface ZbsResult {
  readonly changes: readonly string[];
  readonly failures: readonly string[];
}

/** What changed on ZBS's site since the lists above were last updated. Tests pass their own fetch. */
export async function zbsChanges(get: typeof fetch = fetch): Promise<ZbsResult> {
  const known = new Set([...ZBS_KNOWN, ...Object.keys(ZBS_FOLLOWED)]);
  const failures: string[] = [];
  /** The server's answer, or undefined with the failure noted, so one that fails doesn't hide the rest. */
  const request = async <T>(url: string, method: 'GET' | 'HEAD', read: (response: Response) => T | Promise<T>): Promise<T | undefined> => {
    try {
      return await read(await get(url, { method, signal: AbortSignal.timeout(30_000) }));
    } catch (error) {
      const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : '';
      failures.push(`${url}: ${error instanceof Error ? error.message : String(error)}${cause}`);
      return undefined;
    }
  };

  const pages = await Promise.all(
    ZBS_PAGES.map((url) =>
      request(url, 'GET', async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const documents = zbsDocuments(await response.text());
        // A redesign that hides the links from zbsDocuments would otherwise read as ZBS removing them.
        if (documents.length === 0) throw new Error('the page links to no files, so it may have changed shape');
        return documents;
      }),
    ),
  );
  const followed = await Promise.all(
    Object.entries(ZBS_FOLLOWED).map(([path, size]) =>
      request(UPLOADS + path, 'HEAD', (response) => {
        if (response.status === 404 || response.status === 410) return [`gone: ${UPLOADS}${path}`];
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const found = response.headers.get('content-length');
        if (found === null) throw new Error('the server gives no size');
        return Number(found) === size ? [] : [`replaced (${found} bytes, not ${size}): ${UPLOADS}${path}`];
      }),
    ),
  );

  const listed = new Set(pages.flatMap((documents) => documents ?? []));
  const added = [...listed].filter((path) => !known.has(path)).sort();
  // With a page missing, what it alone links to would seem to be gone.
  const removed = pages.includes(undefined) ? [] : [...known].filter((path) => !listed.has(path)).sort();
  return {
    changes: [...added.map((path) => `new: ${UPLOADS}${path}`), ...removed.map((path) => `no longer listed: ${UPLOADS}${path}`), ...followed.flatMap((found) => found ?? [])],
    failures,
  };
}
