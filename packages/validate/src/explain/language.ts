import { termName } from '@sloval/core';

// Building blocks for explanations in English and Slovene. A term is named by its official name and
// ID; in Slovene the name is quoted as a label, so the sentence never has to decline it.

export interface Localized {
  readonly en: string;
  readonly sl: string;
}

export interface Explanation {
  /** What is wrong, in plain words. */
  readonly message: Localized;
  /** How to put it right. */
  readonly fix: Localized;
}

/** A term by name and ID, e.g. "Buyer name (BT-44)" and "»Naziv kupca« (BT-44)". */
export function term(id: string): Localized {
  const { en, sl } = termName(id);
  return { en: `${en ?? id} (${id})`, sl: `»${sl ?? en ?? id}« (${id})` };
}

export function explanation(message: Localized, fix: Localized): Explanation {
  return { message, fix };
}

/** A term that must be given. */
export function required(id: string): Explanation {
  const name = term(id);
  return explanation({ en: `${name.en} is missing.`, sl: `Manjka podatek ${name.sl}.` }, { en: `Add ${name.en}.`, sl: `Vpišite podatek ${name.sl}.` });
}

/** A term that must be given in each item of a group, e.g. each VAT breakdown. */
export function requiredIn(id: string, group: string): Explanation {
  const name = term(id);
  const each = term(group);
  return explanation(
    { en: `An item of ${each.en} has no ${name.en}.`, sl: `V skupini ${each.sl} manjka podatek ${name.sl}.` },
    { en: `Add ${name.en} to it.`, sl: `Vpišite podatek ${name.sl}.` },
  );
}

/** A code that must come from a code list. */
export function codeFrom(id: string, list: string): Explanation {
  const name = term(id);
  return explanation(
    { en: `${name.en} is not a code from ${list}.`, sl: `Podatek ${name.sl} ni koda iz šifranta ${list}.` },
    { en: `Use a code from ${list}.`, sl: `Uporabite kodo iz šifranta ${list}.` },
  );
}

/** An amount with more than two decimals. */
export function twoDecimals(id: string): Explanation {
  const name = term(id);
  return explanation(
    { en: `${name.en} has more than two decimals, counted as written.`, sl: `Podatek ${name.sl} ima več kot dve decimalni mesti (štejejo zapisana mesta).` },
    {
      en: 'Write it with at most two decimals, and correct the totals that include it.',
      sl: 'Zapišite ga z največ dvema decimalnima mestoma in popravite seštevke, ki ga vključujejo.',
    },
  );
}
