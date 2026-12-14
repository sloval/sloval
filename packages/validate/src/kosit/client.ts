import { parseXml, XmlReadError, type XmlTreeNode } from '@sloval/core';

// A client for the KoSIT validator daemon (services/kosit), which runs the EN 16931 and Peppol BIS
// Billing 3.0 Schematron on UBL. It runs on the hosted side only; the rest of validation is offline.

const REPORT = 'http://www.xoev.de/de/validator/varl/1';
const SCENARIOS = 'http://www.xoev.de/de/validator/framework/1/scenarios';
// A report repeats the document in its HTML explanation, so it can be several times its size.
const MAX_REPORT_LENGTH = 100_000_000;

export interface KositMessage {
  /** The validation step: "val-xml", "val-xsd", or "val-sch.n" for each Schematron. */
  readonly step: string;
  readonly level: 'error' | 'warning' | 'information';
  /** The rule, e.g. "BR-07", "UBL-DT-01" or "PEPPOL-EN16931-R001"; parser messages have none. */
  readonly code: string | undefined;
  /**
   * KoSIT's text. A Schematron message is the rule's fixed text; an XML or XSD message can quote
   * the document, so treat it as untrusted.
   */
  readonly text: string;
  readonly xpath?: string;
  readonly line?: number;
  readonly column?: number;
}

export interface KositReport {
  /** KoSIT's assessment: no error, and a scenario applied. */
  readonly acceptable: boolean;
  /** The scenario KoSIT applied; undefined when none did, e.g. for e-SLOG or UBL without Peppol's BT-24. */
  readonly scenario: string | undefined;
  readonly messages: readonly KositMessage[];
}

export class KositError extends Error {
  override name = 'KositError';
}

export interface KositClientOptions {
  /** The daemon's address, e.g. "http://127.0.0.1:8081". */
  readonly url: string;
  /** How long to wait for a report. Default 60 seconds. */
  readonly timeoutMs?: number;
  /** For tests. */
  readonly fetch?: typeof fetch;
}

export interface KositClient {
  /** Validates a UBL invoice. Throws KositError when the daemon can't be reached or fails. */
  validate(xml: string): Promise<KositReport>;
  /** Whether the daemon answers its health check. */
  healthy(): Promise<boolean>;
}

function children(node: XmlTreeNode, namespace: string, name: string): XmlTreeNode[] {
  return node.children.filter((child) => child.namespace === namespace && child.name === name);
}

function attribute(node: XmlTreeNode, name: string): string | undefined {
  return node.attributes.find((each) => each.namespace === '' && each.name === name)?.value;
}

function count(value: string | undefined): number | undefined {
  return value !== undefined && /^\d+$/.test(value) ? Number(value) : undefined;
}

const LEVELS: ReadonlySet<string> = new Set(['error', 'warning', 'information']);

function message(step: string, node: XmlTreeNode): KositMessage {
  const level = attribute(node, 'level') ?? '';
  if (!LEVELS.has(level)) throw new KositError(`KoSIT reported an unknown message level: ${level}`);
  const xpath = attribute(node, 'xpathLocation');
  const line = count(attribute(node, 'lineNumber'));
  const column = count(attribute(node, 'columnNumber'));
  return {
    step,
    level: level as KositMessage['level'],
    code: attribute(node, 'code'),
    text: node.text.trim(),
    ...(xpath === undefined ? {} : { xpath }),
    ...(line === undefined ? {} : { line }),
    ...(column === undefined ? {} : { column }),
  };
}

/** Reads a KoSIT report (VARL 1.0). */
export function readKositReport(xml: string): KositReport {
  let root: XmlTreeNode;
  try {
    root = parseXml(xml, { maxLength: MAX_REPORT_LENGTH });
  } catch (error) {
    if (error instanceof XmlReadError) throw new KositError('KoSIT returned a report that is not readable XML.', { cause: error });
    throw error;
  }
  if (root.namespace !== REPORT || root.name !== 'report') throw new KositError('KoSIT returned something other than a report.');
  const matched = children(root, REPORT, 'scenarioMatched')[0];
  const results = matched ?? children(root, REPORT, 'noScenarioMatched')[0];
  if (results === undefined) throw new KositError('The KoSIT report has no validation results.');
  const scenario = matched === undefined ? undefined : children(matched, SCENARIOS, 'scenario').flatMap((each) => children(each, SCENARIOS, 'name'))[0]?.text.trim();
  const messages = children(results, REPORT, 'validationStepResult').flatMap((step) =>
    children(step, REPORT, 'message').map((node) => message(attribute(step, 'id') ?? '', node)),
  );
  const assessment = children(root, REPORT, 'assessment')[0];
  if (assessment === undefined) throw new KositError('The KoSIT report has no assessment.');
  return { acceptable: children(assessment, REPORT, 'accept').length > 0, scenario, messages };
}

/**
 * The document as sent: a string is sent as UTF-8, so an XML declaration naming another encoding is
 * changed to say UTF-8, or KoSIT would decode it differently from sloval, which reads everything as UTF-8.
 */
function asUtf8(xml: string): string {
  return xml.replace(/^(\uFEFF?<\?xml\s[^?]*?\bencoding\s*=\s*)(["'])[^"']*\2/, '$1"UTF-8"');
}

export function kositClient(options: KositClientOptions): KositClient {
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 60_000;
  const base = options.url.endsWith('/') ? options.url : `${options.url}/`;

  function failure(error: unknown): KositError {
    const timedOut = error instanceof Error && error.name === 'TimeoutError';
    return new KositError(timedOut ? `The KoSIT validator at ${base} did not answer within ${timeoutMs} ms.` : `The KoSIT validator at ${base} could not be reached.`, {
      cause: error,
    });
  }

  /** Sends a request. Reading the answer falls under the same timeout, and fails with KositError too. */
  async function exchange(path: string, init: RequestInit): Promise<{ status: number; ok: boolean; text: () => Promise<string>; discard: () => Promise<void> }> {
    let response: Response;
    try {
      response = await doFetch(new URL(path, base), { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      throw failure(error);
    }
    return {
      status: response.status,
      ok: response.ok,
      text: async () => {
        try {
          return await response.text();
        } catch (error) {
          throw failure(error);
        }
      },
      discard: async () => {
        await response.body?.cancel().catch(() => undefined);
      },
    };
  }

  return {
    async validate(xml) {
      const response = await exchange('', { method: 'POST', headers: { 'Content-Type': 'application/xml; charset=UTF-8' }, body: asUtf8(xml) });
      // 200: acceptable; 406: not acceptable, or no scenario applied; 422: not well-formed XML. Each comes with a report.
      if (![200, 406, 422].includes(response.status)) {
        await response.discard();
        throw new KositError(`The KoSIT validator answered with HTTP ${response.status}.`);
      }
      return readKositReport(await response.text());
    },
    async healthy() {
      try {
        const response = await exchange('server/health', { method: 'GET' });
        return response.ok && (await response.text()).includes('>UP<');
      } catch (error) {
        if (error instanceof KositError) return false;
        throw error;
      }
    },
  };
}
