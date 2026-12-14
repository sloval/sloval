import { codeFrom, explanation, required, requiredIn, term, twoDecimals, type Explanation } from './language.ts';

// An explanation and a fix, in English and Slovene, for every rule. A builder gets the business term
// of the field the finding is about, for rules that apply to several fields (such as country codes).

type Builder = (findingTerm: string | undefined) => Explanation;

const fixed =
  (built: Explanation): Builder =>
  () =>
    built;

/** For rules on several fields: the finding's own term, or a default. */
const forTerm =
  (build: (id: string) => Explanation, fallback: string): Builder =>
  (findingTerm) =>
    build(findingTerm ?? fallback);

const reasonOrCode = (group: string, reason: string, code: string): Explanation => {
  const [g, r, c] = [term(group), term(reason), term(code)];
  return explanation(
    { en: `An item of ${g.en} has neither ${r.en} nor ${c.en}.`, sl: `V skupini ${g.sl} ni ne podatka ${r.sl} ne podatka ${c.sl}.` },
    { en: `Add the reason as text, as a code, or both.`, sl: 'Vpišite razlog z besedilom, s kodo ali z obojim.' },
  );
};

const sumOf = (total: string, enParts: string, slParts: string): Explanation => {
  const name = term(total);
  return explanation(
    { en: `${name.en} is not ${enParts}.`, sl: `Podatek ${name.sl} ni enak ${slParts}.` },
    { en: `Correct ${name.en}, or the amounts it is made of.`, sl: `Popravite podatek ${name.sl} ali zneske, iz katerih je sestavljen.` },
  );
};

const LISTS = {
  documentTypes: 'UNTDID 1001',
  currencies: 'ISO 4217',
  vatPointDateCodes: 'UNTDID 2005 (3, 35, 432)',
  objectSchemes: 'UNTDID 1153',
  noteSubjects: 'UNTDID 4451',
  icd: 'ISO/IEC 6523 ICD',
  classifications: 'UNTDID 7143',
  countries: 'ISO 3166-1 alpha-2',
  paymentMeans: 'UNTDID 4461',
  vatCategories: 'UNTDID 5305',
  allowanceReasons: 'UNTDID 5189',
  chargeReasons: 'UNTDID 7161',
  vatex: 'VATEX',
  units: 'UN/ECE Recommendation 20/21',
  mimeCodes: 'EN 16931 MIME (application/pdf, image/png, image/jpeg, text/csv, xlsx, ods)',
  eas: 'CEF EAS',
} as const;

const BASIC: Readonly<Record<string, Builder>> = {
  'BR-01': fixed(required('BT-24')),
  'BR-02': fixed(required('BT-1')),
  'BR-03': fixed(required('BT-2')),
  'BR-04': fixed(required('BT-3')),
  'BR-05': fixed(required('BT-5')),
  'BR-06': fixed(required('BT-27')),
  'BR-07': fixed(required('BT-44')),
  'BR-08': fixed(required('BG-5')),
  'BR-09': fixed(required('BT-40')),
  'BR-10': fixed(required('BG-8')),
  'BR-11': fixed(required('BT-55')),
  'BR-12': fixed(required('BT-106')),
  'BR-13': fixed(required('BT-109')),
  'BR-14': fixed(required('BT-112')),
  'BR-15': fixed(required('BT-115')),
  'BR-16': fixed(
    explanation(
      { en: `The invoice has no ${term('BG-25').en}.`, sl: `Račun nima nobene postavke (${term('BG-25').sl}).` },
      { en: 'Add at least one invoice line.', sl: 'Dodajte vsaj eno vrstico računa.' },
    ),
  ),
  'BR-17': fixed(
    explanation(
      {
        en: `The payee (BG-10) has no ${term('BT-59').en}, or has the seller's trading name or identifier; a payee must be someone other than the seller.`,
        sl: `Prejemnik plačila (BG-10) nima podatka ${term('BT-59').sl} ali ima trgovski naziv oziroma identifikator prodajalca; prejemnik plačila mora biti nekdo drug kot prodajalec.`,
      },
      {
        en: "Give the payee's own name and identifier, or leave the payee out when the seller is paid.",
        sl: 'Vpišite naziv in identifikator prejemnika plačila ali ga izpustite, če plačilo prejme prodajalec.',
      },
    ),
  ),
  'BR-18': fixed(required('BT-62')),
  'BR-19': fixed(required('BG-12')),
  'BR-20': fixed(required('BT-69')),
  'BR-21': fixed(requiredIn('BT-126', 'BG-25')),
  'BR-22': fixed(requiredIn('BT-129', 'BG-25')),
  'BR-23': fixed(requiredIn('BT-130', 'BG-25')),
  'BR-24': fixed(requiredIn('BT-131', 'BG-25')),
  'BR-25': fixed(requiredIn('BT-153', 'BG-25')),
  'BR-26': fixed(requiredIn('BT-146', 'BG-25')),
  'BR-27': fixed(
    explanation(
      { en: `${term('BT-146').en} is negative or missing; it must be 0 or more.`, sl: `Podatek ${term('BT-146').sl} je negativen ali manjka; biti mora 0 ali več.` },
      {
        en: 'Give a net price of 0 or more; to credit something, use a negative quantity or a credit note.',
        sl: 'Vpišite neto ceno 0 ali več; za dobropis uporabite negativno količino ali dobropis.',
      },
    ),
  ),
  'BR-28': fixed(
    explanation(
      { en: `${term('BT-148').en} is negative; it must be 0 or more.`, sl: `Podatek ${term('BT-148').sl} je negativen; biti mora 0 ali več.` },
      { en: 'Give a gross price of 0 or more.', sl: 'Vpišite bruto ceno 0 ali več.' },
    ),
  ),
  'BR-29': fixed(
    explanation(
      { en: `${term('BT-74').en} is before ${term('BT-73').en}.`, sl: `Podatek ${term('BT-74').sl} je pred podatkom ${term('BT-73').sl}.` },
      { en: 'Correct the dates so the period ends on or after its start.', sl: 'Popravite datuma, da se obdobje ne konča pred začetkom.' },
    ),
  ),
  'BR-30': fixed(
    explanation(
      { en: `${term('BT-135').en} is before ${term('BT-134').en}.`, sl: `Podatek ${term('BT-135').sl} je pred podatkom ${term('BT-134').sl}.` },
      { en: 'Correct the dates so the period ends on or after its start.', sl: 'Popravite datuma, da se obdobje ne konča pred začetkom.' },
    ),
  ),
  'BR-31': fixed(requiredIn('BT-92', 'BG-20')),
  'BR-32': fixed(requiredIn('BT-95', 'BG-20')),
  'BR-33': fixed(reasonOrCode('BG-20', 'BT-97', 'BT-98')),
  'BR-36': fixed(requiredIn('BT-99', 'BG-21')),
  'BR-37': fixed(requiredIn('BT-102', 'BG-21')),
  'BR-38': fixed(reasonOrCode('BG-21', 'BT-104', 'BT-105')),
  'BR-41': fixed(requiredIn('BT-136', 'BG-27')),
  'BR-42': fixed(reasonOrCode('BG-27', 'BT-139', 'BT-140')),
  'BR-43': fixed(requiredIn('BT-141', 'BG-28')),
  'BR-44': fixed(reasonOrCode('BG-28', 'BT-144', 'BT-145')),
  'BR-45': fixed(requiredIn('BT-116', 'BG-23')),
  'BR-46': fixed(requiredIn('BT-117', 'BG-23')),
  'BR-47': fixed(requiredIn('BT-118', 'BG-23')),
  'BR-48': fixed(
    explanation(
      {
        en: `A VAT breakdown has no ${term('BT-119').en}; only category O (not subject to VAT) goes without one.`,
        sl: `Razčlenitev DDV nima podatka ${term('BT-119').sl}; brez njega je lahko le kategorija O (ni predmet DDV).`,
      },
      { en: 'Add the VAT rate, 0 where nothing is charged.', sl: 'Vpišite stopnjo DDV, 0, kadar se DDV ne obračuna.' },
    ),
  ),
  'BR-49': fixed(requiredIn('BT-81', 'BG-16')),
  'BR-50': fixed(requiredIn('BT-84', 'BG-17')),
  'BR-51': fixed(
    explanation(
      {
        en: `${term('BT-87').en} shows more than ten characters; card security rules allow at most the first six and last four digits.`,
        sl: `Podatek ${term('BT-87').sl} ima več kot deset znakov; varnostna pravila za kartice dovoljujejo največ prvih šest in zadnje štiri števke.`,
      },
      { en: 'Give at most ten characters of the card number, such as only its last four digits.', sl: 'Navedite največ deset znakov številke kartice, na primer le zadnje štiri števke.' },
    ),
  ),
  'BR-52': fixed(requiredIn('BT-122', 'BG-24')),
  'BR-53': fixed(
    explanation(
      { en: `The invoice has ${term('BT-6').en} but no ${term('BT-111').en}.`, sl: `Račun ima podatek ${term('BT-6').sl}, nima pa podatka ${term('BT-111').sl}.` },
      { en: 'Add the VAT total in the accounting currency, or leave out the accounting currency.', sl: 'Vpišite znesek DDV v obračunski valuti ali izpustite obračunsko valuto.' },
    ),
  ),
  'BR-54': fixed(
    explanation(
      { en: `An item attribute (BG-32) lacks ${term('BT-160').en} or ${term('BT-161').en}.`, sl: `Značilnosti postavke (BG-32) manjka podatek ${term('BT-160').sl} ali ${term('BT-161').sl}.` },
      { en: 'Give both the name and the value.', sl: 'Vpišite naziv in vrednost.' },
    ),
  ),
  'BR-55': fixed(requiredIn('BT-25', 'BG-3')),
  'BR-56': fixed(required('BT-63')),
  'BR-57': fixed(requiredIn('BT-80', 'BG-15')),
  'BR-61': fixed(
    explanation(
      {
        en: `Payment by credit transfer (${term('BT-81').en} 30 or 58) needs ${term('BT-84').en}, and none is given.`,
        sl: `Plačilo z nakazilom (${term('BT-81').sl} 30 ali 58) zahteva podatek ${term('BT-84').sl}, ki manjka.`,
      },
      { en: 'Add the IBAN of the account to pay to.', sl: 'Vpišite IBAN računa, na katerega naj se plača.' },
    ),
  ),
  'BR-62': fixed(required('BT-34-1')),
  'BR-63': fixed(required('BT-49-1')),
  'BR-64': fixed(required('BT-157-1')),
  'BR-65': fixed(required('BT-158-1')),
};

const TOTALS: Readonly<Record<string, Builder>> = {
  'BR-CO-03': fixed(
    explanation(
      { en: `The invoice gives both ${term('BT-7').en} and ${term('BT-8').en}; only one is allowed.`, sl: `Račun ima podatek ${term('BT-7').sl} in podatek ${term('BT-8').sl}; dovoljen je le eden.` },
      { en: 'Keep one of them.', sl: 'Ohranite le enega.' },
    ),
  ),
  'BR-CO-04': fixed(requiredIn('BT-151', 'BG-25')),
  'BR-CO-09': fixed(
    explanation(
      { en: "A VAT identifier (BT-31, BT-48 or BT-63) doesn't begin with a country code.", sl: 'Identifikator za DDV (BT-31, BT-48 ali BT-63) se ne začne s kodo države.' },
      { en: 'Write the VAT identifier with its country prefix, e.g. SI12345678.', sl: 'Zapišite identifikator za DDV s predpono države, npr. SI12345678.' },
    ),
  ),
  'BR-CO-10': fixed(sumOf('BT-106', `the sum of the lines' ${term('BT-131').en}`, `vsoti podatkov ${term('BT-131').sl} vseh vrstic`)),
  'BR-CO-11': fixed(sumOf('BT-107', `the sum of the document level allowances (${term('BT-92').en})`, `vsoti popustov na ravni dokumenta (${term('BT-92').sl})`)),
  'BR-CO-12': fixed(sumOf('BT-108', `the sum of the document level charges (${term('BT-99').en})`, `vsoti dajatev na ravni dokumenta (${term('BT-99').sl})`)),
  'BR-CO-13': fixed(sumOf('BT-109', 'the line total (BT-106) less allowances (BT-107) plus charges (BT-108)', 'vsoti vrstic (BT-106), zmanjšani za popuste (BT-107) in povečani za dajatve (BT-108)')),
  'BR-CO-14': fixed(sumOf('BT-110', `the sum of ${term('BT-117').en} over the VAT breakdowns`, `vsoti podatkov ${term('BT-117').sl} vseh razčlenitev DDV`)),
  'BR-CO-15': fixed(sumOf('BT-112', 'the total without VAT (BT-109) plus the VAT total (BT-110)', 'znesku brez DDV (BT-109), povečanemu za skupni DDV (BT-110)')),
  'BR-CO-16': fixed(sumOf('BT-115', 'the total with VAT (BT-112) less the paid amount (BT-113) plus rounding (BT-114)', 'znesku z DDV (BT-112), zmanjšanemu za že plačani znesek (BT-113) in povečanemu za zaokrožitev (BT-114)')),
  'BR-CO-17': fixed(
    explanation(
      {
        en: `${term('BT-117').en} is not ${term('BT-116').en} times ${term('BT-119').en}, rounded to two decimals (within 1.00).`,
        sl: `Podatek ${term('BT-117').sl} ni enak zmnožku podatkov ${term('BT-116').sl} in ${term('BT-119').sl}, zaokroženemu na dve decimalni mesti (dopustno odstopanje 1,00).`,
      },
      { en: 'Recalculate the VAT amount of that breakdown.', sl: 'Ponovno izračunajte znesek DDV te razčlenitve.' },
    ),
  ),
  'BR-CO-18': fixed(
    explanation(
      { en: `The invoice has no ${term('BG-23').en}.`, sl: `Račun nima skupine ${term('BG-23').sl}.` },
      { en: 'Add a VAT breakdown for each VAT category and rate used.', sl: 'Dodajte razčlenitev DDV za vsako uporabljeno kategorijo in stopnjo DDV.' },
    ),
  ),
  'BR-CO-19': fixed(
    explanation(
      { en: `The invoicing period (BG-14) has neither ${term('BT-73').en} nor ${term('BT-74').en}.`, sl: `Obdobje računa (BG-14) nima ne podatka ${term('BT-73').sl} ne podatka ${term('BT-74').sl}.` },
      { en: 'Give the start or end date, or leave the period out.', sl: 'Vpišite začetni ali končni datum ali izpustite obdobje.' },
    ),
  ),
  'BR-CO-20': fixed(
    explanation(
      { en: `An invoice line period (BG-26) has neither ${term('BT-134').en} nor ${term('BT-135').en}.`, sl: `Obdobje vrstice računa (BG-26) nima ne podatka ${term('BT-134').sl} ne podatka ${term('BT-135').sl}.` },
      { en: 'Give the start or end date, or leave the period out.', sl: 'Vpišite začetni ali končni datum ali izpustite obdobje.' },
    ),
  ),
  'BR-CO-21': fixed(reasonOrCode('BG-20', 'BT-97', 'BT-98')),
  'BR-CO-22': fixed(reasonOrCode('BG-21', 'BT-104', 'BT-105')),
  'BR-CO-23': fixed(reasonOrCode('BG-27', 'BT-139', 'BT-140')),
  'BR-CO-24': fixed(reasonOrCode('BG-28', 'BT-144', 'BT-145')),
  'BR-CO-26': fixed(
    explanation(
      {
        en: `The seller has none of ${term('BT-29').en}, ${term('BT-30').en} and ${term('BT-31').en}, so a buyer can't identify it automatically.`,
        sl: `Prodajalec nima nobenega od podatkov ${term('BT-29').sl}, ${term('BT-30').sl} in ${term('BT-31').sl}, zato ga kupec ne more samodejno prepoznati.`,
      },
      { en: "Add the seller's VAT identifier or registration number.", sl: 'Vpišite identifikator prodajalca za DDV ali matično številko.' },
    ),
  ),
};

const DECIMALS: Readonly<Record<string, Builder>> = Object.fromEntries(
  (
    [
      ['BR-DEC-01', 'BT-92'],
      ['BR-DEC-02', 'BT-93'],
      ['BR-DEC-05', 'BT-99'],
      ['BR-DEC-06', 'BT-100'],
      ['BR-DEC-09', 'BT-106'],
      ['BR-DEC-10', 'BT-107'],
      ['BR-DEC-11', 'BT-108'],
      ['BR-DEC-12', 'BT-109'],
      ['BR-DEC-14', 'BT-112'],
      ['BR-DEC-16', 'BT-113'],
      ['BR-DEC-17', 'BT-114'],
      ['BR-DEC-18', 'BT-115'],
      ['BR-DEC-19', 'BT-116'],
      ['BR-DEC-20', 'BT-117'],
      ['BR-DEC-23', 'BT-131'],
      ['BR-DEC-24', 'BT-136'],
      ['BR-DEC-25', 'BT-137'],
      ['BR-DEC-27', 'BT-141'],
      ['BR-DEC-28', 'BT-142'],
    ] as const
  ).map(([id, termId]) => [id, fixed(twoDecimals(termId))]),
);

const code = (list: string, fallback: string): Builder => forTerm((id) => codeFrom(id, list), fallback);

const CODES: Readonly<Record<string, Builder>> = {
  'BR-CL-01': code(LISTS.documentTypes, 'BT-3'),
  // Left to KoSIT and the UBL reader (UNCHECKED_RULES), but KoSIT reports it.
  'BR-CL-03': fixed(
    explanation(
      { en: `An amount's currency (its currencyID) is not a code from ${LISTS.currencies}.`, sl: `Valuta zneska (atribut currencyID) ni koda iz šifranta ${LISTS.currencies}.` },
      { en: 'Give every amount with its three-letter ISO 4217 currency code, such as EUR.', sl: 'Vsak znesek navedite s tričrkovno kodo valute ISO 4217, npr. EUR.' },
    ),
  ),
  'BR-CL-04': code(LISTS.currencies, 'BT-5'),
  'BR-CL-05': code(LISTS.currencies, 'BT-6'),
  'BR-CL-06': code(LISTS.vatPointDateCodes, 'BT-8'),
  'BR-CL-07': code(LISTS.objectSchemes, 'BT-18-1'),
  'BR-CL-08': code(LISTS.noteSubjects, 'BT-21'),
  'BR-CL-10': code(LISTS.icd, 'BT-29-1'),
  'BR-CL-11': code(LISTS.icd, 'BT-30-1'),
  'BR-CL-13': code(LISTS.classifications, 'BT-158-1'),
  'BR-CL-14': code(LISTS.countries, 'BT-40'),
  'BR-CL-15': code(LISTS.countries, 'BT-159'),
  'BR-CL-16': code(LISTS.paymentMeans, 'BT-81'),
  'BR-CL-17': code(LISTS.vatCategories, 'BT-118'),
  'BR-CL-18': code(LISTS.vatCategories, 'BT-151'),
  'BR-CL-19': code(LISTS.allowanceReasons, 'BT-98'),
  'BR-CL-20': code(LISTS.chargeReasons, 'BT-105'),
  'BR-CL-21': code(LISTS.icd, 'BT-157-1'),
  'BR-CL-22': code(LISTS.vatex, 'BT-121'),
  'BR-CL-23': code(LISTS.units, 'BT-130'),
  'BR-CL-24': code(LISTS.mimeCodes, 'BT-125-1'),
  'BR-CL-25': code(LISTS.eas, 'BT-34-1'),
  'BR-CL-26': code(LISTS.icd, 'BT-71-1'),
};

// The VAT categories, named as UNTDID 5305 (English) and the VAT-code guide (Slovene) name them.
interface Category {
  readonly prefix: string;
  readonly code: string;
  readonly en: string;
  readonly sl: string;
  readonly identifiers: 'seller' | 'seller VAT' | 'reverse charge' | 'both VAT' | 'none';
  readonly rate: 'above zero' | 'zero' | 'absent' | 'zero or above';
  readonly perRate: boolean;
  readonly exemption: 'required' | 'not allowed';
  readonly one: boolean;
}

const CATEGORIES: readonly Category[] = [
  { prefix: 'BR-S', code: 'S', en: 'standard rate', sl: 'standardna stopnja', identifiers: 'seller', rate: 'above zero', perRate: true, exemption: 'not allowed', one: false },
  { prefix: 'BR-Z', code: 'Z', en: 'zero rated', sl: 'davčna stopnja 0 %', identifiers: 'seller', rate: 'zero', perRate: false, exemption: 'not allowed', one: true },
  { prefix: 'BR-E', code: 'E', en: 'exempt from VAT', sl: 'oproščeno', identifiers: 'seller', rate: 'zero', perRate: false, exemption: 'required', one: true },
  { prefix: 'BR-AE', code: 'AE', en: 'reverse charge', sl: 'obrnjena davčna obveznost', identifiers: 'reverse charge', rate: 'zero', perRate: false, exemption: 'required', one: true },
  { prefix: 'BR-IC', code: 'K', en: 'intra-community supply', sl: 'dobava znotraj Skupnosti', identifiers: 'both VAT', rate: 'zero', perRate: false, exemption: 'required', one: true },
  { prefix: 'BR-G', code: 'G', en: 'export outside the EU', sl: 'izvoz', identifiers: 'seller VAT', rate: 'zero', perRate: false, exemption: 'required', one: true },
  { prefix: 'BR-O', code: 'O', en: 'not subject to VAT', sl: 'ni predmet DDV', identifiers: 'none', rate: 'absent', perRate: false, exemption: 'required', one: true },
  { prefix: 'BR-AF', code: 'L', en: 'IGIC (Canary Islands)', sl: 'IGIC (Kanarski otoki)', identifiers: 'seller', rate: 'zero or above', perRate: true, exemption: 'not allowed', one: false },
  { prefix: 'BR-AG', code: 'M', en: 'IPSI (Ceuta and Melilla)', sl: 'IPSI (Ceuta in Melilla)', identifiers: 'seller', rate: 'zero or above', perRate: true, exemption: 'not allowed', one: false },
];

function categoryRules(category: Category): Record<string, Builder> {
  const { code: c } = category;
  const en = `VAT category ${c} (${category.en})`;
  const sl = `kategorija DDV ${c} (${category.sl})`;
  // After »za« and »uporablja« the phrase takes the accusative.
  const slAccusative = `kategorijo DDV ${c} (${category.sl})`;
  const id = (n: number): string => `${category.prefix}-${String(n).padStart(2, '0')}`;
  const where = [
    { n: 2, en: 'an invoice line', sl: 'vrstica računa' },
    { n: 3, en: 'a document level allowance', sl: 'popust na ravni dokumenta' },
    { n: 4, en: 'a document level charge', sl: 'dajatev na ravni dokumenta' },
  ];
  const needs: Record<Category['identifiers'], { en: string; sl: string; fixEn: string; fixSl: string }> = {
    seller: {
      en: "the seller's VAT identifier (BT-31) or tax registration identifier (BT-32), or the tax representative's VAT identifier (BT-63)",
      sl: 'identifikator prodajalca za DDV (BT-31) ali davčni identifikator (BT-32) ali identifikator davčnega zastopnika za DDV (BT-63)',
      fixEn: "Add the seller's VAT identifier.",
      fixSl: 'Vpišite identifikator prodajalca za DDV.',
    },
    'seller VAT': {
      en: "the seller's VAT identifier (BT-31) or the tax representative's (BT-63)",
      sl: 'identifikator prodajalca za DDV (BT-31) ali identifikator davčnega zastopnika za DDV (BT-63)',
      fixEn: "Add the seller's VAT identifier.",
      fixSl: 'Vpišite identifikator prodajalca za DDV.',
    },
    'reverse charge': {
      en: "the seller's VAT or tax identifier (BT-31, BT-32 or BT-63), and the buyer's VAT identifier (BT-48) or registration number (BT-47)",
      sl: 'identifikator prodajalca za DDV ali davčni identifikator (BT-31, BT-32 ali BT-63) ter identifikator kupca za DDV (BT-48) ali njegovo matično številko (BT-47)',
      fixEn: "Add the seller's and the buyer's VAT identifiers.",
      fixSl: 'Vpišite identifikatorja za DDV prodajalca in kupca.',
    },
    'both VAT': {
      en: "the seller's VAT identifier (BT-31, or BT-63 for a tax representative) and the buyer's VAT identifier (BT-48)",
      sl: 'identifikator prodajalca za DDV (BT-31 ali BT-63 za davčnega zastopnika) in identifikator kupca za DDV (BT-48)',
      fixEn: "Add the seller's and the buyer's VAT identifiers.",
      fixSl: 'Vpišite identifikatorja za DDV prodajalca in kupca.',
    },
    none: {
      en: 'a VAT identifier for the seller (BT-31), the tax representative (BT-63) or the buyer (BT-48)',
      sl: 'identifikatorja za DDV prodajalca (BT-31), davčnega zastopnika (BT-63) ali kupca (BT-48)',
      fixEn: 'Remove the VAT identifiers, or use another VAT category.',
      fixSl: 'Odstranite identifikatorje za DDV ali uporabite drugo kategorijo DDV.',
    },
  };
  const rateText: Record<Category['rate'], { en: string; sl: string; fixEn: string; fixSl: string }> = {
    'above zero': { en: 'must be above 0', sl: 'mora biti večja od 0', fixEn: 'Give the VAT rate charged.', fixSl: 'Vpišite obračunano stopnjo DDV.' },
    zero: { en: 'must be 0', sl: 'mora biti 0', fixEn: 'Set the VAT rate to 0.', fixSl: 'Nastavite stopnjo DDV na 0.' },
    absent: { en: 'must not be given', sl: 'ne sme biti navedena', fixEn: 'Leave the VAT rate out.', fixSl: 'Izpustite stopnjo DDV.' },
    'zero or above': { en: 'must be 0 or more', sl: 'mora biti 0 ali več', fixEn: 'Give a VAT rate of 0 or more.', fixSl: 'Vpišite stopnjo DDV 0 ali več.' },
  };
  const identifiers = needs[category.identifiers];
  const rate = rateText[category.rate];
  const builders: Record<string, Builder> = {
    [id(1)]: fixed(
      explanation(
        category.one
          ? { en: `An invoice that uses ${en} needs exactly one VAT breakdown in that category.`, sl: `Račun, ki uporablja ${slAccusative}, mora imeti natanko eno razčlenitev DDV te kategorije.` }
          : { en: `${en} is used without a VAT breakdown for it, or the other way round.`, sl: `Uporabljena je ${sl} brez razčlenitve DDV zanjo ali obratno.` },
        { en: `Give one VAT breakdown (BG-23) for category ${c}, matching what the invoice uses.`, sl: `Navedite razčlenitev DDV (BG-23) za kategorijo ${c}, skladno s tem, kar račun uporablja.` },
      ),
    ),
    [id(8)]: fixed(
      explanation(
        category.perRate
          ? {
              en: `The taxable amount (BT-116) of the ${en} breakdown doesn't match, within 1.00, its lines' net amounts plus charges minus allowances at that rate.`,
              sl: `Obdavčljiva osnova (BT-116) razčlenitve za ${slAccusative} se (z odstopanjem do 1,00) ne ujema z vsoto neto zneskov vrstic, dajatev in popustov s to stopnjo.`,
            }
          : {
              en: `The taxable amount (BT-116) of the ${en} breakdown is not its lines' net amounts plus charges minus allowances.`,
              sl: `Obdavčljiva osnova (BT-116) razčlenitve za ${slAccusative} ni enaka vsoti neto zneskov vrstic in dajatev, zmanjšani za popuste te kategorije.`,
            },
        c === 'O'
          ? {
              en: 'Correct the taxable amount, or the lines, allowances and charges in that category. The official Slovenian VAT-code example with an 8% flat-rate compensation (pavšalno nadomestilo) leaves that charge out of the O taxable amount; EN 16931 counts it, so validators that apply EN 16931, such as KoSIT, reject such an invoice.',
              sl: 'Popravite obdavčljivo osnovo ali vrstice, popuste in dajatve te kategorije. Uradni slovenski primer za davčne kode z 8-odstotnim pavšalnim nadomestilom to dajatev izpusti iz obdavčljive osnove za kategorijo O; EN 16931 jo šteje, zato validatorji, ki uporabljajo EN 16931, npr. KoSIT, tak račun zavrnejo.',
            }
          : { en: 'Correct the taxable amount, or the lines, allowances and charges in that category.', sl: 'Popravite obdavčljivo osnovo ali vrstice, popuste in dajatve te kategorije.' },
      ),
    ),
    [id(9)]: fixed(
      explanation(
        category.perRate
          ? { en: `The VAT amount (BT-117) of the ${en} breakdown is not its taxable amount times its rate (within 1.00).`, sl: `Znesek DDV (BT-117) razčlenitve za ${slAccusative} ni enak osnovi, pomnoženi s stopnjo (dopustno odstopanje 1,00).` }
          : { en: `The VAT amount (BT-117) of the ${en} breakdown must be 0.`, sl: `Znesek DDV (BT-117) razčlenitve za ${slAccusative} mora biti 0.` },
        { en: 'Recalculate the VAT amount of that breakdown.', sl: 'Ponovno izračunajte znesek DDV te razčlenitve.' },
      ),
    ),
    [id(10)]: fixed(
      category.exemption === 'required'
        ? explanation(
            { en: `A VAT breakdown in ${en} needs a VAT exemption reason (BT-120) or code (BT-121).`, sl: `Razčlenitev DDV za ${slAccusative} mora imeti razlog oprostitve DDV (BT-120) ali njegovo kodo (BT-121).` },
            { en: 'Add the exemption clause, such as the article of ZDDV-1, and its VATEX code where there is one.', sl: 'Vpišite klavzulo o oprostitvi, npr. člen ZDDV-1, in po možnosti kodo VATEX.' },
          )
        : explanation(
            { en: `A VAT breakdown in ${en} must not have a VAT exemption reason (BT-120 or BT-121).`, sl: `Razčlenitev DDV za ${slAccusative} ne sme imeti razloga oprostitve DDV (BT-120 ali BT-121).` },
            { en: 'Remove the exemption reason, or use the right VAT category.', sl: 'Odstranite razlog oprostitve ali uporabite pravo kategorijo DDV.' },
          ),
    ),
  };
  for (const place of where) {
    builders[id(place.n)] = fixed(
      explanation(
        category.identifiers === 'none'
          ? { en: `With ${en} on ${place.en}, the invoice must not contain ${identifiers.en}.`, sl: `Kadar je ${sl} uporabljena za: ${place.sl}, račun ne sme vsebovati ${identifiers.sl}.` }
          : { en: `With ${en} on ${place.en}, the invoice needs ${identifiers.en}.`, sl: `Kadar je ${sl} uporabljena za: ${place.sl}, mora račun imeti ${identifiers.sl}.` },
        { en: identifiers.fixEn, sl: identifiers.fixSl },
      ),
    );
  }
  for (const [n, placeEn, placeSl, rateTerm] of [
    [5, 'an invoice line', 'vrstici računa', 'BT-152'],
    [6, 'a document level allowance', 'popustu na ravni dokumenta', 'BT-96'],
    [7, 'a document level charge', 'dajatvi na ravni dokumenta', 'BT-103'],
  ] as const) {
    builders[id(n)] = fixed(
      explanation(
        { en: `In ${placeEn} with ${en}, ${term(rateTerm).en} ${rate.en}.`, sl: `Pri ${placeSl} s kategorijo ${c} (${category.sl}) podatek ${term(rateTerm).sl} ${rate.sl}.` },
        { en: rate.fixEn, sl: rate.fixSl },
      ),
    );
  }
  return builders;
}

const notO = (whatEn: string, whatSl: string): Builder =>
  fixed(
    explanation(
      {
        en: `An invoice with a VAT breakdown not subject to VAT (O) has ${whatEn} in another VAT category; such an invoice can only use category O.`,
        sl: `Račun z razčlenitvijo DDV kategorije O (ni predmet DDV) ima ${whatSl} v drugi kategoriji DDV; tak račun lahko uporablja le kategorijo O.`,
      },
      { en: 'Put everything in category O, or issue separate invoices.', sl: 'Vse postavke uvrstite v kategorijo O ali izdajte ločene račune.' },
    ),
  );

const EXTRA: Readonly<Record<string, Builder>> = {
  'BR-O-11': notO('a VAT breakdown', 'razčlenitev DDV'),
  'BR-O-12': notO('an invoice line', 'vrstico računa'),
  'BR-O-13': notO('a document level allowance', 'popust na ravni dokumenta'),
  'BR-O-14': notO('a document level charge', 'dajatev na ravni dokumenta'),
  'BR-IC-11': fixed(
    explanation(
      {
        en: `An intra-community supply (K) needs ${term('BT-72').en} or the invoicing period (BG-14).`,
        sl: `Dobava znotraj Skupnosti (K) zahteva podatek ${term('BT-72').sl} ali obdobje računa (BG-14).`,
      },
      { en: 'Add the delivery date or the invoicing period.', sl: 'Vpišite datum dobave ali obdobje računa.' },
    ),
  ),
  'BR-IC-12': fixed(
    explanation(
      { en: `An intra-community supply (K) needs ${term('BT-80').en}.`, sl: `Dobava znotraj Skupnosti (K) zahteva podatek ${term('BT-80').sl}.` },
      { en: 'Add the delivery address with its country.', sl: 'Vpišite naslov dobave z državo.' },
    ),
  ),
  'BR-B-01': fixed(
    explanation(
      { en: 'Split payment (VAT category B) is only for domestic Italian invoices, and a country code here is not IT.', sl: 'Razdeljeno plačilo (kategorija DDV B) je le za domače italijanske račune, tu pa koda države ni IT.' },
      { en: 'Use another VAT category.', sl: 'Uporabite drugo kategorijo DDV.' },
    ),
  ),
  'BR-B-02': fixed(
    explanation(
      { en: 'An invoice with split payment (B) must not also use the standard rate (S).', sl: 'Račun z razdeljenim plačilom (B) ne sme uporabljati tudi standardne stopnje (S).' },
      { en: 'Issue separate invoices.', sl: 'Izdajte ločene račune.' },
    ),
  ),
};

const SLOVENIAN: Readonly<Record<string, Builder>> = {
  'SI-VAT-01': fixed(
    explanation(
      {
        en: 'A seller with a Slovenian VAT identifier charges standard rated VAT at 22 %, 9.5 % or 5 %, and this rate is none of them.',
        sl: 'Prodajalec s slovensko identifikacijsko številko za DDV obračuna DDV po stopnji 22 %, 9,5 % ali 5 %, ta stopnja pa ni nobena od njih.',
      },
      { en: 'Use 22, 9.5 or 5.', sl: 'Uporabite 22, 9,5 ali 5.' },
    ),
  ),
  'SI-VAT-02': fixed(
    explanation(
      { en: 'VAT category Z (0 %) cannot be used for supplies in Slovenia: ZDDV-1 has no 0 % rate.', sl: 'Kategorije DDV Z (0 %) ni mogoče uporabiti za dobave v Sloveniji, ker ZDDV-1 ne določa stopnje 0 %.' },
      { en: 'For an exempt supply, use category E with the exemption clause.', sl: 'Za oproščeno dobavo uporabite kategorijo E s klavzulo o oprostitvi.' },
    ),
  ),
  'SI-VAT-03': fixed(
    explanation(
      { en: `The guidance recommends ${term('BT-121').en} as well as the exemption clause.`, sl: `Smernice priporočajo poleg klavzule tudi podatek ${term('BT-121').sl}.` },
      { en: 'Add the VATEX code of the exemption, e.g. VATEX-EU-AE for reverse charge.', sl: 'Vpišite kodo VATEX oprostitve, npr. VATEX-EU-AE za obrnjeno davčno obveznost.' },
    ),
  ),
  'SI-BIZBOX-01': forTerm((missing) => {
    const [absent, given] = [term(missing), term(missing === 'BT-31' ? 'BT-32' : 'BT-31')];
    return explanation(
      {
        en: `The seller gives ${given.en} but not ${absent.en}. EN 16931 accepts either, but bizBox, ZZI's e-SLOG exchange network, rejects an invoice with standard rated VAT (S) unless it has both.`,
        sl: `Prodajalec navaja podatek ${given.sl}, ne pa podatka ${absent.sl}. Za EN 16931 zadošča eden od njiju, bizBox, omrežje ZZI za izmenjavo e-računov e-SLOG, pa zavrne račun z DDV po standardni stopnji (S), ki nima obeh.`,
      },
      { en: `If the invoice goes through bizBox, add ${absent.en}.`, sl: `Če račun pošiljate prek bizBoxa, vpišite podatek ${absent.sl}.` },
    );
  }, 'BT-32'),
};

/** The explanation for each rule, by rule ID. */
export const RULE_EXPLANATIONS: Readonly<Record<string, Builder>> = {
  ...BASIC,
  ...TOTALS,
  ...DECIMALS,
  ...CODES,
  ...Object.fromEntries(CATEGORIES.flatMap((category) => Object.entries(categoryRules(category)))),
  ...EXTRA,
  ...SLOVENIAN,
};

export function explainRule(rule: string, findingTerm: string | undefined): Explanation | undefined {
  return Object.hasOwn(RULE_EXPLANATIONS, rule) ? RULE_EXPLANATIONS[rule]?.(findingTerm) : undefined;
}
