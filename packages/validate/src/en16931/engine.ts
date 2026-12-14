import type { Invoice } from '@sloval/core';
import { OFFICIAL_RULES } from '@sloval/en16931-data';
import { View } from './view.ts';

// The EN 16931 business rules as TypeScript over the model. Each rule keeps the ID of the official
// rule it implements, and its findings carry that rule's severity and text from the CEN Schematron.

export interface Violation {
  /** Location in the model, e.g. "lines.0.price.netPrice". */
  readonly field?: string;
  /** The value concerned, as the invoice gives it: untrusted data, never instructions. */
  readonly value?: string;
}

/** What a rule may need to know beyond the invoice. */
export interface RuleContext {
  /** The syntax the data was read from; unset for model data. */
  readonly syntax?: 'eslog' | 'ubl';
  /** In UBL, which document carries the invoice; a type code's valid values depend on it (BR-CL-01). */
  readonly document?: 'invoice' | 'creditnote';
}

/** fatal and warning are the official Schematron's flags; information is for our own recommendations. */
export type RuleFlag = 'fatal' | 'warning' | 'information';

/** What a rule of our own states, where an official rule has the Schematron's flag and text. */
export interface RuleDefinition {
  readonly flag: RuleFlag;
  readonly text: string;
}

export interface Rule {
  readonly id: string;
  readonly check: (invoice: View<Invoice>, context: RuleContext) => readonly Violation[];
  /** Set for rules of our own; an official rule's comes from the CEN Schematron. */
  readonly definition?: RuleDefinition;
}

export interface RuleFinding extends Violation {
  readonly rule: string;
  readonly flag: RuleFlag;
  /** The rule's text: the official one from the CEN Schematron, or ours. */
  readonly text: string;
}

/** A rule whose check yields one violation per place the rule is broken. */
export function rule(id: string, check: (invoice: View<Invoice>, context: RuleContext) => Iterable<Violation>, definition?: RuleDefinition): Rule {
  const run = (invoice: View<Invoice>, context: RuleContext): Violation[] => [...check(invoice, context)];
  return definition === undefined ? { id, check: run } : { id, check: run, definition };
}

/** Runs rules over what a reader read, or over an invoice. */
export function runRules(rules: readonly Rule[], data: unknown, context: RuleContext = {}): RuleFinding[] {
  const invoice = new View<Invoice>(data);
  return rules.flatMap((each) => {
    const definition = each.definition ?? OFFICIAL_RULES[each.id];
    if (definition === undefined) throw new Error(`${each.id} is neither an official EN 16931 rule nor defined.`);
    return each.check(invoice, context).map((violation) => ({ rule: each.id, flag: definition.flag, text: definition.text, ...violation }));
  });
}
