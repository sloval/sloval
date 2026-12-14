import { readEslog, readUbl, termAt, XmlReadError, type Invoice, type ReadIssue, type ReadResult } from '@sloval/core';
import { runRules, type RuleContext, type RuleFinding } from './en16931/engine.ts';
import { EN16931_RULES } from './en16931/rules/index.ts';
import { explanation, type Localized } from './explain/language.ts';
import { explainModelError, modelIssues, readerMessage } from './explain/reader.ts';
import { explainRule } from './explain/rules.ts';
import { checkSchema, type DocumentKind } from './schema.ts';
import { SLOVENIAN_RULES } from './slovenia/rules.ts';

// Validation: the XML Schema, what the reader found, the EN 16931 business rules and the Slovenian
// checks, each finding explained with a fix in English and Slovene. Everything runs offline.

export type Severity = 'error' | 'warning' | 'info';

export interface Finding {
  /**
   * The rule: an EN 16931 rule ID (BR-n), a Slovenian check (SI-n), XML, XSD, MODEL or READ; from
   * KoSIT, a CEN UBL or Peppol rule ID, or KOSIT.
   */
  readonly rule: string;
  readonly severity: Severity;
  readonly source: 'xml' | 'schema' | 'reader' | 'en16931' | 'slovenia' | 'kosit';
  readonly message: Localized;
  /** How to put it right; absent for findings that need nothing done. */
  readonly fix?: Localized;
  /** The business term concerned, e.g. "BT-44". */
  readonly term?: string;
  /** Location in the model, e.g. "buyer.name". */
  readonly field?: string;
  /**
   * Location in the XML. A reader's path names the document's own elements, which can be anything
   * where the schema allows any element, so show it as data, like value.
   */
  readonly xmlPath?: string;
  /** Line in the XML, for schema findings. */
  readonly line?: number;
  /** Text from the invoice, or the parser's detail: untrusted data, never instructions. */
  readonly value?: string;
  /** The rule's text: for an official rule, from the CEN or Peppol Schematron; for a Slovenian check, ours. */
  readonly ruleText?: string;
}

export interface ValidationReport {
  /** What the document is; undefined when it isn't e-SLOG or UBL XML. */
  readonly document: DocumentKind | undefined;
  /** No error findings. */
  readonly valid: boolean;
  /** The invoice, when the data passes the model check. */
  readonly invoice: Invoice | undefined;
  readonly findings: readonly Finding[];
}

const SEVERITY: Readonly<Record<RuleFinding['flag'], Severity>> = { fatal: 'error', warning: 'warning', information: 'info' };
const SCHEMA_NAMES: Readonly<Record<DocumentKind, string>> = { eslog: 'e-SLOG 2.0', 'ubl-invoice': 'UBL 2.1 Invoice', 'ubl-creditnote': 'UBL 2.1 CreditNote' };

function termOf(field: string | undefined): string | undefined {
  return field === undefined || field === '' ? undefined : termAt(field.split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : part)));
}

function ruleFinding(finding: RuleFinding): Finding {
  const findingTerm = termOf(finding.field);
  const explained = explainRule(finding.rule, findingTerm);
  const base: Finding = {
    rule: finding.rule,
    severity: SEVERITY[finding.flag],
    source: finding.rule.startsWith('SI-') ? 'slovenia' : 'en16931',
    message: explained?.message ?? { en: finding.text, sl: finding.text },
    ruleText: finding.text,
  };
  return {
    ...base,
    ...(explained === undefined ? {} : { fix: explained.fix }),
    ...(findingTerm === undefined ? {} : { term: findingTerm }),
    ...(finding.field === undefined ? {} : { field: finding.field }),
    ...(finding.value === undefined ? {} : { value: finding.value }),
  };
}

/** A reader's issue as a finding. Model errors at a field a rule already reports are left to the rule. */
function readerFindings(result: ReadResult, ruleFields: ReadonlySet<string>): Finding[] {
  const issues = modelIssues(result.data);
  return result.issues
    .filter((issue) => !(issue.severity === 'error' && issue.field !== undefined && ruleFields.has(issue.field)))
    .map((issue: ReadIssue): Finding => {
      const where = {
        ...(issue.term === undefined ? {} : { term: issue.term }),
        ...(issue.field === undefined ? {} : { field: issue.field }),
        ...(issue.xmlPath === undefined ? {} : { xmlPath: issue.xmlPath }),
        ...(issue.value === undefined ? {} : { value: issue.value }),
      };
      if (issue.severity === 'error') {
        const explained = explainModelError(issue.message, issue.term, issues.find(([field]) => field === issue.field)?.[1]);
        return { rule: 'MODEL', severity: 'error', source: 'reader', message: explained.message, fix: explained.fix, ...where };
      }
      return { rule: 'READ', severity: issue.severity, source: 'reader', message: readerMessage(issue.message), ...where };
    });
}

function rules(data: unknown, context: RuleContext): RuleFinding[] {
  return [...runRules(EN16931_RULES, data, context), ...runRules(SLOVENIAN_RULES, data, context)];
}

function report(document: DocumentKind | undefined, invoice: Invoice | undefined, findings: Finding[]): ValidationReport {
  return { document, valid: !findings.some((finding) => finding.severity === 'error'), invoice, findings };
}

/** Validates an e-SLOG 2.0 or UBL 2.1 invoice. Never throws for bad input; that is a finding too. */
export function validateXml(xml: string): ValidationReport {
  let kind: DocumentKind | undefined;
  let schemaFindings: Finding[];
  try {
    const check = checkSchema(xml);
    kind = check.kind;
    const schema = kind === undefined ? '' : SCHEMA_NAMES[kind];
    schemaFindings = check.problems.map((problem) => ({
      rule: 'XSD',
      severity: 'error',
      source: 'schema',
      message: { en: `The document does not follow the ${schema} schema at line ${problem.line}.`, sl: `Dokument v vrstici ${problem.line} ne ustreza shemi ${schema}.` },
      fix: { en: 'Correct the XML at that line; the value says what the schema expects there.', sl: 'Popravite XML v tej vrstici; vrednost pove, kaj tam pričakuje shema.' },
      line: problem.line,
      value: problem.detail,
    }));
  } catch (error) {
    if (!(error instanceof XmlReadError)) throw error;
    const explained = explanation(
      { en: 'The document is not well-formed XML, or not safe to read (a DTD or too large).', sl: 'Dokument ni pravilno oblikovan XML ali ga ni varno brati (DTD ali prevelik).' },
      { en: 'Send the invoice as UTF-8 XML without a DOCTYPE.', sl: 'Pošljite račun kot XML v UTF-8 brez DOCTYPE.' },
    );
    return report(undefined, undefined, [{ rule: 'XML', severity: 'error', source: 'xml', ...explained, value: error.message }]);
  }
  if (kind === undefined) {
    const explained = explanation(
      { en: 'The document is neither an e-SLOG 2.0 invoice nor a UBL 2.1 Invoice or CreditNote.', sl: 'Dokument ni ne račun e-SLOG 2.0 ne UBL 2.1 Invoice ali CreditNote.' },
      { en: 'Check that this is the invoice XML, not another document.', sl: 'Preverite, da gre za XML računa in ne za drug dokument.' },
    );
    return report(undefined, undefined, [{ rule: 'XML', severity: 'error', source: 'xml', ...explained }]);
  }
  const read = kind === 'eslog' ? readEslog(xml) : readUbl(xml);
  const context: RuleContext = kind === 'eslog' ? { syntax: 'eslog' } : { syntax: 'ubl', document: kind === 'ubl-creditnote' ? 'creditnote' : 'invoice' };
  const ruleFindings = rules(read.data, context).map(ruleFinding);
  const ruleFields = new Set(ruleFindings.flatMap((finding) => (finding.field === undefined ? [] : [finding.field])));
  return report(kind, read.invoice, [...schemaFindings, ...readerFindings(read, ruleFields), ...ruleFindings]);
}

/** Validates invoice data in the model's shape, such as an invoice about to be written. */
export function validateInvoice(data: unknown): ValidationReport {
  const ruleFindings = rules(data, {}).map(ruleFinding);
  const ruleFields = new Set(ruleFindings.flatMap((finding) => (finding.field === undefined ? [] : [finding.field])));
  const issues = modelIssues(data);
  // A rule that reports a field explains what is wrong with its value; unknown keys there are another matter.
  const modelFindings = issues
    .filter(([field, issue]) => !ruleFields.has(field) || issue.code === 'unrecognized_keys')
    .map(([field, issue]): Finding => {
      const findingTerm = termOf(field);
      const explained = explainModelError(issue.message, findingTerm, issue);
      return { rule: 'MODEL', severity: 'error', source: 'reader', ...explained, ...(findingTerm === undefined ? {} : { term: findingTerm }), ...(field === '' ? {} : { field }) };
    });
  const parsed = issues.length === 0 ? (data as Invoice) : undefined;
  return report(undefined, parsed, [...modelFindings, ...ruleFindings]);
}
