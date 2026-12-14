import { mod97 } from './mod97.ts';
import { hasErrors, type PaymentProblem } from './problems.ts';

// Payment references by the ZBS rules (v1.4, November 2023, linked in docs/SOURCES.md): SI
// references with the models of §2.2 and their MOD 11 check digits (Annex 3), and RF references
// (ISO 11649) with MOD 97-10 check digits (§3, Annexes 4 and 5).

interface SiModel {
  /** How many parts (P1, P2, P3) the model requires and allows. */
  readonly required: number;
  readonly allowed: number;
  /** The parts each check digit covers, by index. The digit is the last one of the group's last part. */
  readonly checks: readonly (readonly number[])[];
}

const model = (required: number, allowed: number, ...checks: number[][]): SiModel => ({ required, allowed, checks });

// The table in §2.2. For models 21 and 31 it shows P2 without a check digit, but the text below it says
// that P1 and P2 each have one, as in models 18, 19 and the others listed with them. The text is followed.
const SI_MODELS: Readonly<Record<string, SiModel>> = {
  '00': model(1, 3),
  '01': model(1, 3, [0, 1, 2]),
  '02': model(3, 3, [1], [2]),
  '03': model(3, 3, [0], [1], [2]),
  '04': model(3, 3, [0], [2]),
  '05': model(1, 3, [0]),
  '06': model(2, 3, [1, 2]),
  '07': model(2, 3, [1]),
  '08': model(3, 3, [0, 1], [2]),
  '09': model(1, 3, [0, 1]),
  '10': model(2, 3, [0], [1, 2]),
  '11': model(2, 3, [0], [1]),
  '12': model(1, 1, [0]),
  '18': model(2, 3, [0], [1]),
  '19': model(2, 3, [0], [1]),
  '21': model(2, 2, [0], [1]),
  '22': model(2, 2, [0]),
  '23': model(2, 2, [0], [1]),
  '28': model(2, 3, [0], [1]),
  '31': model(2, 2, [0], [1]),
  '32': model(2, 2, [0]),
  '38': model(2, 3, [0], [1]),
  '40': model(2, 3, [0], [1]),
  '41': model(2, 3, [0], [1]),
  '48': model(2, 3, [0], [1]),
  '49': model(2, 3, [0], [1]),
  '51': model(2, 3, [0], [1]),
  '55': model(1, 3, [0]),
  '58': model(2, 3, [0], [1]),
  '99': model(0, 0),
};

/** The SI models of the ZBS rules, in order: "00", "01" … "99". */
export const SI_REFERENCE_MODELS: readonly string[] = Object.keys(SI_MODELS).sort();

/** The model's definition; a key that only the object's prototype has, such as "toString", is no model. */
function siModel(code: string): SiModel | undefined {
  return Object.hasOwn(SI_MODELS, code) ? SI_MODELS[code] : undefined;
}

// §2.1 and §2.2: the content after the model has at most 22 characters, of which at most 20 digits
// and two hyphens; a part has at most 12 digits, except model 12's single part of exactly 13.
const SI_CONTENT_MAX = 22;
const SI_DIGITS_MAX = 20;
const PART_DIGITS_MAX = 12;
const MODEL_12_DIGITS = 13;
// Annex 3 gives weights from 2 to 13, so a check digit covers at most 12 digits.
const WEIGHTED_DIGITS_MAX = 12;
// §3: RF, two check digits and at most 21 letters or digits.
const RF_BODY_MAX = 21;

export type ReferenceKind = 'SI' | 'RF';

export interface ReferenceCheck {
  /** The reference in its electronic form, without spaces. */
  readonly reference: string;
  readonly kind: ReferenceKind | undefined;
  /** An SI reference's model, e.g. "12". */
  readonly model?: string;
  readonly valid: boolean;
  readonly problems: readonly PaymentProblem[];
}

export interface ReferenceCreation {
  /** The reference in its electronic form, when it could be created. */
  readonly reference: string | undefined;
  readonly problems: readonly PaymentProblem[];
}

const error = (code: string, message: string, value?: string): PaymentProblem => ({ code, severity: 'error', message, ...(value === undefined ? {} : { value }) });
const warning = (code: string, message: string, value?: string): PaymentProblem => ({ code, severity: 'warning', message, ...(value === undefined ? {} : { value }) });

/** Removes the spaces of the visual form, e.g. "SI05 19-1235-84503" or "RF45 SBO2 010". */
function electronic(input: string): string {
  return input.replaceAll(' ', '');
}

/**
 * The MOD 11 check digit of Annex 3: each digit times its weight, 2 for the last and one more for each
 * to its left, summed; the digit is 11 minus the sum's remainder by 11, where 10 and 11 become 0. A
 * remainder of 0 gives 0 too, which the rules advise against. Undefined for more than 12 digits, which
 * the weights don't cover.
 */
function mod11(digits: string): { readonly digit: string; readonly zeroRemainder: boolean } | undefined {
  if (digits.length > WEIGHTED_DIGITS_MAX) return undefined;
  let sum = 0;
  for (let index = 0; index < digits.length; index++) sum += Number(digits[digits.length - 1 - index]) * (index + 2);
  const remainder = sum % 11;
  return { digit: String(((11 - remainder) % 11) % 10), zeroRemainder: remainder === 0 };
}

const partNames = (group: readonly number[]): string => group.map((index) => `P${index + 1}`).join('–');

function checkSi(reference: string): ReferenceCheck {
  const result = (problems: PaymentProblem[], siModel?: string): ReferenceCheck => ({
    reference,
    kind: 'SI',
    ...(siModel === undefined ? {} : { model: siModel }),
    valid: !hasErrors(problems),
    problems,
  });
  const match = /^SI(\d{2})([\s\S]*)$/.exec(reference);
  const [, modelCode, content] = match ?? [];
  if (modelCode === undefined || content === undefined) return result([error('model', 'An SI reference has a two-digit model after SI.', reference)]);
  const definition = siModel(modelCode);
  if (definition === undefined) return result([error('model', "The model isn't one of those in the ZBS rules.", modelCode)]);

  const problems: PaymentProblem[] = [];
  if (content.length > SI_CONTENT_MAX) problems.push(error('length', 'An SI reference has at most 22 characters after the model.', content));
  if (!/^[0-9-]*$/.test(content)) return result([...problems, error('characters', 'An SI reference has only digits and hyphens after the model.', content)], modelCode);
  const parts = content === '' ? [] : content.split('-');
  if (parts.includes('')) return result([...problems, error('hyphens', 'Each hyphen separates two parts of the reference.', content)], modelCode);
  if (parts.length > 3) return result([...problems, error('parts', 'An SI reference has at most three parts, separated by two hyphens.', content)], modelCode);

  if (parts.join('').length > SI_DIGITS_MAX) problems.push(error('length', 'An SI reference has at most 20 digits after the model.', content));
  if (parts.length < definition.required || parts.length > definition.allowed) {
    const count = definition.required === definition.allowed ? `${definition.required}` : `${definition.required} to ${definition.allowed}`;
    problems.push(error('parts', `Model ${modelCode} has ${count} part${definition.allowed === 1 ? '' : 's'}.`, content));
  }
  if (modelCode === '12') {
    if (parts[0] !== undefined && parts[0].length !== MODEL_12_DIGITS) {
      problems.push(error('length', 'A model 12 reference has 13 digits after the model, padded with leading zeros.', parts[0]));
    }
  } else {
    for (const [index, part] of parts.entries()) {
      if (part.length > PART_DIGITS_MAX) problems.push(error('length', `P${index + 1} has more than 12 digits.`, part));
    }
  }
  for (const [index, part] of parts.entries()) {
    if (index > 0 && part.length > 1 && part.startsWith('0')) problems.push(error('leading-zero', `P${index + 1} is written without leading zeros.`, part));
  }

  for (const group of definition.checks) {
    const present = group.filter((index) => index < parts.length);
    const digits = present.map((index) => parts[index]).join('');
    if (digits === '') continue;
    const check = mod11(digits.slice(0, -1));
    const name = partNames(present);
    if (check === undefined) {
      problems.push(warning('check-unverifiable', `The check digit of ${name} covers more than the 12 digits the rules give weights for, so it can't be verified.`, digits));
    } else if (check.digit !== digits.slice(-1)) {
      problems.push(error('check-digit', `The check digit of ${name} should be ${check.digit}.`, digits));
    } else if (check.zeroRemainder) {
      problems.push(warning('zero-remainder', `The check digit of ${name} is 0 because the weighted sum divides by 11, which the rules advise against.`, digits));
    }
  }
  return result(problems, modelCode);
}

/** The two check digits of an RF reference with this body (Annex 4). */
function rfCheckDigits(body: string): string {
  return String(98 - mod97(`${body}RF00`)).padStart(2, '0');
}

function checkRf(reference: string): ReferenceCheck {
  const result = (problems: PaymentProblem[]): ReferenceCheck => ({ reference, kind: 'RF', valid: !hasErrors(problems), problems });
  if (!new RegExp(`^RF[0-9]{2}[0-9A-Za-z]{1,${RF_BODY_MAX}}$`).test(reference)) {
    return result([error('format', 'An RF reference has RF, two check digits and 1 to 21 letters or digits.', reference)]);
  }
  // Annex 5: with the first four characters moved to the end, the remainder by 97 is 1. Annex 4 makes
  // the check digits 98 minus a remainder, so 00, 01 and 99, which would also pass, never occur.
  if (mod97(reference.slice(4) + reference.slice(0, 4)) !== 1 || ['00', '01', '99'].includes(reference.slice(2, 4))) {
    return result([error('check-digit', `The check digits should be ${rfCheckDigits(reference.slice(4))}.`, reference)]);
  }
  return result([]);
}

/** Checks an SI or RF payment reference, in its electronic or visual form. */
export function checkReference(input: string): ReferenceCheck {
  const reference = electronic(input);
  if (reference.startsWith('SI')) return checkSi(reference);
  if (reference.startsWith('RF')) return checkRf(reference);
  const problems = [error('prefix', 'A payment reference starts with SI or RF.', input)];
  return { reference, kind: undefined, valid: false, problems };
}

/**
 * Creates an SI reference from a model and its parts, without their check digits: each check digit
 * the model calls for is appended to the last part it covers. Model 12's part is padded with leading
 * zeros to 12 digits before its check digit.
 */
export function createSiReference(modelCode: string, parts: readonly string[]): ReferenceCreation {
  const definition = siModel(modelCode);
  if (definition === undefined) return { reference: undefined, problems: [error('model', "The model isn't one of those in the ZBS rules.", modelCode)] };
  const bad = parts.find((part) => !/^[0-9]+$/.test(part));
  if (bad !== undefined) return { reference: undefined, problems: [error('characters', 'Each part of an SI reference has only digits.', bad)] };
  if (modelCode === '12' && parts[0] !== undefined && parts[0].length > MODEL_12_DIGITS - 1) {
    return { reference: undefined, problems: [error('length', 'A model 12 reference has at most 12 digits before its check digit.', parts[0])] };
  }

  const withChecks = modelCode === '12' && parts[0] !== undefined && parts.length === 1 ? [parts[0].padStart(MODEL_12_DIGITS - 1, '0')] : [...parts];
  for (const group of definition.checks) {
    const present = group.filter((index) => index < withChecks.length);
    const last = present.at(-1);
    if (last === undefined) continue;
    const digits = present.map((index) => withChecks[index]).join('');
    const check = mod11(digits);
    if (check === undefined) {
      const message = `The check digit of ${partNames(present)} would cover more than the 12 digits the rules give weights for. Use shorter parts.`;
      return { reference: undefined, problems: [error('check-unverifiable', message, digits)] };
    }
    withChecks[last] = `${withChecks[last] ?? ''}${check.digit}`;
  }
  const checked = checkSi(`SI${modelCode}${withChecks.join('-')}`);
  return { reference: checked.valid ? checked.reference : undefined, problems: checked.problems };
}

/** Creates an RF reference (ISO 11649) from up to 21 letters and digits that identify the payment. */
export function createRfReference(body: string): ReferenceCreation {
  const compact = electronic(body);
  if (!new RegExp(`^[0-9A-Za-z]{1,${RF_BODY_MAX}}$`).test(compact)) {
    return { reference: undefined, problems: [error('format', 'An RF reference identifies the payment with 1 to 21 letters or digits.', body)] };
  }
  return { reference: `RF${rfCheckDigits(compact)}${compact}`, problems: [] };
}

/** The visual form of a reference: "SI05 19-1235-84503", or an RF reference in groups of four. */
export function formatReference(reference: string): string {
  const compact = electronic(reference);
  if (compact.startsWith('SI')) return `${compact.slice(0, 4)} ${compact.slice(4)}`.trim();
  return compact.replace(/(.{4})(?=.)/g, '$1 ');
}
