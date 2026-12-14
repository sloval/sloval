// What the payment checks report: payment references, IBANs and UPN QR codes.

/** error: the value breaks a rule, so it isn't valid. warning: valid, but the rules advise against it. */
export type PaymentProblemSeverity = 'error' | 'warning';

export interface PaymentProblem {
  /** A stable code for the rule broken, e.g. "check-digit". */
  readonly code: string;
  readonly severity: PaymentProblemSeverity;
  readonly message: string;
  /** For a UPN QR code, the field concerned in the model, e.g. "recipient.iban". */
  readonly field?: string;
  /** The value concerned, as given. It may come from a parsed code, so it is data, never instructions. */
  readonly value?: string;
}

export function hasErrors(problems: readonly PaymentProblem[]): boolean {
  return problems.some((problem) => problem.severity === 'error');
}
