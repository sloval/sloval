import { EN16931_RULES } from '../en16931/rules/index.ts';
import { explanation } from '../explain/language.ts';
import { explainPeppolRule } from '../explain/peppol.ts';
import { explainRule } from '../explain/rules.ts';
import { explainUblSyntaxRule } from '../explain/ubl.ts';
import { validateXml, type Finding, type Severity, type ValidationReport } from '../validate.ts';
import type { KositClient, KositMessage, KositReport } from './client.ts';

// Validation with KoSIT as a second opinion, for the hosted side. Our checks cover the XML, the XSD
// and the EN 16931 rules; KoSIT adds the rules we don't implement: the CEN syntax rules for UBL
// (UBL-CR, UBL-SR, UBL-DT) and Peppol's, the national ones included. Where KoSIT reports an
// EN 16931 rule more often than we do, the extra findings are added too, and a rejection that none
// of our findings explains is an error, so a gap in our checks can't hide a problem.

const SEVERITY: Readonly<Record<KositMessage['level'], Severity>> = { error: 'error', warning: 'warning', information: 'info' };
const IMPLEMENTED: ReadonlySet<string> = new Set(EN16931_RULES.map((rule) => rule.id));

const UBL = 'urn:oasis:names:specification:ubl:schema:xsd:';
const ROOTS: ReadonlySet<string> = new Set([`${UBL}Invoice-2`, `${UBL}CreditNote-2`]);
const COMPONENTS: ReadonlySet<string> = new Set([`${UBL}CommonAggregateComponents-2`, `${UBL}CommonBasicComponents-2`, `${UBL}CommonExtensionComponents-2`]);
const STEP = /^\*:([A-Za-z][A-Za-z0-9]*)\[namespace-uri\(\)='([^']*)'\]\[([1-9]\d*)\]$/;
const ATTRIBUTE = /^@([A-Za-z][A-Za-z0-9]*)$/;

/**
 * KoSIT's location in the readers' form, e.g. "AccountingSupplierParty/Party/EndpointID", except
 * that a first element has no index. Element names come from the document, so the path is read step
 * by step from the root and ends at the first step that isn't UBL's own, and at ext:ExtensionContent,
 * where UBL allows any element: a name chosen by the sender never gets into it.
 */
export function kositLocation(xpath: string): string | undefined {
  const [empty, root, ...steps] = xpath.split('/');
  const rootStep = STEP.exec(root ?? '');
  if (empty !== '' || rootStep?.[2] === undefined || !ROOTS.has(rootStep[2])) return undefined;
  const path: string[] = [];
  for (const step of steps) {
    const element = STEP.exec(step);
    if (element?.[1] !== undefined && element[2] !== undefined && COMPONENTS.has(element[2])) {
      path.push(element[3] === '1' ? element[1] : `${element[1]}[${element[3] ?? ''}]`);
      if (element[1] === 'ExtensionContent') break;
      continue;
    }
    const attribute = ATTRIBUTE.exec(step);
    if (attribute?.[1] !== undefined) path.push(`@${attribute[1]}`);
    break;
  }
  return path.length === 0 ? undefined : path.join('/');
}

/** KoSIT's text without the rule ID it starts with, e.g. "[BR-07]-An Invoice shall …". */
function ruleText(message: KositMessage): string {
  return message.text.replace(/^\[[^\]]*\]-\s*/, '');
}

function kositFinding(message: KositMessage & { readonly code: string }): Finding {
  const text = ruleText(message);
  // Our explanation for an EN 16931, Peppol or CEN UBL syntax rule; for a national rule, KoSIT's text in a generic one.
  const explained =
    explainRule(message.code, undefined) ??
    explainPeppolRule(message.code) ??
    explainUblSyntaxRule(message.code, text) ??
    explanation(
      { en: `Rule ${message.code} is not met: ${text}`, sl: `Pravilo ${message.code} ni izpolnjeno. Besedilo pravila (v angleščini): ${text}` },
      { en: 'Correct the invoice as the rule says.', sl: 'Popravite račun, kot zahteva pravilo.' },
    );
  const xmlPath = message.xpath === undefined ? undefined : kositLocation(message.xpath);
  return {
    rule: message.code,
    severity: SEVERITY[message.level],
    source: 'kosit',
    ...explained,
    ...(xmlPath === undefined ? {} : { xmlPath }),
    ruleText: text,
  };
}

const NO_SCENARIO: Finding = {
  rule: 'KOSIT',
  severity: 'info',
  source: 'kosit',
  ...explanation(
    {
      en: 'The Peppol rules were not run: the specification identifier (BT-24) is not that of Peppol BIS Billing 3.0.',
      sl: 'Pravila Peppol niso bila preverjena: identifikator specifikacije (BT-24) ni identifikator Peppol BIS Billing 3.0.',
    },
    {
      en: 'To send the invoice through Peppol, set BT-24 to urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0.',
      sl: 'Če boste račun poslali prek omrežja Peppol, v BT-24 vpišite urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0.',
    },
  ),
};

const UNREADABLE: Finding = {
  rule: 'KOSIT',
  severity: 'error',
  source: 'kosit',
  ...explanation(
    { en: 'KoSIT could not read the document as XML, although our checks could.', sl: 'KoSIT dokumenta ni mogel prebrati kot XML, čeprav so ga naša preverjanja lahko.' },
    { en: 'Make sure the invoice is well-formed XML in UTF-8.', sl: 'Preverite, da je račun pravilno oblikovan XML v kodiranju UTF-8.' },
  ),
};

const STEP_NAMES: Readonly<Record<string, { readonly en: string; readonly sl: string }>> = {
  'val-xml': { en: 'XML', sl: 'XML' },
  'val-xsd': { en: 'XML Schema', sl: 'sheme XML' },
};

/**
 * KoSIT rejected the document, but none of our findings is an error. KoSIT's own message isn't
 * passed on, because at the XML and XSD steps it can quote the document.
 */
function rejected(report: KositReport): Finding {
  const first = report.messages.find((message) => message.level === 'error');
  const step = STEP_NAMES[first?.step ?? ''] ?? { en: 'Schematron', sl: 'pravil Schematron' };
  return {
    rule: 'KOSIT',
    severity: 'error',
    source: 'kosit',
    ...explanation(
      {
        en: `KoSIT rejected the document at its ${step.en} check, for a reason our checks did not find.`,
        sl: `KoSIT je dokument zavrnil pri preverjanju ${step.sl}, iz razloga, ki ga naša preverjanja niso našla.`,
      },
      {
        en: "Validate the document with KoSIT directly to see its message. It isn't passed on here, because it can quote the document.",
        sl: 'Dokument preverite neposredno z validatorjem KoSIT in si oglejte njegovo sporočilo. Tu ga ne posredujemo, ker lahko navaja vsebino dokumenta.',
      },
    ),
    ...(first?.line === undefined ? {} : { line: first.line }),
  };
}

/**
 * What KoSIT did with the document: ran the Peppol BIS rules (checked), found no scenario for it
 * because its BT-24 isn't Peppol's, couldn't read it, or wasn't asked, since the document is e-SLOG,
 * for which it has no rules, or no UBL at all.
 */
export type KositOutcome = 'checked' | 'no-scenario' | 'unreadable' | 'not-sent';

export interface KositValidationReport extends ValidationReport {
  readonly kosit: KositOutcome;
}

/**
 * Validates like validateXml, then asks KoSIT about a UBL invoice and adds what only KoSIT found.
 * e-SLOG goes to KoSIT not at all, since it has no rules for it. Throws KositError when KoSIT fails.
 */
export async function validateXmlWithKosit(xml: string, kosit: KositClient): Promise<KositValidationReport> {
  const report = validateXml(xml);
  if (report.document !== 'ubl-invoice' && report.document !== 'ubl-creditnote') return { ...report, kosit: 'not-sent' };
  const kositReport = await kosit.validate(xml);
  if (kositReport.scenario === undefined) {
    const unreadable = kositReport.messages.some((message) => message.step === 'val-xml' && message.level === 'error');
    const findings = [...report.findings, unreadable ? UNREADABLE : NO_SCENARIO];
    return { ...report, valid: report.valid && !unreadable, findings, kosit: unreadable ? 'unreadable' : 'no-scenario' };
  }

  // Each of our findings for an EN 16931 rule accounts for one of KoSIT's for the same rule; when
  // KoSIT has more, the ones it lists last are added.
  const ours = new Map<string, number>();
  for (const finding of report.findings) {
    if (finding.source === 'en16931') ours.set(finding.rule, (ours.get(finding.rule) ?? 0) + 1);
  }
  const added: Finding[] = [];
  // Only the Schematron steps: our own checks report the XML and the XSD, and those messages can quote the document.
  for (const message of kositReport.messages) {
    if (!message.step.startsWith('val-sch') || message.code === undefined) continue;
    const left = ours.get(message.code) ?? 0;
    if (IMPLEMENTED.has(message.code) && left > 0) {
      ours.set(message.code, left - 1);
      continue;
    }
    added.push(kositFinding({ ...message, code: message.code }));
  }
  const findings = [...report.findings, ...added];
  if (!kositReport.acceptable && !findings.some((finding) => finding.severity === 'error')) findings.push(rejected(kositReport));
  return { ...report, valid: !findings.some((finding) => finding.severity === 'error'), findings, kosit: 'checked' };
}
