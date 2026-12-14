import type { ReadResult } from '../model/issues.ts';
import { checkModel, compact, list, normalizeDecimal, parseAmount, type Data, type RawAmount, TreeReader } from '../xml/lenient.ts';
import { parseXml, XmlReadError, type XmlTreeAttribute, type XmlTreeNode } from '../xml/reader.ts';
import { CATEGORY_OF_VATEX, EXEMPT_CATEGORIES } from './exemptions.ts';
import { RESERVED_TEXT_QUALIFIERS } from './write.ts';

// Reads an e-SLOG 2.0 INVOIC message into the invoice model. Qualifiers follow
// docs/sources/eslog-2-0/EN16931_to_eSLOG2.0_v11.xlsx, the inverse of write.ts.
// Reading is lenient: data that doesn't fit the model is still returned, with issues. Every value
// is either carried into the model or reported, so nothing is lost silently. Text from the
// invoice is untrusted, so it goes into an issue's `value`, never into its `message`.

const NAMESPACE = 'urn:eslog:2.00';
const SIGNATURE_NAMESPACE = 'http://www.w3.org/2000/09/xmldsig#';
const SCHEMA_INSTANCE_NAMESPACE = 'http://www.w3.org/2001/XMLSchema-instance';
const TEXT_PARTS = ['D_4440', 'D_4440_2', 'D_4440_3', 'D_4440_4', 'D_4440_5'] as const;
const VAT_POINT_DATE_CODES: ReadonlySet<string> = new Set(['3', '35', '432']);
const DOCUMENT_REFERENCES: ReadonlySet<string> = new Set(['AEP', 'CT', 'ON', 'VN', 'ALO', 'AAK', 'GC', 'ATS', 'PQ']);

type Node = XmlTreeNode;
type Where = Readonly<Record<string, string>>;
type PartyField = 'id' | 'name' | 'tradingName' | 'address';

/** Thrown only when the input is not readable XML or not an e-SLOG 2.0 invoice. */
export class EslogReadError extends Error {
  override name = 'EslogReadError';
}

interface Exemption {
  readonly code: string | undefined;
  readonly reason: string | undefined;
  readonly xmlPath: string;
}

function describe(name: string, where: Where): string {
  const qualifiers = Object.values(where);
  return qualifiers.length === 0 ? name : `${name} ${qualifiers.join('/')}`;
}

class Reader extends TreeReader {
  /** Child elements in the e-SLOG namespace; anything else is reported, never read. */
  children(parent: Node | undefined, name: string): Node[] {
    return parent === undefined ? [] : parent.children.filter((child) => child.name === name && child.namespace === NAMESPACE);
  }

  private find(node: Node, path: string): Node | undefined {
    let current: Node | undefined = node;
    for (const name of path.split('/')) current = this.children(current, name)[0];
    return current;
  }

  private leaf(node: Node | undefined, path: string): Node | undefined {
    const found = node === undefined ? undefined : this.find(node, path);
    return found === undefined || found.children.length > 0 ? undefined : found;
  }

  has(node: Node | undefined, path: string): boolean {
    return node !== undefined && this.find(node, path) !== undefined;
  }

  /** A qualifier, trimmed, without marking it read. */
  peek(node: Node | undefined, path: string): string | undefined {
    return this.leaf(node, path)?.text.trim();
  }

  /** The text at a child path such as "C_C507/D_2380", marked read; undefined when absent or blank. */
  value(node: Node | undefined, path: string): string | undefined {
    const leaf = this.leaf(node, path);
    if (leaf === undefined) return undefined;
    this.markText(leaf);
    return leaf.text.trim() === '' ? undefined : leaf.text;
  }

  /** An xs:decimal value (price, quantity, rate, percentage), in the model's form (`normalizeDecimal`). */
  decimal(node: Node | undefined, path: string): string | undefined {
    const text = this.value(node, path);
    return text === undefined ? undefined : normalizeDecimal(text);
  }

  private matches(parent: Node | undefined, name: string, where: Where): Node[] {
    return this.children(parent, name).filter((child) =>
      Object.entries(where).every(([path, expected]) => this.peek(child, path) === expected),
    );
  }

  private take(node: Node, where: Where): void {
    for (const path of Object.keys(where)) this.value(node, path);
  }

  /** All children named `name` whose qualifiers match; their qualifiers count as read. */
  all(parent: Node | undefined, name: string, where: Where = {}): Node[] {
    const found = this.matches(parent, name, where);
    for (const node of found) this.take(node, where);
    return found;
  }

  /** The first matching child. Repeats are reported, not read. */
  one(parent: Node | undefined, name: string, where: Where = {}): Node | undefined {
    const [first, ...repeats] = this.matches(parent, name, where);
    if (first !== undefined) this.take(first, where);
    this.repeats(repeats, describe(name, where));
    return first;
  }

  /** Free text spread over D_4440 … D_4440_5, joined with newlines. */
  text(segment: Node | undefined): string | undefined {
    const literal = segment === undefined ? undefined : this.find(segment, 'C_C108');
    const parts: string[] = [];
    for (const name of TEXT_PARTS) {
      const leaf = this.leaf(literal, name);
      if (leaf === undefined) continue;
      this.markText(leaf);
      if (leaf.text !== '') parts.push(leaf.text);
    }
    return parts.length === 0 ? undefined : parts.join('\n');
  }

  /** An amount in integer cents; kept as text, and explained, when cents can't hold it exactly. */
  amount(node: Node | undefined, path: string): number | RawAmount | undefined {
    const leaf = this.leaf(node, path);
    const text = this.value(node, path);
    if (text === undefined || leaf === undefined) return undefined;
    return parseAmount(text, leaf.path);
  }

  /** An S_MOA amount by qualifier, directly in `parent` or inside groups named `group`. */
  moa(parent: Node | undefined, group: string | undefined, qualifier: string): number | RawAmount | undefined {
    if (group === undefined) return this.amount(this.one(parent, 'S_MOA', { 'C_C516/D_5025': qualifier }), 'C_C516/D_5004');
    return this.amount(this.one(parent, group, { 'S_MOA/C_C516/D_5025': qualifier }), 'S_MOA/C_C516/D_5004');
  }

  /** The date of the S_DTM with this qualifier and a date. */
  dtm(parent: Node | undefined, qualifier: string): string | undefined {
    const [first, ...repeats] = this.children(parent, 'S_DTM').filter(
      (dtm) => this.peek(dtm, 'C_C507/D_2005') === qualifier && this.has(dtm, 'C_C507/D_2380'),
    );
    this.repeats(repeats, `date ${qualifier}`);
    this.value(first, 'C_C507/D_2005');
    return this.value(first, 'C_C507/D_2380');
  }

  // --- Parties -------------------------------------------------------------------------------

  /** The NAD fields a party has in EN 16931; other fields stay unread and are reported. */
  nad(group: Node | undefined, fields: readonly PartyField[]): Readonly<Record<PartyField, unknown>> {
    const nad = this.one(group, 'S_NAD');
    const wanted = new Set(fields);
    const address = wanted.has('address')
      ? compact({
          line1: this.value(nad, 'C_C059/D_3042'),
          line2: this.value(nad, 'C_C059/D_3042_2'),
          line3: this.value(nad, 'C_C059/D_3042_3'),
          city: this.value(nad, 'D_3164'),
          postCode: this.value(nad, 'D_3251'),
          countrySubdivision: this.value(nad, 'C_C819/D_3228'),
          countryCode: this.value(nad, 'D_3207'),
        })
      : undefined;
    return {
      id: wanted.has('id') ? compact({ id: this.value(nad, 'C_C082/D_3039'), schemeId: this.value(nad, 'C_C082/D_1131') }) : undefined,
      name: wanted.has('name') ? this.value(nad, 'C_C080/D_3036') : undefined,
      tradingName: wanted.has('tradingName') ? this.value(nad, 'C_C080/D_3036_2') : undefined,
      address,
    };
  }

  /** A party's RFF value (G_SG3) by qualifier. */
  reference(group: Node | undefined, qualifier: string): string | undefined {
    return this.value(this.one(group, 'G_SG3', { 'S_RFF/C_C506/D_1153': qualifier }), 'S_RFF/C_C506/D_1154');
  }

  electronicAddress(group: Node | undefined): Data | undefined {
    const com = this.one(this.one(group, 'G_SG5', { 'S_CTA/D_3139': 'IC' }), 'S_COM');
    return compact({ id: this.value(com, 'C_C076/D_3148'), schemeId: this.value(com, 'C_C076/D_3155') });
  }

  contact(group: Node | undefined, qualifier: 'SU' | 'PD'): Data | undefined {
    const g5 = this.one(group, 'G_SG5', { 'S_CTA/D_3139': qualifier });
    return compact({
      point: this.value(this.one(g5, 'S_CTA'), 'C_C056/D_3412'),
      telephone: this.value(this.one(g5, 'S_COM', { 'C_C076/D_3155': 'TE' }), 'C_C076/D_3148'),
      email: this.value(this.one(g5, 'S_COM', { 'C_C076/D_3155': 'EM' }), 'C_C076/D_3148'),
    });
  }

  // --- Allowances and charges ------------------------------------------------------------------

  allowanceOrCharge(group: Node, kind: 'A' | 'C', level: 'document' | 'line'): Data | undefined {
    const [percentGroup, amountGroup] = level === 'document' ? ['G_SG19', 'G_SG20'] : ['G_SG41', 'G_SG42'];
    const alc = this.one(group, 'S_ALC');
    const vat = level === 'document' ? this.one(group, 'G_SG22', { 'S_TAX/D_5283': '7', 'S_TAX/C_C241/D_5153': 'VAT' }) : undefined;
    return compact({
      amount: this.moa(group, amountGroup, kind === 'A' ? '204' : '23'),
      baseAmount: this.moa(group, amountGroup, '25'),
      percentage: this.decimal(this.one(group, percentGroup, { 'S_PCD/C_C501/D_5245': kind === 'A' ? '1' : '2' }), 'S_PCD/C_C501/D_5482'),
      vatCategoryCode: this.value(vat, 'S_TAX/D_5305'),
      vatRate: this.decimal(vat, 'S_TAX/C_C243/D_5278'),
      reason: this.value(alc, 'C_C552/D_1230'),
      reasonCode: kind === 'A' ? this.value(alc, 'C_C552/D_5189') : this.value(alc, 'C_C214/D_7161'),
    });
  }

  // --- Lines ---------------------------------------------------------------------------------

  line(line: Node): Data {
    const lin = this.one(line, 'S_LIN');

    let sellerId: string | undefined;
    let buyerId: string | undefined;
    const classifications: Data[] = [];
    for (const pia of this.children(line, 'S_PIA')) {
      const type = this.peek(pia, 'D_4347');
      const scheme = this.peek(pia, 'C_C212/D_7143');
      const own = type === '5' && (scheme === 'SA' || scheme === 'IN');
      if (own && (scheme === 'SA' ? sellerId : buyerId) !== undefined) {
        this.repeats([pia], `item identifier ${scheme}`);
      } else if (own || type === '1') {
        this.value(pia, 'D_4347');
        const id = this.value(pia, 'C_C212/D_7140');
        const schemeId = this.value(pia, 'C_C212/D_7143');
        if (scheme === 'SA' && type === '5') sellerId = id;
        else if (scheme === 'IN' && type === '5') buyerId = id;
        else classifications.push({ id, schemeId });
      }
    }

    let note: string | undefined;
    const attributes: Data[] = [];
    for (const ftx of this.children(line, 'S_FTX')) {
      const qualifier = this.peek(ftx, 'D_4451');
      if (qualifier === 'ACB' && note !== undefined) {
        this.repeats([ftx], 'line note');
      } else if (qualifier === 'ACB') {
        this.value(ftx, 'D_4451');
        note = this.text(ftx);
      } else if (qualifier === 'ACF') {
        this.value(ftx, 'D_4451');
        attributes.push({ name: this.value(ftx, 'C_C108/D_4440'), value: this.value(ftx, 'C_C108/D_4440_2') });
      }
    }

    const allowances: (Data | undefined)[] = [];
    const charges: (Data | undefined)[] = [];
    let discount: string | undefined;
    for (const group of this.children(line, 'G_SG39')) {
      const kind = this.peek(group, 'S_ALC/D_5463');
      const isDiscount = kind === 'A' && this.matches(group, 'G_SG42', { 'S_MOA/C_C516/D_5025': '509' }).length > 0;
      if (isDiscount && discount !== undefined) {
        this.repeats([group], 'item price discount');
      } else if (isDiscount) {
        this.value(group, 'S_ALC/D_5463');
        discount = this.decimal(this.one(group, 'G_SG42', { 'S_MOA/C_C516/D_5025': '509' }), 'S_MOA/C_C516/D_5004');
      } else if (kind === 'A' || kind === 'C') {
        this.value(group, 'S_ALC/D_5463');
        (kind === 'A' ? allowances : charges).push(this.allowanceOrCharge(group, kind, 'line'));
      }
    }

    const net = this.one(line, 'G_SG29', { 'S_PRI/C_C509/D_5125': 'AAA' });
    const gross = this.one(line, 'G_SG29', { 'S_PRI/C_C509/D_5125': 'AAB' });
    const grossBaseQuantity = this.decimal(gross, 'S_PRI/C_C509/D_5284');
    const grossBaseUnit = this.value(gross, 'S_PRI/C_C509/D_6411');
    const vat = this.one(line, 'G_SG34', { 'S_TAX/D_5283': '7', 'S_TAX/C_C241/D_5153': 'VAT' });
    const qty = this.one(line, 'S_QTY', { 'C_C186/D_6063': '47' });
    const objectId = this.value(this.one(line, 'G_SG30', { 'S_RFF/C_C506/D_1153': 'AVE' }), 'S_RFF/C_C506/D_1154');

    return (
      compact({
        id: this.value(lin, 'D_1082'),
        note,
        objectIdentifier: objectId === undefined ? undefined : { id: objectId, schemeId: 'AVE' },
        quantity: this.decimal(qty, 'C_C186/D_6060'),
        unitCode: this.value(qty, 'C_C186/D_6411'),
        netAmount: this.moa(line, 'G_SG27', '203'),
        purchaseOrderLineReference: this.value(this.one(line, 'G_SG30', { 'S_RFF/C_C506/D_1153': 'ON' }), 'S_RFF/C_C506/D_1156'),
        buyerAccountingReference: this.value(this.one(line, 'G_SG30', { 'S_RFF/C_C506/D_1153': 'AWQ' }), 'S_RFF/C_C506/D_1154'),
        period: compact({ startDate: this.dtm(line, '167'), endDate: this.dtm(line, '168') }),
        allowances: list(allowances),
        charges: list(charges),
        price: compact({
          netPrice: this.decimal(net, 'S_PRI/C_C509/D_5118'),
          discount,
          grossPrice: this.decimal(gross, 'S_PRI/C_C509/D_5118'),
          baseQuantity: this.decimal(net, 'S_PRI/C_C509/D_5284') ?? grossBaseQuantity,
          baseQuantityUnitCode: this.value(net, 'S_PRI/C_C509/D_6411') ?? grossBaseUnit,
        }),
        vat: compact({ categoryCode: this.value(vat, 'S_TAX/D_5305'), rate: this.decimal(vat, 'S_TAX/C_C243/D_5278') }),
        item: compact({
          name: this.value(this.one(line, 'S_IMD', { D_7077: 'F' }), 'C_C273/D_7008'),
          description: this.value(this.one(line, 'S_IMD', { D_7077: 'A' }), 'C_C273/D_7008'),
          sellerId,
          buyerId,
          standardId: compact({ id: this.value(lin, 'C_C212/D_7140'), schemeId: this.value(lin, 'C_C212/D_7143') }),
          classifications: list(classifications),
          originCountry: this.value(this.one(line, 'S_ALI'), 'D_3239'),
          attributes: list(attributes),
        }),
        si: compact({
          netAmountWithVat: this.moa(line, 'G_SG27', '38'),
          vatTaxableAmount: this.moa(vat, undefined, '125'),
          vatAmount: this.moa(vat, undefined, '124'),
        }),
      }) ?? {}
    );
  }

  // --- The whole message -----------------------------------------------------------------------

  message(message: Node): Data {
    const unh = this.one(message, 'S_UNH');
    // The message reference identifies the transmission, not the invoice, so the model has no place for it.
    this.value(unh, 'D_0062');
    const version = ['C_S009/D_0065', 'C_S009/D_0052', 'C_S009/D_0054', 'C_S009/D_0051']
      .map((path) => this.value(unh, path)?.trim() ?? '')
      .join('/');
    if (version !== 'INVOIC/D/01B/UN') {
      this.issue({
        severity: 'warning',
        message: 'The message header is not that of e-SLOG 2.0 (INVOIC/D/01B/UN).',
        xmlPath: unh?.path ?? message.path,
        value: version,
      });
    }
    this.value(this.one(message, 'S_UNS'), 'D_0081');

    const bgm = this.one(message, 'S_BGM');

    // Free text: some qualifiers carry specific terms, every other qualifier is an invoice note.
    const texts = new Map<string, Node>();
    const notes: Data[] = [];
    const exemptions: Exemption[] = [];
    for (const ftx of this.children(message, 'S_FTX')) {
      const qualifier = this.peek(ftx, 'D_4451');
      if (qualifier === undefined || qualifier === '') continue;
      if (qualifier !== 'AGM' && RESERVED_TEXT_QUALIFIERS.has(qualifier) && texts.has(qualifier)) {
        this.repeats([ftx], `text ${qualifier}`);
        continue;
      }
      this.value(ftx, 'D_4451');
      if (qualifier === 'AGM') exemptions.push({ code: this.value(ftx, 'C_C107/D_4441'), reason: this.text(ftx), xmlPath: ftx.path });
      else if (RESERVED_TEXT_QUALIFIERS.has(qualifier)) texts.set(qualifier, ftx);
      else notes.push({ subjectCode: qualifier, note: this.text(ftx) });
    }
    const doc = texts.get('DOC');
    const txd = texts.get('TXD');

    // Document references (G_SG1).
    const references = new Map<string, string | undefined>();
    const precedingInvoices: Data[] = [];
    for (const g1 of this.children(message, 'G_SG1')) {
      const qualifier = this.peek(g1, 'S_RFF/C_C506/D_1153');
      if (qualifier === 'OI') {
        this.value(g1, 'S_RFF/C_C506/D_1153');
        precedingInvoices.push({ number: this.value(g1, 'S_RFF/C_C506/D_1154'), issueDate: this.dtm(g1, '384') });
      } else if (qualifier !== undefined && DOCUMENT_REFERENCES.has(qualifier)) {
        if (references.has(qualifier)) {
          this.repeats([g1], `reference ${qualifier}`);
        } else {
          this.value(g1, 'S_RFF/C_C506/D_1153');
          references.set(qualifier, this.value(g1, 'S_RFF/C_C506/D_1154'));
        }
      }
    }

    // Parties (G_SG2). Payee, tax representative and delivery party have fewer terms in EN 16931.
    const buyerGroup = this.one(message, 'G_SG2', { 'S_NAD/D_3035': 'BY' });
    const sellerGroup = this.one(message, 'G_SG2', { 'S_NAD/D_3035': 'SE' });
    const payeeGroup = this.one(message, 'G_SG2', { 'S_NAD/D_3035': 'PE' });
    const deliveryGroup = this.one(message, 'G_SG2', { 'S_NAD/D_3035': 'DP' });
    const taxRepresentativeGroup = this.one(message, 'G_SG2', { 'S_NAD/D_3035': 'LC' });
    const buyer = this.nad(buyerGroup, ['id', 'name', 'tradingName', 'address']);
    const seller = this.nad(sellerGroup, ['id', 'name', 'tradingName', 'address']);
    const payee = this.nad(payeeGroup, ['id', 'name']);
    const deliveryParty = this.nad(deliveryGroup, ['id', 'name', 'address']);
    const taxRepresentative = this.nad(taxRepresentativeGroup, ['name', 'address']);
    const legal = (id: string | undefined): Data | undefined => (id === undefined ? undefined : { id, schemeId: '0199' });

    const card = this.one(buyerGroup, 'S_FII', { D_3035: 'PB' });
    const routing = this.one(buyerGroup, 'S_FII', { D_3035: 'BB' });
    const creditTransfers = this.all(sellerGroup, 'S_FII', { D_3035: 'RB' }).map((fii) =>
      compact({
        accountId: this.value(fii, 'C_C078/D_3194'),
        accountName: this.value(fii, 'C_C078/D_3192'),
        serviceProviderId: this.value(fii, 'C_C088/D_3433'),
      }),
    );
    const payment = this.one(message, 'G_SG8', { 'S_PAT/D_4279': '1' });

    // VAT point date code (BT-8): a date segment with one of its codes and no date.
    const [vatPointDateCode, ...otherCodes] = this.children(message, 'S_DTM').filter(
      (dtm) => VAT_POINT_DATE_CODES.has(this.peek(dtm, 'C_C507/D_2005') ?? '') && !this.has(dtm, 'C_C507/D_2380'),
    );
    this.repeats(otherCodes, 'VAT point date code');

    // VAT breakdowns (G_SG52 VAT) and Article 76a (G_SG52 OTH).
    const vatBreakdown: Data[] = this.all(message, 'G_SG52', { 'S_TAX/D_5283': '7', 'S_TAX/C_C241/D_5153': 'VAT' }).map(
      (group) =>
        compact({
          taxableAmount: this.moa(group, undefined, '125'),
          taxAmount: this.moa(group, undefined, '124'),
          categoryCode: this.value(group, 'S_TAX/D_5305'),
          rate: this.decimal(group, 'S_TAX/C_C243/D_5278'),
        }) ?? {},
    );
    this.placeExemptions(vatBreakdown, exemptions);
    const article76a = this.all(message, 'G_SG52', { 'S_TAX/D_5283': '7', 'S_TAX/C_C241/D_5153': 'OTH' }).map((group) =>
      compact({
        taxableAmount: this.moa(group, undefined, '125'),
        taxAmount: this.moa(group, undefined, '124'),
        rate: this.decimal(group, 'S_TAX/C_C243/D_5278'),
      }),
    );

    const allowances = this.all(message, 'G_SG16', { 'S_ALC/D_5463': 'A' }).map((group) => this.allowanceOrCharge(group, 'A', 'document'));
    const charges = this.all(message, 'G_SG16', { 'S_ALC/D_5463': 'C' }).map((group) => this.allowanceOrCharge(group, 'C', 'document'));
    const totals = (qualifier: string): number | RawAmount | undefined => this.moa(message, 'G_SG50', qualifier);
    const invoicedObject = references.get('ATS');

    return (
      compact({
        number: this.value(bgm, 'C_C106/D_1004'),
        issueDate: this.dtm(message, '137'),
        typeCode: this.value(bgm, 'C_C002/D_1001'),
        currencyCode: this.value(this.one(message, 'G_SG7', { 'S_CUX/C_C504/D_6347': '2' }), 'S_CUX/C_C504/D_6345'),
        vatAccountingCurrencyCode: this.value(this.one(message, 'G_SG7', { 'S_CUX/C_C504/D_6347': '6' }), 'S_CUX/C_C504/D_6345'),
        vatPointDate: this.dtm(message, '131'),
        vatPointDateCode: this.value(vatPointDateCode, 'C_C507/D_2005'),
        dueDate: this.dtm(payment, '13'),
        buyerReference: this.reference(buyerGroup, 'CR'),
        projectReference: references.get('AEP'),
        contractReference: references.get('CT'),
        purchaseOrderReference: references.get('ON'),
        salesOrderReference: references.get('VN'),
        receivingAdviceReference: references.get('ALO'),
        despatchAdviceReference: references.get('AAK'),
        tenderOrLotReference: references.get('GC'),
        invoicedObjectIdentifier: invoicedObject === undefined ? undefined : { id: invoicedObject, schemeId: 'ATS' },
        buyerAccountingReference: this.reference(buyerGroup, 'AOU'),
        paymentTerms: this.text(texts.get('AAB')),
        notes: list(notes),
        processControl: compact({
          businessProcessType: this.value(doc, 'C_C107/D_4441'),
          specificationIdentifier: this.value(doc, 'C_C108/D_4440'),
        }),
        precedingInvoices: list(precedingInvoices.map(compact)),
        seller: compact({
          name: seller.name,
          tradingName: seller.tradingName,
          identifiers: seller.id === undefined ? undefined : [seller.id],
          legalRegistrationId: legal(this.reference(sellerGroup, '0199')),
          vatId: this.reference(sellerGroup, 'VA'),
          taxRegistrationId: this.reference(sellerGroup, 'AHP'),
          additionalLegalInfo: this.text(texts.get('REG')),
          electronicAddress: this.electronicAddress(sellerGroup),
          address: seller.address,
          contact: this.contact(sellerGroup, 'SU'),
        }),
        buyer: compact({
          name: buyer.name,
          tradingName: buyer.tradingName,
          identifier: buyer.id,
          legalRegistrationId: legal(this.reference(buyerGroup, '0199')),
          vatId: this.reference(buyerGroup, 'VA'),
          electronicAddress: this.electronicAddress(buyerGroup),
          address: buyer.address,
          contact: this.contact(buyerGroup, 'PD'),
        }),
        payee: compact({ name: payee.name, identifier: payee.id, legalRegistrationId: legal(this.reference(payeeGroup, '0199')) }),
        taxRepresentative: compact({
          name: taxRepresentative.name,
          vatId: this.reference(taxRepresentativeGroup, 'VA'),
          address: taxRepresentative.address,
        }),
        delivery: compact({
          partyName: deliveryParty.name,
          locationId: deliveryParty.id,
          actualDeliveryDate: this.dtm(message, '35'),
          address: deliveryParty.address,
        }),
        invoicingPeriod: compact({ startDate: this.dtm(message, '167'), endDate: this.dtm(message, '168') }),
        paymentInstructions: compact({
          meansCode: this.value(this.one(payment, 'S_PAI'), 'C_C534/D_4461'),
          meansText: this.text(texts.get('AAT')),
          remittanceInformation: references.get('PQ'),
          creditTransfers: list(creditTransfers),
          paymentCard: compact({ primaryAccountNumber: this.value(card, 'C_C078/D_3194'), holderName: this.value(card, 'C_C078/D_3192') }),
          directDebit: compact({
            mandateReference: this.reference(buyerGroup, 'AVS'),
            creditorId: this.reference(buyerGroup, 'AII'),
            debitedAccountId: this.value(this.one(buyerGroup, 'S_FII', { D_3035: 'BI' }), 'C_C078/D_3194'),
          }),
        }),
        allowances: list(allowances),
        charges: list(charges),
        totals: compact({
          lineNetTotal: totals('79'),
          allowanceTotal: totals('260'),
          chargeTotal: totals('259'),
          totalWithoutVat: totals('389'),
          vatTotal: totals('176'),
          vatTotalInAccountingCurrency: totals('2'),
          totalWithVat: totals('388'),
          paidAmount: totals('113'),
          roundingAmount: totals('366'),
          amountDue: totals('9'),
        }),
        vatBreakdown,
        lines: this.children(message, 'G_SG26').map((line) => this.line(line)),
        si: compact({
          routing: compact({
            buyerIban: this.value(routing, 'C_C078/D_3194'),
            buyerAccountHolder: this.value(routing, 'C_C078/D_3192'),
            buyerBic: this.value(routing, 'C_C088/D_3433'),
            buyerTaxNumber: this.reference(buyerGroup, 'AHP'),
          }),
          fiscalVerification: compact({
            issuedAt: this.value(txd, 'C_C108/D_4440'),
            operatorMark: this.value(txd, 'C_C108/D_4440_2'),
            eor: this.value(txd, 'C_C108/D_4440_3'),
            zoi: this.value(txd, 'C_C108/D_4440_4'),
            codeMark: this.value(txd, 'C_C108/D_4440_5'),
          }),
          paymentAutomation: compact({
            paymentMethod: this.text(texts.get('PAI')),
            paymentPurpose: this.text(texts.get('ALQ')),
          }),
          article76a: list(article76a),
        }),
      }) ?? {}
    );
  }

  /**
   * Ties document-level exemption reasons to VAT breakdowns: first by VATEX codes that name a
   * category, then all to the only exempt breakdown, or one each in order when the counts match.
   * A reason that can't be tied unambiguously is reported with its text.
   */
  placeExemptions(breakdowns: readonly Data[], exemptions: readonly Exemption[]): void {
    const exempt = breakdowns.filter(
      (breakdown) => typeof breakdown.categoryCode === 'string' && EXEMPT_CATEGORIES.has(breakdown.categoryCode),
    );
    const placed = new Map<Data, Exemption[]>();
    const place = (breakdown: Data, exemption: Exemption): void => {
      placed.set(breakdown, [...(placed.get(breakdown) ?? []), exemption]);
    };

    let rest: Exemption[] = [];
    for (const exemption of exemptions) {
      const category = exemption.code === undefined ? undefined : CATEGORY_OF_VATEX.get(exemption.code.trim());
      const [target, ...others] = exempt.filter((breakdown) => breakdown.categoryCode === category);
      if (category !== undefined && target !== undefined && others.length === 0) place(target, exemption);
      else rest.push(exemption);
    }
    const [only, ...more] = exempt;
    if (only !== undefined && more.length === 0) {
      for (const exemption of rest) place(only, exemption);
      rest = [];
    } else {
      const open = exempt.filter((breakdown) => !placed.has(breakdown));
      if (rest.length === open.length) {
        rest.forEach((exemption, index) => {
          const target = open[index];
          if (target !== undefined) place(target, exemption);
        });
        rest = [];
      }
    }

    for (const [breakdown, tied] of placed) {
      const reasons = tied.map((exemption) => exemption.reason).filter((reason) => reason !== undefined);
      if (reasons.length > 0) breakdown.exemptionReason = reasons.join('\n');
      const [code, ...extraCodes] = tied.filter((exemption) => exemption.code !== undefined);
      if (code !== undefined) breakdown.exemptionReasonCode = code.code;
      for (const extra of extraCodes) {
        this.issue({
          severity: 'warning',
          message: 'A second VAT exemption reason code for the same VAT breakdown was not kept.',
          term: 'BT-121',
          xmlPath: extra.xmlPath,
          value: extra.code ?? '',
        });
      }
    }
    for (const exemption of rest) {
      this.issue({
        severity: 'warning',
        message:
          exempt.length === 0
            ? 'A VAT exemption reason was not kept: the invoice has no exempt VAT breakdown (E, AE, K, G or O).'
            : 'A VAT exemption reason was not kept: it cannot be tied to one of the exempt VAT breakdowns.',
        term: 'BT-120',
        xmlPath: exemption.xmlPath,
        value: [exemption.code, exemption.reason].filter((part) => part !== undefined).join(': '),
      });
    }
  }
}

/** Schema locations and the message's Id, which the signature refers to, carry no invoice data. */
function isBookkeeping(node: XmlTreeNode, attribute: XmlTreeAttribute): boolean {
  return attribute.namespace === SCHEMA_INSTANCE_NAMESPACE || (node.name === 'M_INVOIC' && attribute.name === 'Id');
}

/** Reads e-SLOG 2.0 XML. Throws only when the input isn't readable XML or isn't an e-SLOG invoice. */
export function readEslog(xml: string): ReadResult {
  let root: XmlTreeNode;
  try {
    root = parseXml(xml);
  } catch (error) {
    if (error instanceof XmlReadError) throw new EslogReadError(error.message);
    throw error;
  }
  return readEslogTree(root);
}

/** Reads a parsed e-SLOG 2.0 document. Throws only when it isn't an e-SLOG invoice. */
export function readEslogTree(root: XmlTreeNode): ReadResult {
  const reader = new Reader();
  const [message, ...otherMessages] = reader.children(root, 'M_INVOIC');
  if (root.name !== 'Invoice' || root.namespace !== NAMESPACE || message === undefined) {
    throw new EslogReadError(`This is not an e-SLOG 2.0 invoice (expected Invoice/M_INVOIC in ${NAMESPACE}).`);
  }
  reader.repeats(otherMessages, 'invoice message (M_INVOIC)');
  for (const signature of root.children.filter((child) => child.name === 'Signature' && child.namespace === SIGNATURE_NAMESPACE)) {
    reader.issue({ severity: 'info', message: 'The invoice carries a digital signature, which was not checked.', xmlPath: signature.path });
    reader.markHandled(signature);
  }

  const data = reader.message(message);
  reader.reportUnread(root, isBookkeeping);
  return checkModel(data, reader.issues);
}
