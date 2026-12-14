import { codeFrom, explanation, term, type Explanation } from './language.ts';

// An explanation and a fix, in English and Slovene, for every Peppol BIS Billing 3.0 rule
// (PEPPOL-EN16931-n, PEPPOL-COMMON-n) in Peppol's Schematron, rules/sch/PEPPOL-EN16931-UBL.sch, which
// the tests download (scripts/peppol-sources.ts).
// Only KoSIT checks these. The national rules there (DE-R, DK-R, NL-R and so on) apply to parties in
// those countries and keep KoSIT's text.

const PEPPOL_PROCESS = 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0';
const PEPPOL_SPECIFICATION = 'urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0';

const ALLOWANCE_OR_CHARGE = { en: 'An allowance or charge (BG-20, BG-21, BG-27 or BG-28)', sl: 'Popust ali dajatev (BG-20, BG-21, BG-27 ali BG-28)' };

/** An electronic address Peppol requires. */
const electronicAddress = (id: string, party: { en: string; sl: string }): Explanation => {
  const name = term(id);
  return explanation(
    { en: `${name.en} is missing; Peppol requires it.`, sl: `Manjka podatek ${name.sl}, ki ga Peppol zahteva.` },
    {
      en: `Add the ${party.en}'s Peppol address with its scheme, such as 9949 with a Slovenian VAT number.`,
      sl: `Vpišite naslov Peppol ${party.sl} s shemo, na primer 9949 z identifikacijsko številko za DDV v Sloveniji.`,
    },
  );
};

/** An identifier in a national scheme, in the wrong format. */
const identifierFormat = (scheme: string, name: { en: string; sl: string }): Explanation =>
  explanation(
    { en: `An identifier with scheme ${scheme} (${name.en}) is not in the format the scheme requires.`, sl: `Identifikator s shemo ${scheme} (${name.sl}) ni v obliki, ki jo zahteva ta shema.` },
    { en: 'Check the number, or give it with the scheme it belongs to.', sl: 'Preverite številko ali jo navedite s shemo, ki ji pripada.' },
  );

/** A VAT exemption reason code that belongs to one VAT category. */
const vatexCategory = (code: string, category: string): Explanation => {
  const [reason, categoryCode] = [term('BT-121'), term('BT-118')];
  return explanation(
    {
      en: `A VAT category with ${reason.en} ${code} is not category ${category}.`,
      sl: `Kategorija DDV, ki ima podatek ${reason.sl} enak ${code}, ni kategorija ${category}.`,
    },
    {
      en: `Give ${categoryCode.en} ${category} with ${code}, or the exemption reason code that fits the category.`,
      sl: `S kodo ${code} navedite podatek ${categoryCode.sl} enak ${category} ali uporabite kodo razloga oprostitve, ki ustreza kategoriji.`,
    },
  );
};

export const PEPPOL_EXPLANATIONS: Readonly<Record<string, Explanation>> = {
  'PEPPOL-EN16931-R001': explanation(
    { en: `${term('BT-23').en} is missing; Peppol requires it.`, sl: `Manjka podatek ${term('BT-23').sl}, ki ga Peppol zahteva.` },
    { en: `Set it to ${PEPPOL_PROCESS}.`, sl: `Vpišite ${PEPPOL_PROCESS}.` },
  ),
  'PEPPOL-EN16931-R002': explanation(
    {
      en: `The invoice has more than one ${term('BG-1').en}; Peppol allows one, unless both the seller and the buyer are German.`,
      sl: `Račun ima več kot en podatek ${term('BG-1').sl}; Peppol dovoli le enega, razen če sta prodajalec in kupec iz Nemčije.`,
    },
    { en: 'Join the notes into one.', sl: 'Združite izjave v eno.' },
  ),
  'PEPPOL-EN16931-R003': explanation(
    {
      en: `The invoice has neither ${term('BT-10').en} nor ${term('BT-13').en}; Peppol requires one of them.`,
      sl: `Račun nima ne podatka ${term('BT-10').sl} ne podatka ${term('BT-13').sl}; Peppol zahteva enega od njiju.`,
    },
    {
      en: "Add the reference the buyer gave you for its invoices, or the number of the buyer's order.",
      sl: 'Vpišite referenčno oznako, ki vam jo je kupec dal za svoje račune, ali številko kupčevega naročila.',
    },
  ),
  'PEPPOL-EN16931-R004': explanation(
    { en: `${term('BT-24').en} is not that of Peppol BIS Billing 3.0.`, sl: `Podatek ${term('BT-24').sl} ni identifikator Peppol BIS Billing 3.0.` },
    { en: `Set it to ${PEPPOL_SPECIFICATION}.`, sl: `Vpišite ${PEPPOL_SPECIFICATION}.` },
  ),
  'PEPPOL-EN16931-R005': explanation(
    { en: `${term('BT-6').en} is the same as ${term('BT-5').en}.`, sl: `Podatek ${term('BT-6').sl} je enak podatku ${term('BT-5').sl}.` },
    { en: 'Leave out the VAT accounting currency when it is the invoice currency.', sl: 'Knjižno valuto DDV izpustite, če je enaka valuti računa.' },
  ),
  'PEPPOL-EN16931-R007': explanation(
    { en: `${term('BT-23').en} is not one of the business processes Peppol approves.`, sl: `Podatek ${term('BT-23').sl} ni med poslovnimi procesi, ki jih odobrava Peppol.` },
    { en: `Use ${PEPPOL_PROCESS}, the process for Peppol BIS Billing 3.0.`, sl: `Uporabite ${PEPPOL_PROCESS}, proces za Peppol BIS Billing 3.0.` },
  ),
  'PEPPOL-EN16931-R008': explanation(
    { en: 'The document has an empty element, which Peppol does not allow.', sl: 'Dokument ima prazen element, česar Peppol ne dovoli.' },
    { en: 'Remove elements that have neither a value nor elements inside them.', sl: 'Odstranite elemente, ki nimajo ne vrednosti ne vgnezdenih elementov.' },
  ),
  'PEPPOL-EN16931-R010': electronicAddress('BT-49', { en: 'buyer', sl: 'kupca' }),
  'PEPPOL-EN16931-R020': electronicAddress('BT-34', { en: 'seller', sl: 'prodajalca' }),
  'PEPPOL-EN16931-R040': explanation(
    {
      en: `${ALLOWANCE_OR_CHARGE.en} has an amount that is not its base amount times its percentage divided by 100.`,
      sl: `${ALLOWANCE_OR_CHARGE.sl} ima znesek, ki ni enak osnovi, pomnoženi z odstotkom in deljeni s 100.`,
    },
    { en: 'Correct the amount, the base amount or the percentage.', sl: 'Popravite znesek, osnovo ali odstotek.' },
  ),
  'PEPPOL-EN16931-R041': explanation(
    { en: `${ALLOWANCE_OR_CHARGE.en} has a percentage but no base amount.`, sl: `${ALLOWANCE_OR_CHARGE.sl} ima odstotek, nima pa osnove.` },
    { en: 'Add the base amount the percentage applies to.', sl: 'Vpišite osnovo, na katero se nanaša odstotek.' },
  ),
  'PEPPOL-EN16931-R042': explanation(
    { en: `${ALLOWANCE_OR_CHARGE.en} has a base amount but no percentage.`, sl: `${ALLOWANCE_OR_CHARGE.sl} ima osnovo, nima pa odstotka.` },
    { en: 'Add the percentage, or leave out the base amount.', sl: 'Vpišite odstotek ali izpustite osnovo.' },
  ),
  'PEPPOL-EN16931-R043': explanation(
    { en: `${ALLOWANCE_OR_CHARGE.en} has an indicator that is neither 'true' nor 'false'.`, sl: `${ALLOWANCE_OR_CHARGE.sl} ima oznako, ki ni ne 'true' ne 'false'.` },
    { en: "Write 'true' for a charge and 'false' for an allowance.", sl: "Za dajatev vpišite 'true', za popust 'false'." },
  ),
  'PEPPOL-EN16931-R044': explanation(
    {
      en: `A price has a charge; at price level Peppol allows only ${term('BT-147').en}.`,
      sl: `Cena ima dajatev; na ravni cene Peppol dovoli le podatek ${term('BT-147').sl}.`,
    },
    { en: `Include the charge in the net price, or give it as an ${term('BG-28').en}.`, sl: `Dajatev vključite v neto ceno ali jo navedite v skupini ${term('BG-28').sl}.` },
  ),
  'PEPPOL-EN16931-R046': explanation(
    {
      en: `${term('BT-146').en} is not ${term('BT-148').en} minus ${term('BT-147').en}.`,
      sl: `Podatek ${term('BT-146').sl} ni enak podatku ${term('BT-148').sl}, zmanjšanemu za podatek ${term('BT-147').sl}.`,
    },
    { en: 'Correct the net price, the gross price or the discount.', sl: 'Popravite neto ceno, bruto ceno ali popust.' },
  ),
  'PEPPOL-EN16931-R051': explanation(
    { en: `An amount is in another currency than ${term('BT-5').en}.`, sl: `Znesek je v drugi valuti, kot jo določa podatek ${term('BT-5').sl}.` },
    {
      en: `Give every amount in the invoice currency; only ${term('BT-111').en} is in the VAT accounting currency.`,
      sl: `Vse zneske navedite v valuti računa; le podatek ${term('BT-111').sl} je v knjižni valuti DDV.`,
    },
  ),
  'PEPPOL-EN16931-R053': explanation(
    {
      en: `The invoice must have exactly one tax total that holds ${term('BT-110').en} and the ${term('BG-23').en}.`,
      sl: `Račun mora imeti natanko en skupni znesek davka s podatkom ${term('BT-110').sl} in skupino ${term('BG-23').sl}.`,
    },
    { en: 'Give one tax total, with every VAT breakdown in it.', sl: 'Navedite en skupni znesek davka, ki vsebuje vse razčlenitve DDV.' },
  ),
  'PEPPOL-EN16931-R054': explanation(
    {
      en: `A tax total without VAT breakdowns holds ${term('BT-111').en}: there must be one when ${term('BT-6').en} is given, and none otherwise.`,
      sl: `Skupni znesek davka brez razčlenitev DDV je namenjen podatku ${term('BT-111').sl}: biti mora natanko en, če je naveden podatek ${term('BT-6').sl}, sicer nobeden.`,
    },
    {
      en: 'Give the VAT total in the accounting currency in a tax total of its own when there is a VAT accounting currency, and leave it out otherwise.',
      sl: 'Skupni znesek DDV v knjižni valuti navedite v ločenem skupnem znesku davka, če ima račun knjižno valuto DDV, sicer ga izpustite.',
    },
  ),
  'PEPPOL-EN16931-R055': explanation(
    { en: `${term('BT-110').en} and ${term('BT-111').en} have different signs.`, sl: `Podatka ${term('BT-110').sl} in ${term('BT-111').sl} imata različna predznaka.` },
    { en: 'Make both positive, or both negative.', sl: 'Oba naj bosta pozitivna ali oba negativna.' },
  ),
  'PEPPOL-EN16931-R061': explanation(
    {
      en: `${term('BT-81').en} is direct debit (49 or 59), but ${term('BT-89').en} is missing.`,
      sl: `Podatek ${term('BT-81').sl} označuje direktno obremenitev (49 ali 59), manjka pa podatek ${term('BT-89').sl}.`,
    },
    { en: 'Add the reference of the direct debit mandate.', sl: 'Vpišite referenco pooblastila za direktno obremenitev.' },
  ),
  'PEPPOL-EN16931-R080': explanation(
    { en: `A credit note can have only one ${term('BT-11').en}.`, sl: `Dobropis ima lahko le en podatek ${term('BT-11').sl}.` },
    { en: 'Keep one project reference.', sl: 'Ohranite le eno referenčno številko projekta.' },
  ),
  'PEPPOL-EN16931-R100': explanation(
    { en: `An invoice line has more than one ${term('BT-128').en}.`, sl: `Vrstica računa ima več kot en podatek ${term('BT-128').sl}.` },
    { en: 'Give each line one object identifier at most.', sl: 'Vsaki vrstici navedite največ en identifikator predmeta.' },
  ),
  'PEPPOL-EN16931-R101': explanation(
    {
      en: `An invoice line has a document reference that is not ${term('BT-128').en} (document type code 130).`,
      sl: `Vrstica računa ima sklic na dokument, ki ni podatek ${term('BT-128').sl} (koda vrste dokumenta 130).`,
    },
    { en: "Use a line's document reference only for the line object identifier, with code 130.", sl: 'Sklic na dokument v vrstici uporabite le za identifikator predmeta vrstice, s kodo 130.' },
  ),
  'PEPPOL-EN16931-R110': explanation(
    { en: `${term('BT-134').en} is before ${term('BT-73').en}.`, sl: `Podatek ${term('BT-134').sl} je pred podatkom ${term('BT-73').sl}.` },
    { en: "Keep each line's period within the invoicing period.", sl: 'Obdobje vsake vrstice naj bo znotraj obdobja računa.' },
  ),
  'PEPPOL-EN16931-R111': explanation(
    { en: `${term('BT-135').en} is after ${term('BT-74').en}.`, sl: `Podatek ${term('BT-135').sl} je za podatkom ${term('BT-74').sl}.` },
    { en: "Keep each line's period within the invoicing period.", sl: 'Obdobje vsake vrstice naj bo znotraj obdobja računa.' },
  ),
  'PEPPOL-EN16931-R120': explanation(
    {
      en: `${term('BT-131').en} is not ${term('BT-129').en} times ${term('BT-146').en} divided by ${term('BT-149').en}, plus the line's charges, minus its allowances.`,
      sl: `Podatek ${term('BT-131').sl} ni enak podatku ${term('BT-129').sl}, pomnoženemu s podatkom ${term('BT-146').sl} in deljenemu s podatkom ${term('BT-149').sl}, ki se mu prištejejo dajatve vrstice in odštejejo njeni popusti.`,
    },
    {
      en: 'Correct the line net amount, or the quantity, price, base quantity, allowances or charges it is made of.',
      sl: 'Popravite neto znesek vrstice ali količino, ceno, osnovno količino, popuste oziroma dajatve, iz katerih je izračunan.',
    },
  ),
  'PEPPOL-EN16931-R121': explanation(
    { en: `${term('BT-149').en} is not above zero.`, sl: `Podatek ${term('BT-149').sl} ni večji od nič.` },
    { en: 'Give a base quantity above zero, or leave it out to mean 1.', sl: 'Vpišite količino, večjo od nič, ali jo izpustite, kar pomeni 1.' },
  ),
  'PEPPOL-EN16931-R130': explanation(
    { en: `${term('BT-150').en} differs from ${term('BT-130').en}.`, sl: `Podatek ${term('BT-150').sl} se razlikuje od podatka ${term('BT-130').sl}.` },
    { en: "Use the same unit for both, or leave out the base quantity's unit.", sl: 'Za oba uporabite isto enoto ali izpustite enoto osnovne količine.' },
  ),
  'PEPPOL-EN16931-CL001': explanation(
    { en: "An attached document's MIME code (BT-125-1) is not one Peppol allows.", sl: 'Koda MIME priloženega dokumenta (BT-125-1) ni med kodami, ki jih dovoli Peppol.' },
    { en: 'Attach the document as PDF, PNG, JPEG, CSV, XLSX or ODS.', sl: 'Dokument priložite v obliki PDF, PNG, JPEG, CSV, XLSX ali ODS.' },
  ),
  'PEPPOL-EN16931-CL002': explanation(
    { en: 'An allowance reason code (BT-98 or BT-140) is not from UNTDID 5189.', sl: 'Koda razloga popusta (BT-98 ali BT-140) ni iz šifranta UNTDID 5189.' },
    { en: 'Use a code from UNTDID 5189, or give the reason as text only.', sl: 'Uporabite kodo iz šifranta UNTDID 5189 ali razlog navedite le z besedilom.' },
  ),
  'PEPPOL-EN16931-CL003': explanation(
    { en: 'A charge reason code (BT-105 or BT-145) is not from UNTDID 7161.', sl: 'Koda razloga dajatve (BT-105 ali BT-145) ni iz šifranta UNTDID 7161.' },
    { en: 'Use a code from UNTDID 7161, or give the reason as text only.', sl: 'Uporabite kodo iz šifranta UNTDID 7161 ali razlog navedite le z besedilom.' },
  ),
  'PEPPOL-EN16931-CL006': codeFrom('BT-8', 'UNTDID 2005'),
  'PEPPOL-EN16931-CL007': explanation(
    { en: "An amount's currency is not an ISO 4217 code.", sl: 'Valuta zneska ni koda iz šifranta ISO 4217.' },
    { en: 'Use the three-letter ISO 4217 code, such as EUR.', sl: 'Uporabite tričrkovno kodo ISO 4217, npr. EUR.' },
  ),
  'PEPPOL-EN16931-CL008': explanation(
    {
      en: 'The scheme of an electronic address (BT-34-1 or BT-49-1) is not in the Electronic Address Scheme (EAS) code list.',
      sl: 'Shema elektronskega naslova (BT-34-1 ali BT-49-1) ni v šifrantu shem elektronskih naslovov (EAS).',
    },
    {
      en: 'Use a scheme from the EAS list, such as 9949 for a Slovenian VAT number. E-mail addresses (EM) are not allowed.',
      sl: 'Uporabite shemo iz šifranta EAS, na primer 9949 za identifikacijsko številko za DDV v Sloveniji. E-poštni naslovi (EM) niso dovoljeni.',
    },
  ),
  'PEPPOL-EN16931-F001': explanation(
    { en: 'A date is not written as YYYY-MM-DD.', sl: 'Datum ni zapisan v obliki LLLL-MM-DD.' },
    { en: 'Write dates as YYYY-MM-DD, without a time or time zone.', sl: 'Datume zapišite v obliki LLLL-MM-DD, brez časa in časovnega pasu.' },
  ),
  'PEPPOL-EN16931-P0100': explanation(
    { en: `${term('BT-3').en} is not one Peppol allows for an invoice.`, sl: `Podatek ${term('BT-3').sl} ni med kodami, ki jih Peppol dovoli za račun.` },
    { en: "Use 380 for an invoice, or another code from Peppol's list of invoice type codes.", sl: 'Za račun uporabite 380 ali drugo kodo s seznama Peppol za tipe računov.' },
  ),
  'PEPPOL-EN16931-P0101': explanation(
    { en: `${term('BT-3').en} is not one Peppol allows for a credit note.`, sl: `Podatek ${term('BT-3').sl} ni med kodami, ki jih Peppol dovoli za dobropis.` },
    { en: "Use 381 for a credit note, or another code from Peppol's list of credit note type codes.", sl: 'Za dobropis uporabite 381 ali drugo kodo s seznama Peppol za tipe dobropisov.' },
  ),
  'PEPPOL-EN16931-P0112': explanation(
    {
      en: `${term('BT-3').en} is 326 (partial invoice), 384 (corrected invoice) or 389 (self-billed invoice). This rule allows 326 and 389 only when the seller and the buyer are both German, and 384 only when both are German or both are Slovak. The Slovak exception is new in 3.0.22, which KoSIT's rules don't have yet.`,
      sl: `Podatek ${term('BT-3').sl} je 326 (delni račun), 384 (popravljeni račun) ali 389 (samofakturirani račun). To pravilo dovoli 326 in 389 le, če sta prodajalec in kupec iz Nemčije, 384 pa le, če sta oba iz Nemčije ali oba s Slovaške. Izjema za Slovaško je nova v različici 3.0.22, ki pravila KoSIT še nimajo.`,
    },
    {
      en: `Use 380 for a partial or corrected invoice, and refer to the invoice being corrected in ${term('BT-25').en}. Peppol BIS Billing doesn't take a self-billed invoice (389): its list of invoice type codes (PEPPOL-EN16931-P0100) leaves 389 out.`,
      sl: `Za delni ali popravljeni račun uporabite 380; račun, ki ga popravljate pa navedite v podatku ${term('BT-25').sl}. Samofakturiranega računa (389) Peppol BIS Billing ne sprejme: na njegovem seznamu tipov računa (PEPPOL-EN16931-P0100) kode 389 ni.`,
    },
  ),
  'PEPPOL-EN16931-P0104': vatexCategory('VATEX-EU-G', 'G'),
  'PEPPOL-EN16931-P0105': vatexCategory('VATEX-EU-O', 'O'),
  'PEPPOL-EN16931-P0106': vatexCategory('VATEX-EU-IC', 'K'),
  'PEPPOL-EN16931-P0107': vatexCategory('VATEX-EU-AE', 'AE'),
  'PEPPOL-EN16931-P0108': vatexCategory('VATEX-EU-D', 'E'),
  'PEPPOL-EN16931-P0109': vatexCategory('VATEX-EU-F', 'E'),
  'PEPPOL-EN16931-P0110': vatexCategory('VATEX-EU-I', 'E'),
  'PEPPOL-EN16931-P0111': vatexCategory('VATEX-EU-J', 'E'),
  'PEPPOL-COMMON-R040': explanation(
    { en: 'A GLN (scheme 0088) is not a number with a valid GS1 check digit.', sl: 'GLN (shema 0088) ni številka z veljavno kontrolno števko GS1.' },
    { en: 'Correct the GLN, or give the identifier with the scheme it belongs to.', sl: 'Popravite GLN ali identifikator navedite s shemo, ki ji pripada.' },
  ),
  'PEPPOL-COMMON-R041': identifierFormat('0192', { en: 'Norwegian organisation number', sl: 'norveška organizacijska številka' }),
  'PEPPOL-COMMON-R042': identifierFormat('0184', { en: 'Danish CVR number', sl: 'danska številka CVR' }),
  'PEPPOL-COMMON-R043': identifierFormat('0208', { en: 'Belgian enterprise number', sl: 'belgijska številka podjetja' }),
  'PEPPOL-COMMON-R044': identifierFormat('0201', { en: 'Italian IPA code', sl: 'italijanska koda IPA' }),
  'PEPPOL-COMMON-R045': identifierFormat('0210', { en: 'Italian tax code, Codice Fiscale', sl: 'italijanska davčna številka, Codice Fiscale' }),
  'PEPPOL-COMMON-R046': identifierFormat('9907', { en: 'Italian tax code, Codice Fiscale', sl: 'italijanska davčna številka, Codice Fiscale' }),
  'PEPPOL-COMMON-R047': identifierFormat('0211', { en: 'Italian VAT number, Partita IVA', sl: 'italijanska identifikacijska številka za DDV, Partita IVA' }),
  'PEPPOL-COMMON-R049': identifierFormat('0007', { en: 'Swedish organisation number', sl: 'švedska organizacijska številka' }),
  'PEPPOL-COMMON-R050': identifierFormat('0151', { en: 'Australian Business Number', sl: 'avstralska poslovna številka ABN' }),
  'PEPPOL-COMMON-R052': identifierFormat('0096', { en: 'Danish P number', sl: 'danska številka P' }),
  'PEPPOL-COMMON-R053': identifierFormat('0198', { en: 'Danish SE number', sl: 'danska številka SE' }),
  'PEPPOL-COMMON-R054': identifierFormat('0106', { en: 'Dutch Chamber of Commerce number', sl: 'nizozemska številka gospodarske zbornice' }),
  'PEPPOL-COMMON-R055': identifierFormat('0190', { en: 'Dutch organisation identification number', sl: 'nizozemska identifikacijska številka organizacije' }),
  'PEPPOL-COMMON-R056-1': identifierFormat('9944', { en: 'Dutch VAT number', sl: 'nizozemska identifikacijska številka za DDV' }),
  'PEPPOL-COMMON-R056-2': explanation(
    {
      en: 'A Dutch VAT identifier (starting with NL) is not in the form NL123456789B12.',
      sl: 'Nizozemska identifikacijska številka za DDV (z začetnico NL) ni v obliki NL123456789B12.',
    },
    { en: 'Check the VAT number.', sl: 'Preverite identifikacijsko številko za DDV.' },
  ),
  'PEPPOL-COMMON-R057': identifierFormat('0217', { en: 'Dutch Chamber of Commerce establishment number', sl: 'nizozemska številka poslovne enote pri gospodarski zbornici' }),
};

/** The explanation for a Peppol rule, or undefined for any other code. */
export function explainPeppolRule(rule: string): Explanation | undefined {
  return Object.hasOwn(PEPPOL_EXPLANATIONS, rule) ? PEPPOL_EXPLANATIONS[rule] : undefined;
}
