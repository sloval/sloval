import { ZIERDED_ARTICLES } from './zierded.generated.ts';
import type { ZierdedArticle } from './zierded-types.ts';

// ZIERDED, the Act that makes e-invoices the only way to invoice between Slovenian businesses from
// 1 January 2028, as topics an agent can read: an English summary of what the Act says, then the
// articles it relies on, word for word in Slovene. Each summary cites its articles, and a test requires
// the topic to quote exactly the articles its summary cites. The summaries are ours; the Act applies.

export type { ZierdedArticle, ZierdedText } from './zierded-types.ts';
export { ZIERDED_ARTICLES };

/** Where the topics live: `sloval://zierded`, then `/<topic id>`, and `/text` for the whole Act. */
export const ZIERDED_URI = 'sloval://zierded';

/** The Act's page in PISRS, the national legal database. */
export const ZIERDED_PISRS_URL = 'https://pisrs.si/pregledPredpisa?id=ZAKO9033';

/**
 * When the topics were last checked against PISRS, which then listed only the Act's original text, with
 * no amendment and no implementing regulation. When PISRS lists more, update the topics and this date.
 */
export const ZIERDED_CHECKED = '2026-12-04';

export interface ComplianceTopic {
  readonly id: string;
  readonly title: string;
  /** One sentence on what the topic covers, for listings. */
  readonly description: string;
  /** Markdown, in English, citing the articles it relies on as »Art. n«. */
  readonly summary: string;
  /** The articles the summary cites, which the topic quotes. */
  readonly articles: readonly number[];
}

const READING = "**sloval's reading:**";

export const ZIERDED_TOPICS: readonly ComplianceTopic[] = [
  {
    id: 'dates',
    title: 'Dates',
    description: 'When the Act came into force, and when its parts apply.',
    summary: `The National Assembly adopted ZIERDED on 23 October 2025, as the Act's closing lines say, and it was published in Uradni list RS, št. 85/25, on 6 November 2025.

- **6 December 2025:** the Act came into force, on the thirtieth day after it was published (Art. 28).
- **6 December 2026:** the minister of finance's deadline for the implementing regulations the Act calls for, twelve months after it came into force (Art. 27).
- **1 April 2027:** chapter 4, on e-invoice providers (ponudniki e-poti), applies (Art. 28).
- **1 October 2027:** the list of e-invoice providers is set up (Art. 26).
- **1 January 2028:** the rest of the Act applies (Art. 28). From then on, business entities exchange only e-invoices for the goods and services they supply to each other in Slovenia (Art. 7).`,
    articles: [7, 26, 27, 28],
  },
  {
    id: 'scope',
    title: 'Who and what it covers',
    description: 'Which businesses must exchange e-invoices, which documents count, and what is left out.',
    summary: `The Act governs the exchange of electronic invoices and other electronic documents. It also brings into Slovenian law the parts of Council Directive (EU) 2025/516 (VAT in the digital age) on e-invoices for supplies in Slovenia and on the consent of a recipient established here (Art. 1).

**Who.** The duty binds business entities (poslovni subjekti): every unit in the Slovenian Business Register (PRS), and natural persons who carry on an activity without being sole traders under the Companies Act (Art. 2).

**The duty.** Whatever the VAT act allows about paper or electronic invoices, business entities exchange only e-invoices for the supplies of goods and services they make to each other in Slovenia (Art. 7).

**What an e-invoice is.** An invoice, or another equivalent bookkeeping document whatever it is called (a credit note, a debit note, an advance invoice, a payment request, a statement of negative interest and the like), that is issued, sent and received in a structured electronic form allowing automatic and electronic processing, and replaces a paper invoice (Art. 2). ${READING} a PDF or a scanned image isn't such a structured form, so it isn't an e-invoice.

**Not covered.** Documents issued in bulk for VAT-exempt financial services instead of an invoice, such as settlements, payment instruments, statements and notices (Art. 3).

**The public sector.** The Act applies to budget users and to contracting authorities, concession grantors and public partners (naročniki) too, unless the act on payment and public finance services says otherwise (Art. 4). Budget users exchange e-invoices through UJP (Art. 10).

**Foreign businesses.** ${READING} the duty binds business entities as the Act defines them, for supplies made in Slovenia (Art. 2, Art. 7). A foreign company that isn't in the Slovenian Business Register isn't one, so the Act doesn't oblige it, or the Slovenian business it deals with, to exchange e-invoices.

Consumers have rules of their own: see ${ZIERDED_URI}/consumers.`,
    articles: [1, 2, 3, 4, 7, 10],
  },
  {
    id: 'formats',
    title: 'Formats',
    description: 'The standards e-invoices may use, who publishes them, and who converts between them.',
    summary: `**E-invoices** are exchanged in one of these (Art. 5):

1. e-SLOG, the national standard, aligned with the European standard (Art. 2);
2. a syntax that complies with the European standard for e-invoices and is on the list in the European Commission's implementing decision in force at the time;
3. another internationally recognised standard, if the issuer and the recipient (or consumer) agreed on it beforehand in their contract.

Business entities may use any of them (Art. 7). With FURS's free app, only the first two (Art. 7).

**Other e-documents**, such as orders, are exchanged in e-SLOG, or in another internationally recognised standard agreed on beforehand (Art. 5).

**Who publishes them.** GZS publishes the internationally recognised standards on its website, and the latest version of e-SLOG once the national e-invoice forum has confirmed it (Art. 5).

**Different standards.** When the issuer and the recipient or consumer use different standards, the issuer's provider converts the e-invoice faithfully from the issuer's syntax into the one the recipient or consumer receives (Art. 5). The data on the conversion are kept for two years (Art. 19).

**Content.** An e-invoice carries the data that the rules on an invoice's mandatory content require (Art. 6).

sloval writes and reads e-SLOG 2.0 and Peppol BIS Billing 3.0 UBL, converts between them, and checks them against EN 16931 (\`invoice_create\`, \`invoice_parse\`, \`invoice_convert\`, \`invoice_validate\`).`,
    articles: [2, 5, 6, 7, 19],
  },
  {
    id: 'channels',
    title: 'How e-invoices are exchanged',
    description: "Providers, Peppol, direct exchange and FURS's free app; why email is out.",
    summary: `**Channels.** Business entities exchange e-invoices and e-documents through providers on UJP's list (ponudniki e-poti), over the Peppol network or through its certified access points, or through their own systems for direct exchange. Not by email: e-invoices may not be exchanged by email between business entities and providers (Art. 9).

**A provider for everyone.** Every business entity must have at least one provider of its choice, and the Act makes no exception for those that exchange e-invoices over Peppol or directly; for one that uses FURS's app, UJP does that job. A business entity may use several providers, unless the Act says otherwise. If its receiving and sending service takes e-invoices from a provider on its behalf, that provider counts as its own (Art. 9).

**Direct exchange** needs the consent of both the issuer and the recipient, and both must meet five of the providers' duties: a unique identification number for each e-invoice, secure and reliable exchange, an authentic origin and content kept intact in transit, automatic delivery receipts, and delivery by the next working day (Art. 9, Art. 17).

**FURS's free app.** For small volumes, a business entity may send and receive e-invoices with the free app of FURS, the tax administration, meant for those with few, simple or repeating transactions (Art. 9, Art. 11). It works through UJP, with an envelope that carries the sender's and the recipient's identification, the e-invoice's origin, the payment data and data on the attachments, and the minister of finance sets out how it works (Art. 11).

**Budget users** exchange e-invoices through UJP, their single entry and exit point (Art. 10).

The providers' other duties are in ${ZIERDED_URI}/providers.`,
    articles: [9, 10, 11, 17],
  },
  {
    id: 'consumers',
    title: 'Consumers',
    description: 'Sending e-invoices to consumers: prior agreement, a readable copy, paper on request.',
    summary: `- A business entity sends a consumer e-invoices and e-documents only if they explicitly agreed to it beforehand, and the business bears the burden of proving that agreement (Art. 8).
- It attaches a visualisation of the e-invoice, in a standard format that lets the consumer see its content (Art. 8).
- The consumer may ask at any time for invoices and documents on paper, and bears the burden of proving the request (Art. 8).
- Consumers may receive e-invoices through receiving services, by email, or in the business's app (Art. 8). Between business entities, email isn't allowed: see ${ZIERDED_URI}/channels.
- Unless the consumer receives them by email or in the business's app, the business makes sure the consumer's receiving service can connect to it, and those services connect free of charge (Art. 8).

The Market Inspectorate supervises these rules (Art. 23). Sending an e-invoice to a consumer without the prior explicit agreement, without the visualisation, or not issuing one on paper when asked, is fined €500 to €1,500 for a legal person, €100 to €500 for a sole trader or self-employed individual, and €50 to €250 for the responsible person (Art. 25).`,
    articles: [8, 23, 25],
  },
  {
    id: 'providers',
    title: 'E-invoice providers and their list',
    description: "UJP's list of e-invoice providers and recipients, how providers get on it, and their duties.",
    summary: `The chapter on providers applies from 1 April 2027 (Art. 28), and UJP sets up the list on 1 October 2027 (Art. 26).

**The list.** UJP keeps the list of e-invoice providers (seznam ponudnikov e-poti) and publishes it on its website, and providers get its data free of charge (Art. 12). For each provider it holds at least: a code UJP assigns, its registration number if it is in the Slovenian Business Register, its name and address, whether it receives or sends e-invoices, its list of recipients if it receives them, and where it publishes its terms of service. For each recipient it holds at least the name, registration number, tax number and the standard it receives e-invoices in. For a provider and its recipients, it may also hold a bank account number, BIC and other routing data UJP approves. UJP is on the list as the single entry and exit point for budget users and for users of FURS's app (Art. 12).

**Getting on it.** UJP enters a provider by decision, on application, when it ensures the quality of service the Act requires and has passed UJP's tests of exchanging e-invoices, receipts and list data. Its decisions can't be appealed, only taken to an administrative dispute (Art. 13). UJP removes a provider on its request, or when it ceases to exist or stops meeting the requirements, and that decision can't be appealed either, only taken to an administrative dispute (Art. 14). The general administrative procedure act applies, unless this Act says otherwise (Art. 15).

**Keeping recipients up to date.** A provider reports a new recipient, a removed one, or a change in the standard a recipient receives in, to UJP by the next working day. A recipient that a provider other than its own lists can ask that provider, and then UJP, to remove it (Art. 16).

**Duties.** A provider publishes its terms of service; gives each e-invoice a unique identification number; exchanges e-invoices securely and reliably; ensures their origin is authentic and their content intact in transit; connects openly with the other providers, so that users of different providers and standards can exchange e-invoices; exchanges delivery receipts automatically, and acceptance or rejection messages; delivers by the next working day; and reports force majeure as soon as it can (Art. 17).

**Without being on the list.** Providing e-invoice exchange without being on the list is fined €1,000 to €3,000 for a legal person, €500 to €1,500 for a sole trader or self-employed individual, and €100 to €500 for the responsible person (Art. 24).

${READING} sloval doesn't exchange e-invoices itself: it writes, reads, checks and converts them and makes UPN QR codes, and sending goes through a provider on UJP's list.`,
    articles: [12, 13, 14, 15, 16, 17, 24, 26, 28],
  },
  {
    id: 'records',
    title: 'Keeping e-invoices, and personal data',
    description: 'Who keeps e-invoices, traffic data and receipts, and for how long; personal data in e-invoices.',
    summary: `**E-invoices.** Every issuer and recipient, except consumers, keeps its e-invoices as the VAT and accounting rules require. FURS keeps those sent or received with its app for five years from their issue or receipt. The issuer's provider deletes an e-invoice once it has the delivery receipt, and the recipient's provider once it has delivered it, unless they agreed with their user to keep it for a set time (Art. 18).

**Traffic data and receipts.** Providers, UJP, and business entities that exchange e-invoices directly keep the traffic data of the e-invoices exchanged, and the data on any conversion, for two years, and the delivery and other receipts for five years. Traffic data are the e-invoice's identification number, the dates it was sent and received, the identification of the issuer and the recipient (at least their tax numbers; for a consumer, an email address, bank account number or tax number) and the delivery data. The act on documentary and archival material doesn't apply to them (Art. 19).

**Personal data.** The personal data an e-invoice holds about a seller who is a natural person carrying on an activity are their name, address, contact details and tax number, and about a payee who is a natural person, their name, address and bank account number. The Act also lists the personal data FURS's app and an e-invoice's envelope process: a consumer's email address, bank account number or tax number, and the bank account and tax number of an issuer who is a natural person carrying on an activity (Art. 20).

When an e-invoice goes through FURS's app, FURS, UJP, the issuer and both providers are joint controllers of consumers' personal data in the exchange and in keeping the traffic data and receipts; otherwise both providers and the issuer are. For an issuer who is a natural person carrying on an activity, UJP, FURS and the providers are joint controllers of that person's data. The issuer collects consumers' data and answers for its accuracy. A request to access, supplement, correct, block or delete personal data that reaches FURS or a provider is sent to the issuer within three working days, and personal data in an exchanged e-invoice or receipt can't be supplemented, corrected, blocked or deleted at FURS or a provider, except deleted once it has been kept for as long as required (Art. 21).

**Public information.** Data on e-invoices that are public information are available, on request, from the issuers and recipients that the access to public information act binds (Art. 22).`,
    articles: [18, 19, 20, 21, 22],
  },
  {
    id: 'fines',
    title: 'Supervision and fines',
    description: 'Who supervises the Act, and the fines for breaking it.',
    summary: `**Supervision.** UJP supervises how e-invoices are exchanged, the providers and their list, and the keeping of traffic data and receipts; FURS, the tax administration, the duty to exchange only e-invoices; and the Market Inspectorate the rules for consumers (Art. 23).

**Fines** (Art. 24) for:

- not exchanging only e-invoices with other business entities;
- exchanging e-invoices other than through providers, Peppol or direct exchange (see ${ZIERDED_URI}/channels);
- providing e-invoice exchange without being on UJP's list of providers;
- not keeping the traffic data, conversion data and receipts for as long and in the way required.

They are €1,000 to €3,000 for a legal person, €500 to €1,500 for a sole trader or self-employed individual, and €100 to €500 for the responsible person of either, or in a state body or local community.

**Consumer rules.** Sending an e-invoice to a consumer without prior explicit agreement or without the visualisation, or not issuing one on paper when asked, is fined €500 to €1,500 for a legal person, €100 to €500 for a sole trader or self-employed individual, and €50 to €250 for the responsible person (Art. 25).`,
    articles: [23, 24, 25],
  },
];

/** An article of the Act by its number. */
export function zierdedArticle(number: number): ZierdedArticle | undefined {
  return ZIERDED_ARTICLES.find((article) => article.number === number);
}

/** An article as Markdown: its number and title as a heading, then its paragraphs and points as the Act writes them. */
export function zierdedArticleMarkdown(article: ZierdedArticle): string {
  return [`### ${article.number}. člen (${article.title})`, ...article.text.map(({ text }) => text)].join('\n\n');
}

const SOURCE = `Source: ZIERDED, Uradni list RS, št. 85/25 (${ZIERDED_PISRS_URL}). The articles are quoted from PISRS's text, which is word for word the Uradni list's. sloval's summaries aren't legal advice; where a summary and the Act differ, the Act applies.`;

/** A topic as Markdown: its summary, then the articles it cites, quoted in Slovene. */
export function zierdedTopicMarkdown(topic: ComplianceTopic): string {
  const articles = topic.articles.map((number) => {
    const article = zierdedArticle(number);
    if (!article) throw new RangeError(`ZIERDED has no Art. ${number}`);
    return zierdedArticleMarkdown(article);
  });
  return [`# ZIERDED: ${topic.title}`, topic.summary, '## The articles, in Slovene', ...articles, '---', SOURCE].join('\n\n') + '\n';
}

/** The overview: what the Act is, its topics, and what PISRS listed when they were last checked. */
export function zierdedIndexMarkdown(): string {
  return (
    [
      '# ZIERDED: the e-invoicing act',
      'ZIERDED, the Act on the exchange of electronic invoices and other electronic documents (Zakon o izmenjavi elektronskih računov in drugih elektronskih dokumentov), Uradni list RS, št. 85/25. From 1 January 2028, business entities exchange only e-invoices for the goods and services they supply to each other in Slovenia.',
      "Each topic summarises part of the Act in English, then quotes the articles it relies on in Slovene. The summaries are sloval's and aren't legal advice; where a summary and the Act differ, the Act applies.",
      '## Topics',
      [
        ...ZIERDED_TOPICS.map((topic) => `- [${topic.title}](${ZIERDED_URI}/${topic.id}): ${topic.description}`),
        `- [The whole Act](${ZIERDED_URI}/text): all ${ZIERDED_ARTICLES.length} articles, in Slovene.`,
      ].join('\n'),
      '## Status',
      `On ${ZIERDED_CHECKED}, PISRS listed only the Act's original text: no amendment and no implementing regulation (${ZIERDED_PISRS_URL}).`,
    ].join('\n\n') + '\n'
  );
}

/** The whole Act, in Slovene, by chapter. */
export function zierdedTextMarkdown(): string {
  const parts = ['# ZIERDED: Zakon o izmenjavi elektronskih računov in drugih elektronskih dokumentov', 'Uradni list RS, št. 85/25.'];
  let chapter = '';
  for (const article of ZIERDED_ARTICLES) {
    if (article.chapter !== chapter) {
      chapter = article.chapter;
      parts.push(`## ${chapter}`);
    }
    parts.push(zierdedArticleMarkdown(article));
  }
  parts.push('---', SOURCE);
  return parts.join('\n\n') + '\n';
}
