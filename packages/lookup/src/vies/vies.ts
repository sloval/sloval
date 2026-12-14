// Checks EU VAT numbers with VIES, the European Commission's VAT Information Exchange System, through
// its REST API (described at https://ec.europa.eu/assets/taxud/vow-information/swagger_publicVAT.yaml).
// VIES asks the member state that issued the number, so the answer is only as current as that state's
// register, and a state's service can be down for a while. The error codes are those of the
// Commission's description of the interfaces (docs/sources/lookup/vies-SDEV-VoW-EIS-v1.21.docx,
// Table 8), plus SERVICE_UNAVAILABLE from the SOAP service's WSDL
// (https://ec.europa.eu/taxation_customs/vies/services/checkVatService.wsdl), which also gives the
// form of a VAT number.
//
// A member of a Slovenian VAT group isn't valid under its own number: VIES knows the group's number,
// which company lookups give as `vat.group`. Some member states share the name and address of a
// natural person's number, so a result may hold personal data and must not be logged.

export const VIES_URL = 'https://ec.europa.eu/taxation_customs/vies/rest-api';
const TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 10 * 60_000;
/** VIES answers are a few hundred bytes. */
const MAX_RESPONSE = 64 * 1024;
/** Longer than any name or address VIES gives. */
const MAX_FIELD = 1000;
/** The form of an error code; anything else from VIES isn't repeated. */
const ERROR_CODE = /^[A-Z0-9_-]{1,40}$/;

export interface VatNumberCheck {
  /** The VAT number checked, written together: the country code, then the number. */
  vatNumber: string;
  countryCode: string;
  /** Whether the member state that issued the number has it as a valid VAT number. */
  valid: boolean;
  /** When VIES answered, as VIES gives it. */
  checkedAt: string;
  /** The name and address of a valid number's holder, when the member state shares them. */
  name?: string;
  address?: string;
}

export interface ViesOptions {
  /** The fetch to use; tests pass their own. */
  fetch?: typeof fetch;
  /** VIES's address; the Commission's REST API unless given. */
  baseUrl?: string;
  /** How long to wait for the whole answer, in milliseconds, at most 10 minutes; 30 seconds unless given. */
  timeoutMs?: number;
  /** Cancels the check, which then fails with the code ABORTED. */
  signal?: AbortSignal;
  /** Ask VIES's test service instead, which says 100 is valid and 200 isn't, for checking a setup. */
  testService?: boolean;
}

/** VIES's error codes, whether trying again later may help, and what each means. */
export const VIES_ERRORS: ReadonlyMap<string, { retry: boolean; message: string }> = new Map([
  ['INVALID_INPUT', { retry: false, message: 'VIES refused the request as invalid: the country code is not a member state VIES checks (Greece is EL), or the number is malformed.' }],
  ['VAT_BLOCKED', { retry: false, message: 'VIES blocks checks of this VAT number.' }],
  ['IP_BLOCKED', { retry: false, message: 'VIES blocks checks from this address.' }],
  ['MS_MAX_CONCURRENT_REQ', { retry: true, message: "The member state's service is answering as many requests as it allows. Try again later." }],
  ['GLOBAL_MAX_CONCURRENT_REQ', { retry: true, message: 'VIES is answering as many requests as it allows. Try again later.' }],
  ['MS_UNAVAILABLE', { retry: true, message: "The member state's service is unavailable. Try again later." }],
  ['TIMEOUT', { retry: true, message: "The member state's service didn't answer in time. Try again later." }],
  ['SERVICE_UNAVAILABLE', { retry: true, message: 'VIES is unavailable. Try again later.' }],
  ['VOW-ERR-11', { retry: false, message: 'VIES says a field is missing from the request.' }],
  ['VOW-ERR-2500', { retry: false, message: "VIES says the requester's member state code is invalid." }],
  ['VOW-ERR-2600', { retry: false, message: "The number doesn't have the form VIES expects for its country." }],
  ['VOW-ERR-2700', { retry: false, message: "VIES says the requester's VAT number doesn't have the expected form." }],
  ['IO_ERROR', { retry: true, message: 'VIES failed to read the reply of the member state. Try again later.' }],
  ['TECHNICAL_ERROR', { retry: true, message: 'VIES failed while processing the request. Try again later.' }],
]);

export class ViesError extends Error {
  override name = 'ViesError';
  /** VIES's error code, or ABORTED, UNREACHABLE, HTTP_<status> or UNREADABLE when VIES gave none. */
  readonly code: string;
  /** Whether trying again later may help. */
  readonly retry: boolean;

  constructor(code: string, message: string, retry: boolean, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
    this.retry = retry;
  }
}

/**
 * The country code and number of a VAT number, written together or with spaces, dots or dashes:
 * »SI 8264 6716« or »si82646716«. The country code is required. The number has the form the SOAP
 * service gives, 2 to 12 letters, digits, + or *; a dot is taken as a separator, as in a Belgian
 * »0123.456.789«.
 */
export function splitVatNumber(vatNumber: string): { countryCode: string; number: string } {
  const compact = vatNumber.replace(/[\s.-]/g, '').toUpperCase();
  const match = /^([A-Z]{2})([0-9A-Z+*]{2,12})$/.exec(compact);
  if (match?.[1] === undefined || match[2] === undefined) {
    throw new RangeError('Expected a VAT number with its country code, such as SI12345678.');
  }
  return { countryCode: match[1], number: match[2] };
}

/** VIES writes »---«, an empty string or spaces for what a member state doesn't share. */
function shared(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' && value.trim() !== '---' ? value.trim() : undefined;
}

/** Server errors, rate limits and timeouts may pass; other refusals won't. */
function retryFor(status: number): boolean {
  return status >= 500 || status === 429 || status === 408;
}

/** The answer's text, read up to MAX_RESPONSE. */
async function body(response: Response): Promise<string> {
  if (response.body === null) return '';
  const decoder = new TextDecoder();
  let text = '';
  for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
    text += decoder.decode(chunk, { stream: true });
    if (text.length > MAX_RESPONSE) throw new ViesError('UNREADABLE', 'VIES sent a longer answer than any it should.', true);
  }
  return text + decoder.decode();
}

function errorFrom(status: number, json: unknown): ViesError {
  const wrappers = typeof json === 'object' && json !== null ? (json as { errorWrappers?: unknown }).errorWrappers : undefined;
  const first: unknown = Array.isArray(wrappers) ? wrappers[0] : undefined;
  const code = typeof first === 'object' && first !== null ? (first as { error?: unknown }).error : undefined;
  if (typeof code === 'string' && ERROR_CODE.test(code)) {
    const known = VIES_ERRORS.get(code);
    if (known !== undefined) return new ViesError(code, known.message, known.retry);
    // A code the sources don't list may be one of VIES's limits, which pass; a refused request
    // (HTTP 4xx) won't.
    return new ViesError(code, `VIES answered with an error code sloval doesn't know: ${code}.`, status < 400 || retryFor(status));
  }
  return new ViesError(`HTTP_${String(status)}`, `VIES answered HTTP ${String(status)} without an error code.`, retryFor(status));
}

/** Whether VIES's answer is a check of this number, with its fields in the expected form. */
function readable(answer: Record<string, unknown>, countryCode: string, number: string): boolean {
  const { valid, requestDate, name, address } = answer;
  return (
    typeof valid === 'boolean' &&
    typeof requestDate === 'string' &&
    /^\d{4}-\d{2}-\d{2}T/.test(requestDate) &&
    !Number.isNaN(Date.parse(requestDate)) &&
    (answer['countryCode'] === undefined || answer['countryCode'] === countryCode) &&
    (answer['vatNumber'] === undefined || answer['vatNumber'] === number) &&
    [name, address].every((field) => field === undefined || (typeof field === 'string' && field.length <= MAX_FIELD))
  );
}

/**
 * Checks a VAT number with VIES. Throws a RangeError for a malformed number or option, and a ViesError
 * when VIES can't answer, saying whether trying again later may help.
 */
export async function checkVatNumber(vatNumber: string, options: ViesOptions = {}): Promise<VatNumberCheck> {
  const { countryCode, number } = splitVatNumber(vatNumber);
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMEOUT_MS) throw new RangeError('Expected a timeout of more than 0 milliseconds and at most 10 minutes.');
  let url: URL;
  try {
    url = new URL(`${options.baseUrl ?? VIES_URL}/${options.testService === true ? 'check-vat-test-service' : 'check-vat-number'}`);
  } catch {
    throw new RangeError('Expected baseUrl to be a URL.');
  }
  const signal = options.signal === undefined ? AbortSignal.timeout(timeoutMs) : AbortSignal.any([AbortSignal.timeout(timeoutMs), options.signal]);
  let response: Response;
  let text: string;
  try {
    response = await (options.fetch ?? fetch)(url.href, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ countryCode, vatNumber: number }),
      signal,
    });
    text = await body(response);
  } catch (error) {
    if (error instanceof ViesError) throw error;
    if (options.signal?.aborted === true) throw new ViesError('ABORTED', 'The check was cancelled.', false, { cause: error });
    throw new ViesError('UNREACHABLE', "VIES couldn't be reached or didn't answer in time. Try again later.", true, { cause: error });
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    if (!response.ok) throw new ViesError(`HTTP_${String(response.status)}`, `VIES answered HTTP ${String(response.status)}.`, retryFor(response.status));
    throw new ViesError('UNREADABLE', 'VIES answered with something other than JSON.', true);
  }
  const answer = typeof json === 'object' && json !== null ? (json as Record<string, unknown>) : {};
  if (!response.ok || answer['actionSucceed'] === false) throw errorFrom(response.status, json);
  if (!readable(answer, countryCode, number)) throw new ViesError('UNREADABLE', "VIES's answer isn't a check of this number in the expected form.", true);
  const result: VatNumberCheck = { vatNumber: `${countryCode}${number}`, countryCode, valid: answer['valid'] === true, checkedAt: answer['requestDate'] as string };
  const name = shared(answer['name']);
  const address = shared(answer['address']);
  if (name !== undefined) result.name = name;
  if (address !== undefined) result.address = address;
  return result;
}
