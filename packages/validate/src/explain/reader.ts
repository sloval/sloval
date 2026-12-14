import { Invoice } from '@sloval/core';
import { explanation, required, term, twoDecimals, type Explanation, type Localized } from './language.ts';

// Slovene for the readers' fixed messages, and explanations for model errors: data a reader read
// that doesn't fit the model. A message may name an element or a fixed phrase, never invoice text.

const PHRASES: Readonly<Record<string, string>> = {
  'payment means code': 'kodo plačilnega sredstva',
  'payment means text': 'besedilo plačilnega sredstva',
  'remittance information': 'informacijo o nakazilu',
  'payment due date': 'datum zapadlosti plačila',
};

const EXACT: Readonly<Record<string, string>> = {
  'A second VAT exemption reason code for the same VAT breakdown was not kept.': 'Druga koda razloga oprostitve DDV za isto razčlenitev DDV ni ohranjena.',
  'Not carried: an attribute the official mapping does not use.': 'Ni preneseno: atribut, ki ga uradna preslikava ne uporablja.',
  'Not carried: the official mapping has no business term for this element.': 'Ni preneseno: uradna preslikava za ta element nima poslovnega termina.',
  'Not carried: text between elements.': 'Ni preneseno: besedilo med elementi.',
  'Only the first bank assigned creditor identifier is read; this one was not kept.': 'Prebran je le prvi bančno določen identifikator upnika; ta ni ohranjen.',
  'Only the first payee identifier is read; this one was not kept.': 'Prebran je le prvi identifikator prejemnika plačila; ta ni ohranjen.',
  'The invoice carries a digital signature, which was not checked.': 'Račun ima digitalni podpis, ki ni bil preverjen.',
  'The message header is not that of e-SLOG 2.0 (INVOIC/D/01B/UN).': 'Glava sporočila ni glava e-SLOG 2.0 (INVOIC/D/01B/UN).',
  'This tax category is not in the VAT scheme, which is the only one EN 16931 covers; it is read as a VAT category.':
    'Davčna kategorija ni v shemi DDV, edini, ki jo pokriva EN 16931; prebrana je kot kategorija DDV.',
  'A VAT exemption reason was not kept: the invoice has no exempt VAT breakdown (E, AE, K, G or O).':
    'Razlog oprostitve DDV ni ohranjen: račun nima razčlenitve DDV za oproščeno kategorijo (E, AE, K, G ali O).',
  'A VAT exemption reason was not kept: it cannot be tied to one of the exempt VAT breakdowns.':
    'Razlog oprostitve DDV ni ohranjen: ni ga mogoče pripisati nobeni od razčlenitev DDV za oproščene kategorije.',
};

/** A reader's message in English and Slovene. */
export function readerMessage(message: string): Localized {
  const exact = EXACT[message];
  if (exact !== undefined) return { en: message, sl: exact };
  const repeat = /^Only the first (.+) is read; this repeat was not kept\.$/.exec(message);
  if (repeat?.[1] !== undefined) return { en: message, sl: `Prebrana je le prva ponovitev (${repeat[1]}); ta ni ohranjena.` };
  const differing = /^Only the first (.+) among the payment means is read; this one differs and was not kept\.$/.exec(message);
  if (differing?.[1] !== undefined) {
    return { en: message, sl: `Prebrana je le prva ${PHRASES[differing[1]] ?? differing[1]} med plačilnimi sredstvi; ta se razlikuje in ni ohranjena.` };
  }
  return { en: message, sl: message };
}

type ZodIssue = NonNullable<ReturnType<typeof Invoice.safeParse>['error']>['issues'][number];

export type ModelIssue = readonly [field: string, issue: ZodIssue];

/** The model check's issues for data, each with its field path, so a model error can be explained by its kind. */
export function modelIssues(data: unknown): readonly ModelIssue[] {
  return (Invoice.safeParse(data).error?.issues ?? []).map((issue) => [issue.path.join('.'), issue] as const);
}

/**
 * An explanation for data that doesn't fit the model, from the reader's message and the model check.
 * Names the data chose, such as unknown keys, go in value, never in the message.
 */
export function explainModelError(message: string, findingTerm: string | undefined, issue: ZodIssue | undefined): Explanation & { readonly value?: string } {
  const id = findingTerm ?? '';
  const name = term(id);
  if (message.startsWith('This amount has more than two decimals')) return twoDecimals(id);
  if (message.startsWith("This amount's currency") || message.startsWith("This price's currency")) {
    return explanation(
      { en: `${name.en} is in another currency than the invoice currency (BT-5).`, sl: `Podatek ${name.sl} je v drugi valuti kot račun (BT-5).` },
      { en: 'Give every amount and price in the invoice currency.', sl: 'Vse zneske in cene navedite v valuti računa.' },
    );
  }
  if (message === 'This is not an amount.' || message === 'This amount is too large.') {
    return explanation(
      { en: `${name.en} is not a usable amount.`, sl: `Podatek ${name.sl} ni uporaben znesek.` },
      { en: 'Write the amount as a number with up to two decimals, such as 1234.50.', sl: 'Znesek zapišite kot število z največ dvema decimalnima mestoma, npr. 1234.50.' },
    );
  }
  if (issue?.code === 'invalid_type' && issue.input === undefined) return required(id);
  if (issue?.code === 'too_small') {
    return explanation({ en: `${name.en} is empty.`, sl: `Podatek ${name.sl} je prazen.` }, { en: `Fill in ${name.en}.`, sl: `Izpolnite podatek ${name.sl}.` });
  }
  if (issue?.code === 'unrecognized_keys') {
    return {
      ...explanation(
        { en: "The data has fields the invoice model doesn't know; the value lists them.", sl: 'Podatki imajo polja, ki jih model računa ne pozna; našteta so v vrednosti.' },
        { en: 'Remove them, or use the field names of the model.', sl: 'Odstranite jih ali uporabite imena polj iz modela.' },
      ),
      value: issue.keys.join(', '),
    };
  }
  return explanation(
    { en: `${name.en} has a value the model doesn't accept: ${issue?.message ?? message}`, sl: `Podatek ${name.sl} ima vrednost, ki je model ne sprejme: ${issue?.message ?? message}` },
    {
      en: 'Write it in the expected form: a date as YYYY-MM-DD, a number such as 12.5, an amount with up to two decimals.',
      sl: 'Zapišite ga v pričakovani obliki: datum kot LLLL-MM-DD, število npr. 12.5, znesek z največ dvema decimalnima mestoma.',
    },
  );
}
