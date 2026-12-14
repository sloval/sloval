// The UBL 2.1 schemas sloval validates against: OASIS's runtime schemas (docs/sources/ubl-2.1/xsdrt/),
// and ETSI's two XAdES schemas, which the UBL signature schemas import. OASIS's release carries copies
// of ETSI TS 101 903's, which may not be passed on without ETSI's permission (docs/SOURCES.md), so
// docs/sources doesn't hold them. In their place go ETSI's own schemas of EN 319 132-1, which keep the
// same namespaces and are under BSD-3-Clause (docs/sources/etsi-xades/), under the file names the UBL
// schemas import. The only change to them is where their imports point: at the copies beside them.
//
// On every UBL document the tests use, Peppol's examples and the fixtures, they gave the same results as
// OASIS's copies (checked 4 Dec 2026). They differ only on signed invoices: OASIS's copy of XAdES 1.4.1
// follows a draft, and EN 319 132 adds elements, an Id on a countersignature, and room for other
// namespaces' elements in the signed properties (packages/validate/src/schema.test.ts).
import { readdirSync, readFileSync } from 'node:fs';

const sources = new URL('../docs/sources/', import.meta.url);
const XMLDSIG = 'http://www.w3.org/2000/09/xmldsig#';
const XADES_132 = 'http://uri.etsi.org/01903/v1.3.2#';

const ETSI_SCHEMAS: readonly { name: string; file: string; imports: readonly (readonly [string, string])[] }[] = [
  { name: 'UBL-XAdESv132-2.1.xsd', file: '1913201-XAdES01903v132.xsd', imports: [[XMLDSIG, 'UBL-xmldsig-core-schema-2.1.xsd']] },
  {
    name: 'UBL-XAdESv141-2.1.xsd',
    file: '1913201-XAdES01903v141.xsd',
    imports: [
      [XMLDSIG, 'UBL-xmldsig-core-schema-2.1.xsd'],
      [XADES_132, 'UBL-XAdESv132-2.1.xsd'],
    ],
  },
];

const ORIGIN =
  "<!-- ETSI's XAdES schema of EN 319 132-1 V1.3.1, https://forge.etsi.org/rep/esi/x19_13201_xades (tag v1.3.1). " +
  'Copyright 2024 ETSI, under the BSD-3-Clause licence (see NOTICE). sloval changed only the locations of its imports, ' +
  'to the copies of those schemas beside it. -->';

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** ETSI's schema with its imports pointed at the copies beside it, and a comment saying so. */
function etsiSchema({ file, imports }: (typeof ETSI_SCHEMAS)[number]): string {
  let text = readFileSync(new URL(`etsi-xades/${file}`, sources), 'utf8');
  for (const [namespace, location] of imports) {
    const pattern = new RegExp(`(<xsd:import namespace="${escapeRegExp(namespace)}" schemaLocation=")[^"]*(")`, 'g');
    const found = text.match(pattern)?.length ?? 0;
    if (found !== 1) throw new Error(`Expected one import of ${namespace} in ${file}, found ${String(found)}.`);
    text = text.replace(pattern, `$1${location}$2`);
  }
  const declaration = text.match(/^<\?xml[^>]*\?>\r?\n/)?.[0];
  if (declaration === undefined) throw new Error(`Expected an XML declaration at the start of ${file}.`);
  return `${declaration}${ORIGIN}\n${text.slice(declaration.length)}`;
}

/** Every schema of the set, by its path under xsdrt/ ("common/…", "maindoc/…"), in order of path. */
export function ublSchemaFiles(): Record<string, string> {
  const files: [string, string][] = [];
  for (const folder of ['common', 'maindoc']) {
    const directory = new URL(`ubl-2.1/xsdrt/${folder}/`, sources);
    for (const name of readdirSync(directory)) {
      if (!name.endsWith('.xsd')) continue;
      if (ETSI_SCHEMAS.some((schema) => schema.name === name)) throw new Error(`docs/sources/ubl-2.1/xsdrt/${folder}/${name} is OASIS's copy of ETSI's schema, which may not be kept; ETSI's own takes its place.`);
      files.push([`${folder}/${name}`, readFileSync(new URL(name, directory), 'utf8')]);
    }
  }
  for (const schema of ETSI_SCHEMAS) files.push([`common/${schema.name}`, etsiSchema(schema)]);
  return Object.fromEntries(files.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
