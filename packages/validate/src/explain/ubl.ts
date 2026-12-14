import { explanation, type Explanation } from './language.ts';

// Explanations for the CEN syntax rules for UBL (UBL-CR, UBL-SR, UBL-DT in CEN-EN16931-UBL.sch),
// which only KoSIT checks. There are about 750, mostly of one kind each, so a family shares one
// explanation around the rule's official text, which is fixed text from the Schematron.

const SPECIFIC: Readonly<Record<string, Explanation>> = {
  'UBL-DT-01': explanation(
    { en: 'An amount has more than two decimals.', sl: 'Znesek ima več kot dve decimalni mesti.' },
    {
      en: 'Write it with at most two decimals, and correct the totals that include it.',
      sl: 'Zapišite ga z največ dvema decimalnima mestoma in popravite seštevke, ki ga vključujejo.',
    },
  ),
  'UBL-DT-06': explanation(
    { en: 'An attached document (BT-125) has no MIME code (BT-125-1).', sl: 'Priloženi dokument (BT-125) nima kode MIME (BT-125-1).' },
    { en: 'Add the MIME code, such as application/pdf.', sl: 'Dodajte kodo MIME, npr. application/pdf.' },
  ),
  'UBL-DT-07': explanation(
    { en: 'An attached document (BT-125) has no file name (BT-125-2).', sl: 'Priloženi dokument (BT-125) nima imena datoteke (BT-125-2).' },
    { en: 'Add the file name.', sl: 'Dodajte ime datoteke.' },
  ),
};

/** The explanation for a CEN UBL syntax rule, around its official text, or undefined for any other code. */
export function explainUblSyntaxRule(rule: string, text: string): Explanation | undefined {
  if (Object.hasOwn(SPECIFIC, rule)) return SPECIFIC[rule];
  if (/^UBL-DT-\d+$/.test(rule)) {
    return explanation(
      { en: `An element has an attribute EN 16931 doesn't use in UBL: ${text}`, sl: `Element ima atribut, ki ga EN 16931 v UBL ne uporablja. Besedilo pravila (v angleščini): ${text}` },
      { en: 'Leave the attribute out; a receiver may ignore it.', sl: 'Atribut izpustite; prejemnik ga lahko prezre.' },
    );
  }
  if (/^UBL-CR-\d+$/.test(rule)) {
    return explanation(
      { en: `The invoice includes something EN 16931 doesn't use in UBL: ${text}`, sl: `Račun vsebuje podatek, ki ga EN 16931 v UBL ne uporablja. Besedilo pravila (v angleščini): ${text}` },
      {
        en: 'Leave it out, or carry the information in a business term EN 16931 has, such as a note.',
        sl: 'Izpustite ga ali podatek navedite v poslovnem terminu, ki ga EN 16931 ima, na primer v izjavi na računu.',
      },
    );
  }
  if (/^UBL-SR-\d+$/.test(rule)) {
    return explanation(
      { en: `An element breaks a UBL rule of EN 16931: ${text}`, sl: `Element krši pravilo EN 16931 za UBL. Besedilo pravila (v angleščini): ${text}` },
      {
        en: 'Correct the element as the rule says; most of these rules allow an element only once.',
        sl: 'Popravite element, kot zahteva pravilo; večina teh pravil dovoli element le enkrat.',
      },
    );
  }
  return undefined;
}
