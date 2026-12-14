import type { ReadResult } from '../model/issues.ts';
import { checkModel, compact, list, normalizeDecimal, parseAmount, RawAmount, TreeReader, type Data } from '../xml/lenient.ts';
import { parseXml, XmlReadError, type XmlTreeAttribute, type XmlTreeNode } from '../xml/reader.ts';
import { NOTE_SUBJECT, UBL_NAMESPACES, type UblDocumentKind } from './write.ts';

// Reads a Peppol BIS Billing 3.0 UBL Invoice or CreditNote into the invoice model, the inverse of
// write.ts. Placement follows the Peppol syntax binding (structure/syntax/ in the Peppol BIS release,
// github.com/OpenPEPPOL/peppol-bis-invoice-3). Reading is lenient: data that doesn't fit the model is
// still returned, with issues.
// Every element text and attribute is either carried into the model or reported, so nothing is
// lost silently. Text from the invoice is untrusted, so it goes into an issue's `value`, never
// into its `message`.

const SIGNATURE_NAMESPACE = 'http://www.w3.org/2000/09/xmldsig#';
const EXTENSION_NAMESPACE = 'urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2';
const SIGNATURES_NAMESPACE = 'urn:oasis:names:specification:ubl:schema:xsd:CommonSignatureComponents-2';
const SCHEMA_INSTANCE_NAMESPACE = 'http://www.w3.org/2001/XMLSchema-instance';

type Node = XmlTreeNode;
type Name = `cac:${string}` | `cbc:${string}`;
interface Found {
  readonly value: string | undefined;
  readonly node: Node | undefined;
}

/** Thrown only when the input is not readable XML or not a UBL Invoice or CreditNote. */
export class UblReadError extends Error {
  override name = 'UblReadError';
}

function namespaceOf(name: Name): string {
  return name.startsWith('cac:') ? UBL_NAMESPACES.cac : UBL_NAMESPACES.cbc;
}

class Reader extends TreeReader {
  private readonly kind: UblDocumentKind;
  /** The invoice currency (BT-5); every amount and price must be in it. */
  currency: string | undefined;

  constructor(kind: UblDocumentKind) {
    super();
    this.kind = kind;
  }

  /** Child elements with this cac: or cbc: name; elements in other namespaces are reported, never read. */
  children(parent: Node | undefined, name: Name): Node[] {
    if (parent === undefined) return [];
    const local = name.slice(4);
    const namespace = namespaceOf(name);
    return parent.children.filter((child) => child.name === local && child.namespace === namespace);
  }

  /** The first child with this name. Repeats are reported, not read. */
  one(parent: Node | undefined, name: Name): Node | undefined {
    const [first, ...repeats] = this.children(parent, name);
    this.repeats(repeats, name);
    return first;
  }

  /** The element at a path such as "cac:PartyName/cbc:Name", taking the first at each step. */
  at(parent: Node | undefined, path: string): Node | undefined {
    let current = parent;
    for (const name of path.split('/') as Name[]) current = this.one(current, name);
    return current;
  }

  /** The trimmed text at a path, without marking it read or reporting repeats. */
  peek(parent: Node | undefined, path: string): string | undefined {
    let current = parent;
    for (const name of path.split('/') as Name[]) current = this.children(current, name)[0];
    return current === undefined || current.children.length > 0 ? undefined : current.text.trim();
  }

  /** A leaf's text, marked read; undefined when absent or blank. An element with children is not a leaf. */
  leafText(leaf: Node | undefined): string | undefined {
    if (leaf === undefined || leaf.children.length > 0) return undefined;
    this.markText(leaf);
    return leaf.text.trim() === '' ? undefined : leaf.text;
  }

  text(parent: Node | undefined, path: string): string | undefined {
    return this.leafText(this.at(parent, path));
  }

  /** An xs:decimal value (quantity, rate, percentage), in the model's form (`normalizeDecimal`). */
  decimal(parent: Node | undefined, path: string): string | undefined {
    return this.decimalText(this.at(parent, path));
  }

  decimalText(leaf: Node | undefined): string | undefined {
    const text = this.leafText(leaf);
    return text === undefined ? undefined : normalizeDecimal(text);
  }

  attribute(node: Node | undefined, name: string): string | undefined {
    const found = node?.attributes.find((attribute) => attribute.name === name && attribute.namespace === '');
    if (node === undefined || found === undefined) return undefined;
    this.markAttribute(node, name);
    return found.value.trim() === '' ? undefined : found.value;
  }

  /** An identifier with its optional scheme (schemeID). */
  schemedId(parent: Node | undefined, path: string): Data | undefined {
    const leaf = this.at(parent, path);
    return compact({ id: this.leafText(leaf), schemeId: leaf === undefined ? undefined : this.attribute(leaf, 'schemeID') });
  }

  /** Whether an amount's or price's currencyID differs from the expected currency; the attribute counts as read. */
  private foreignCurrency(leaf: Node, expected: string | undefined): string | undefined {
    const currency = this.attribute(leaf, 'currencyID');
    return currency !== undefined && expected !== undefined && currency.trim() !== expected.trim() ? currency : undefined;
  }

  /** An amount in integer cents, in `currency` (the invoice currency unless given). */
  amount(parent: Node | undefined, path: string, currency = this.currency): number | RawAmount | undefined {
    const leaf = this.at(parent, path);
    const text = this.leafText(leaf);
    if (leaf === undefined || text === undefined) return undefined;
    const foreign = this.foreignCurrency(leaf, currency);
    if (foreign !== undefined) {
      return new RawAmount(`${text} ${foreign}`, "This amount's currency (currencyID) is not the invoice currency (BT-5).", leaf.path);
    }
    return parseAmount(text, leaf.path);
  }

  /** A unit price or price discount: a decimal string in the invoice currency. */
  price(parent: Node | undefined, path: string): string | RawAmount | undefined {
    const leaf = this.at(parent, path);
    const text = this.decimalText(leaf);
    if (leaf === undefined || text === undefined) return undefined;
    const foreign = this.foreignCurrency(leaf, this.currency);
    if (foreign !== undefined) {
      return new RawAmount(`${text} ${foreign}`, "This price's currency (currencyID) is not the invoice currency (BT-5).", leaf.path);
    }
    return text;
  }

  /** cbc:ChargeIndicator, which says whether an allowance or charge is a charge (xs:boolean). */
  isCharge(group: Node): boolean | undefined {
    const indicator = this.peek(group, 'cbc:ChargeIndicator');
    const charge = indicator === 'true' || indicator === '1';
    if (!charge && indicator !== 'false' && indicator !== '0') return undefined;
    this.text(group, 'cbc:ChargeIndicator');
    return charge;
  }

  /** Whether a tax scheme ID (cac:TaxScheme/cbc:ID) is VAT, ignoring case as the EN 16931 Schematron does. */
  isVat(parent: Node | undefined): boolean {
    return this.peek(parent, 'cac:TaxScheme/cbc:ID')?.toUpperCase() === 'VAT';
  }

  /** A tax category's VAT category code and rate. EN 16931 covers VAT only, so another scheme gets a warning. */
  taxCategory(category: Node | undefined): { categoryCode: string | undefined; rate: string | undefined } {
    const schemeNode = this.at(category, 'cac:TaxScheme/cbc:ID');
    const scheme = this.leafText(schemeNode);
    if (schemeNode !== undefined && scheme?.trim().toUpperCase() !== 'VAT') {
      this.issue({
        severity: 'warning',
        message: 'This tax category is not in the VAT scheme, which is the only one EN 16931 covers; it is read as a VAT category.',
        xmlPath: schemeNode.path,
        value: scheme ?? '',
      });
    }
    return { categoryCode: this.text(category, 'cbc:ID'), rate: this.decimal(category, 'cbc:Percent') };
  }

  /** A VAT identifier: the cac:PartyTaxScheme whose scheme is VAT. */
  vatId(party: Node | undefined): string | undefined {
    const [scheme, ...repeats] = this.children(party, 'cac:PartyTaxScheme').filter((node) => this.isVat(node));
    this.repeats(repeats, 'VAT identifier');
    if (scheme === undefined) return undefined;
    this.text(scheme, 'cac:TaxScheme/cbc:ID');
    return this.text(scheme, 'cbc:CompanyID');
  }

  address(node: Node | undefined): Data | undefined {
    return compact({
      line1: this.text(node, 'cbc:StreetName'),
      line2: this.text(node, 'cbc:AdditionalStreetName'),
      line3: this.text(node, 'cac:AddressLine/cbc:Line'),
      city: this.text(node, 'cbc:CityName'),
      postCode: this.text(node, 'cbc:PostalZone'),
      countrySubdivision: this.text(node, 'cbc:CountrySubentity'),
      countryCode: this.text(node, 'cac:Country/cbc:IdentificationCode'),
    });
  }

  contact(party: Node | undefined): Data | undefined {
    const contact = this.one(party, 'cac:Contact');
    return compact({
      point: this.text(contact, 'cbc:Name'),
      telephone: this.text(contact, 'cbc:Telephone'),
      email: this.text(contact, 'cbc:ElectronicMail'),
    });
  }

  allowanceOrCharge(group: Node, level: 'document' | 'line'): Data | undefined {
    const vat = level === 'document' ? this.taxCategory(this.one(group, 'cac:TaxCategory')) : undefined;
    return compact({
      amount: this.amount(group, 'cbc:Amount'),
      baseAmount: this.amount(group, 'cbc:BaseAmount'),
      percentage: this.decimal(group, 'cbc:MultiplierFactorNumeric'),
      vatCategoryCode: vat?.categoryCode,
      vatRate: vat?.rate,
      reason: this.text(group, 'cbc:AllowanceChargeReason'),
      reasonCode: this.text(group, 'cbc:AllowanceChargeReasonCode'),
    });
  }

  /** Allowances and charges (cac:AllowanceCharge); one whose indicator isn't a boolean stays unread and is reported. */
  allowancesAndCharges(parent: Node, level: 'document' | 'line'): { allowances: Data[] | undefined; charges: Data[] | undefined } {
    const allowances: (Data | undefined)[] = [];
    const charges: (Data | undefined)[] = [];
    for (const group of this.children(parent, 'cac:AllowanceCharge')) {
      const charge = this.isCharge(group);
      if (charge !== undefined) (charge ? charges : allowances).push(this.allowanceOrCharge(group, level));
    }
    return { allowances: list(allowances), charges: list(charges) };
  }

  // --- Parties -------------------------------------------------------------------------------

  /** cac:PartyIdentification IDs; the bank assigned creditor identifier (scheme SEPA, BT-90) goes to `creditorIds`. */
  partyIds(party: Node | undefined, creditorIds: string[]): Data[] {
    const ids: Data[] = [];
    for (const identification of this.children(party, 'cac:PartyIdentification')) {
      const id = this.schemedId(identification, 'cbc:ID');
      if (id === undefined) continue;
      if (typeof id.id === 'string' && typeof id.schemeId === 'string' && id.schemeId.trim().toUpperCase() === 'SEPA') creditorIds.push(id.id);
      else ids.push(id);
    }
    return ids;
  }

  seller(party: Node | undefined, creditorIds: string[]): Data | undefined {
    const legal = this.one(party, 'cac:PartyLegalEntity');
    // A tax scheme other than VAT marks the seller's tax registration identifier (BT-32).
    const [taxScheme, ...otherTaxSchemes] = this.children(party, 'cac:PartyTaxScheme').filter(
      (node) => this.peek(node, 'cac:TaxScheme/cbc:ID') !== undefined && !this.isVat(node),
    );
    this.repeats(otherTaxSchemes, 'tax registration identifier');
    if (taxScheme !== undefined) this.text(taxScheme, 'cac:TaxScheme/cbc:ID');
    return compact({
      name: this.text(legal, 'cbc:RegistrationName'),
      tradingName: this.text(party, 'cac:PartyName/cbc:Name'),
      identifiers: list(this.partyIds(party, creditorIds)),
      legalRegistrationId: this.schemedId(legal, 'cbc:CompanyID'),
      vatId: this.vatId(party),
      taxRegistrationId: this.text(taxScheme, 'cbc:CompanyID'),
      additionalLegalInfo: this.text(legal, 'cbc:CompanyLegalForm'),
      electronicAddress: this.schemedId(party, 'cbc:EndpointID'),
      address: this.address(this.one(party, 'cac:PostalAddress')),
      contact: this.contact(party),
    });
  }

  buyer(party: Node | undefined): Data | undefined {
    const legal = this.one(party, 'cac:PartyLegalEntity');
    return compact({
      name: this.text(legal, 'cbc:RegistrationName'),
      tradingName: this.text(party, 'cac:PartyName/cbc:Name'),
      identifier: this.schemedId(party, 'cac:PartyIdentification/cbc:ID'),
      legalRegistrationId: this.schemedId(legal, 'cbc:CompanyID'),
      vatId: this.vatId(party),
      electronicAddress: this.schemedId(party, 'cbc:EndpointID'),
      address: this.address(this.one(party, 'cac:PostalAddress')),
      contact: this.contact(party),
    });
  }

  payee(party: Node | undefined, creditorIds: string[]): Data | undefined {
    const [identifier, ...otherIds] = this.partyIds(party, creditorIds);
    for (const extra of otherIds) {
      this.issue({ severity: 'warning', message: 'Only the first payee identifier is read; this one was not kept.', term: 'BT-60', value: String(extra.id) });
    }
    return compact({
      name: this.text(party, 'cac:PartyName/cbc:Name'),
      identifier,
      legalRegistrationId: this.schemedId(party, 'cac:PartyLegalEntity/cbc:CompanyID'),
    });
  }

  // --- Payment -------------------------------------------------------------------------------

  /**
   * Payment instructions. UBL repeats cac:PaymentMeans once per payment account, so the means
   * code, text, remittance information and (credit note) due date are taken from the first that
   * has them; a later one that differs is reported.
   */
  payment(document: Node, creditorIds: readonly string[]): { instructions: Data | undefined; dueDate: string | undefined } {
    const means = this.children(document, 'cac:PaymentMeans');
    const codes = means.map((each) => this.one(each, 'cbc:PaymentMeansCode'));
    const leaves = (name: Name): Found[] =>
      means.map((each) => {
        const node = this.one(each, name);
        return { value: this.leafText(node), node };
      });
    const meansCode = this.agreed(codes.map((node) => ({ value: this.leafText(node), node })), 'payment means code', 'BT-81');
    const meansText = this.agreed(codes.map((node) => ({ value: this.attribute(node, 'name'), node })), 'payment means text', 'BT-82');
    const remittance = this.agreed(leaves('cbc:PaymentID'), 'remittance information', 'BT-83');
    // An invoice's due date is cbc:DueDate, so there a payment means' due date stays unread and is reported.
    const dueDate = this.kind === 'CreditNote' ? this.agreed(leaves('cbc:PaymentDueDate'), 'payment due date', 'BT-9') : undefined;

    const transfers: (Data | undefined)[] = [];
    let card: Node | undefined;
    let mandate: Node | undefined;
    for (const each of means) {
      const account = this.one(each, 'cac:PayeeFinancialAccount');
      if (account !== undefined) {
        transfers.push(
          compact({
            accountId: this.text(account, 'cbc:ID'),
            accountName: this.text(account, 'cbc:Name'),
            serviceProviderId: this.text(account, 'cac:FinancialInstitutionBranch/cbc:ID'),
          }),
        );
      }
      const cardAccount = this.one(each, 'cac:CardAccount');
      if (cardAccount !== undefined && card !== undefined) this.repeats([cardAccount], 'payment card (cac:CardAccount)');
      else card ??= cardAccount;
      const mandateNode = this.one(each, 'cac:PaymentMandate');
      if (mandateNode !== undefined && mandate !== undefined) this.repeats([mandateNode], 'payment mandate (cac:PaymentMandate)');
      else mandate ??= mandateNode;
    }

    // The card network has no business term; NA, the binding's example for "not given", carries nothing.
    if (this.peek(card, 'cbc:NetworkID') === 'NA') this.text(card, 'cbc:NetworkID');
    const [creditorId, ...otherCreditorIds] = creditorIds;
    for (const extra of otherCreditorIds) {
      this.issue({ severity: 'warning', message: 'Only the first bank assigned creditor identifier is read; this one was not kept.', term: 'BT-90', value: extra });
    }
    return {
      dueDate,
      instructions: compact({
        meansCode,
        meansText,
        remittanceInformation: remittance,
        creditTransfers: list(transfers),
        paymentCard: compact({ primaryAccountNumber: this.text(card, 'cbc:PrimaryAccountNumberID'), holderName: this.text(card, 'cbc:HolderName') }),
        directDebit: compact({
          mandateReference: this.text(mandate, 'cbc:ID'),
          creditorId,
          debitedAccountId: this.text(mandate, 'cac:PayerFinancialAccount/cbc:ID'),
        }),
      }),
    };
  }

  /** The first value present; a later one that differs is reported with its text. */
  private agreed(found: readonly Found[], what: string, term: string): string | undefined {
    const [first, ...others] = found.filter((each): each is Found & { value: string } => each.value !== undefined);
    for (const other of others) {
      if (first === undefined || other.value.trim() === first.value.trim()) continue;
      this.issue({
        severity: 'warning',
        message: `Only the first ${what} among the payment means is read; this one differs and was not kept.`,
        term,
        ...(other.node === undefined ? {} : { xmlPath: other.node.path }),
        value: other.value,
      });
    }
    return first?.value;
  }

  // --- Tax totals ------------------------------------------------------------------------------

  /**
   * The VAT total and breakdown in the invoice currency, and the VAT total in the accounting
   * currency (BT-111), which is a cac:TaxTotal without subtotals in that currency.
   */
  taxTotals(document: Node, accountingCurrency: string | undefined): Data {
    let main: Node | undefined;
    let accounting: Node | undefined;
    for (const total of this.children(document, 'cac:TaxTotal')) {
      const currency = this.children(total, 'cbc:TaxAmount')[0]?.attributes.find((attribute) => attribute.name === 'currencyID')?.value.trim();
      const inAccountingCurrency =
        accountingCurrency !== undefined && accountingCurrency.trim() !== this.currency?.trim() && currency === accountingCurrency.trim();
      if (inAccountingCurrency && this.children(total, 'cac:TaxSubtotal').length === 0 && accounting === undefined) accounting = total;
      else if (main === undefined) main = total;
      else this.repeats([total], 'tax total (cac:TaxTotal) in the invoice currency');
    }
    const vatBreakdown = this.children(main, 'cac:TaxSubtotal').map((subtotal) => {
      const category = this.one(subtotal, 'cac:TaxCategory');
      return (
        compact({
          taxableAmount: this.amount(subtotal, 'cbc:TaxableAmount'),
          taxAmount: this.amount(subtotal, 'cbc:TaxAmount'),
          ...this.taxCategory(category),
          exemptionReason: this.text(category, 'cbc:TaxExemptionReason'),
          exemptionReasonCode: this.text(category, 'cbc:TaxExemptionReasonCode'),
        }) ?? {}
      );
    });
    return {
      vatTotal: this.amount(main, 'cbc:TaxAmount'),
      vatTotalInAccountingCurrency: this.amount(accounting, 'cbc:TaxAmount', accountingCurrency),
      vatBreakdown,
    };
  }

  // --- Lines ---------------------------------------------------------------------------------

  line(line: Node): Data {
    const item = this.one(line, 'cac:Item');
    const price = this.one(line, 'cac:Price');
    const period = this.one(line, 'cac:InvoicePeriod');
    // The line object identifier (BT-128) is the line's document reference with code 130; another stays unread and is reported.
    const anyReference = this.one(line, 'cac:DocumentReference');
    const reference = this.peek(anyReference, 'cbc:DocumentTypeCode') === '130' ? anyReference : undefined;
    this.text(reference, 'cbc:DocumentTypeCode');
    // The item price discount (BT-147) and gross price (BT-148) are an allowance on the price.
    const discount = this.one(price, 'cac:AllowanceCharge');
    const isDiscount = discount !== undefined && this.isCharge(discount) === false;
    const baseQuantity = this.at(price, 'cbc:BaseQuantity');

    return (
      compact({
        id: this.text(line, 'cbc:ID'),
        note: this.text(line, 'cbc:Note'),
        objectIdentifier: this.schemedId(reference, 'cbc:ID'),
        ...this.quantity(line),
        netAmount: this.amount(line, 'cbc:LineExtensionAmount'),
        purchaseOrderLineReference: this.text(line, 'cac:OrderLineReference/cbc:LineID'),
        buyerAccountingReference: this.text(line, 'cbc:AccountingCost'),
        // An empty period is kept as one, so validation can report it (BR-CO-20).
        period: period === undefined ? undefined : (compact({ startDate: this.text(period, 'cbc:StartDate'), endDate: this.text(period, 'cbc:EndDate') }) ?? {}),
        ...this.allowancesAndCharges(line, 'line'),
        price: compact({
          netPrice: this.price(price, 'cbc:PriceAmount'),
          discount: isDiscount ? this.price(discount, 'cbc:Amount') : undefined,
          grossPrice: isDiscount ? this.price(discount, 'cbc:BaseAmount') : undefined,
          baseQuantity: this.decimalText(baseQuantity),
          baseQuantityUnitCode: this.attribute(baseQuantity, 'unitCode'),
        }),
        vat: compact(this.taxCategory(this.one(item, 'cac:ClassifiedTaxCategory'))),
        item: compact({
          name: this.text(item, 'cbc:Name'),
          description: this.text(item, 'cbc:Description'),
          sellerId: this.text(item, 'cac:SellersItemIdentification/cbc:ID'),
          buyerId: this.text(item, 'cac:BuyersItemIdentification/cbc:ID'),
          standardId: this.schemedId(item, 'cac:StandardItemIdentification/cbc:ID'),
          classifications: list(
            this.children(item, 'cac:CommodityClassification').map((classification) => {
              const code = this.at(classification, 'cbc:ItemClassificationCode');
              return compact({
                id: this.leafText(code),
                schemeId: this.attribute(code, 'listID'),
                schemeVersion: this.attribute(code, 'listVersionID'),
              });
            }),
          ),
          originCountry: this.text(item, 'cac:OriginCountry/cbc:IdentificationCode'),
          attributes: list(
            this.children(item, 'cac:AdditionalItemProperty').map((property) =>
              compact({ name: this.text(property, 'cbc:Name'), value: this.text(property, 'cbc:Value') }),
            ),
          ),
        }),
      }) ?? {}
    );
  }

  quantity(line: Node): Data {
    const quantity = this.at(line, this.kind === 'Invoice' ? 'cbc:InvoicedQuantity' : 'cbc:CreditedQuantity');
    return { quantity: this.decimalText(quantity), unitCode: this.attribute(quantity, 'unitCode') };
  }

  // --- The whole document --------------------------------------------------------------------

  /** cac:AdditionalDocumentReference: the invoiced object (code 130), a credit note's project (code 50) or a supporting document. */
  documentReferences(document: Node): { invoicedObject: Data | undefined; project: string | undefined; supporting: Data[] | undefined } {
    let invoicedObject: Data | undefined;
    let project: string | undefined;
    const supporting: (Data | undefined)[] = [];
    for (const reference of this.children(document, 'cac:AdditionalDocumentReference')) {
      const code = this.peek(reference, 'cbc:DocumentTypeCode');
      const isProject = code === '50' && this.kind === 'CreditNote';
      if ((code === '130' && invoicedObject !== undefined) || (isProject && project !== undefined)) {
        this.repeats([reference], code === '130' ? 'invoiced object identifier' : 'project reference');
      } else if (code === '130') {
        this.text(reference, 'cbc:DocumentTypeCode');
        invoicedObject = this.schemedId(reference, 'cbc:ID');
      } else if (isProject) {
        this.text(reference, 'cbc:DocumentTypeCode');
        project = this.text(reference, 'cbc:ID');
      } else {
        const attachment = this.one(reference, 'cac:Attachment');
        const embedded = this.one(attachment, 'cbc:EmbeddedDocumentBinaryObject');
        supporting.push(
          compact({
            reference: this.text(reference, 'cbc:ID'),
            description: this.text(reference, 'cbc:DocumentDescription'),
            externalLocation: this.text(attachment, 'cac:ExternalReference/cbc:URI'),
            attachment: compact({
              // Base64 may be wrapped over several lines; whitespace carries nothing in it.
              content: this.leafText(embedded)?.replace(/\s+/g, ''),
              mimeCode: this.attribute(embedded, 'mimeCode'),
              filename: this.attribute(embedded, 'filename'),
            }),
          }),
        );
      }
    }
    return { invoicedObject, project, supporting: list(supporting) };
  }

  /**
   * The invoicing period (BG-14). UBL's cac:InvoicePeriod also carries the VAT point date code (BT-8),
   * so it may hold no period at all; one that holds nothing is kept, so validation can report it (BR-CO-19).
   */
  invoicingPeriod(period: Node | undefined): Data | undefined {
    if (period === undefined) return undefined;
    const dates = compact({ startDate: this.text(period, 'cbc:StartDate'), endDate: this.text(period, 'cbc:EndDate') });
    return dates ?? (this.peek(period, 'cbc:DescriptionCode') === undefined ? {} : undefined);
  }

  /** An invoice note, with its subject code (BT-21) split off when it starts with #CODE#. */
  note(node: Node): Data | undefined {
    const text = this.leafText(node);
    const match = text === undefined ? null : NOTE_SUBJECT.exec(text);
    if (match === null) return compact({ note: text });
    return compact({ subjectCode: match[1], note: match[2] === '' ? undefined : match[2] });
  }

  document(document: Node): Data {
    this.currency = this.peek(document, 'cbc:DocumentCurrencyCode');
    const accountingCurrency = this.text(document, 'cbc:TaxCurrencyCode');
    const isInvoice = this.kind === 'Invoice';

    const order = this.one(document, 'cac:OrderReference');
    const salesOrder = this.text(order, 'cbc:SalesOrderID');
    const orderId = this.text(order, 'cbc:ID');
    const period = this.one(document, 'cac:InvoicePeriod');
    const delivery = this.one(document, 'cac:Delivery');
    const location = this.one(delivery, 'cac:DeliveryLocation');
    const taxRepresentative = this.one(document, 'cac:TaxRepresentativeParty');
    const references = this.documentReferences(document);

    const creditorIds: string[] = [];
    const seller = this.seller(this.at(document, 'cac:AccountingSupplierParty/cac:Party'), creditorIds);
    const payee = this.payee(this.one(document, 'cac:PayeeParty'), creditorIds);
    const payment = this.payment(document, creditorIds);
    const totals = this.one(document, 'cac:LegalMonetaryTotal');
    const tax = this.taxTotals(document, accountingCurrency);
    const lines = this.children(document, isInvoice ? 'cac:InvoiceLine' : 'cac:CreditNoteLine');

    return (
      compact({
        number: this.text(document, 'cbc:ID'),
        issueDate: this.text(document, 'cbc:IssueDate'),
        typeCode: this.text(document, isInvoice ? 'cbc:InvoiceTypeCode' : 'cbc:CreditNoteTypeCode'),
        currencyCode: this.text(document, 'cbc:DocumentCurrencyCode'),
        vatAccountingCurrencyCode: accountingCurrency,
        vatPointDate: this.text(document, 'cbc:TaxPointDate'),
        vatPointDateCode: this.text(period, 'cbc:DescriptionCode'),
        dueDate: isInvoice ? this.text(document, 'cbc:DueDate') : payment.dueDate,
        buyerReference: this.text(document, 'cbc:BuyerReference'),
        projectReference: isInvoice ? this.text(document, 'cac:ProjectReference/cbc:ID') : references.project,
        contractReference: this.text(document, 'cac:ContractDocumentReference/cbc:ID'),
        // NA stands in for the purchase order reference when only a sales order reference is given.
        purchaseOrderReference: orderId?.trim() === 'NA' && salesOrder !== undefined ? undefined : orderId,
        salesOrderReference: salesOrder,
        receivingAdviceReference: this.text(document, 'cac:ReceiptDocumentReference/cbc:ID'),
        despatchAdviceReference: this.text(document, 'cac:DespatchDocumentReference/cbc:ID'),
        tenderOrLotReference: this.text(document, 'cac:OriginatorDocumentReference/cbc:ID'),
        invoicedObjectIdentifier: references.invoicedObject,
        buyerAccountingReference: this.text(document, 'cbc:AccountingCost'),
        paymentTerms: this.text(document, 'cac:PaymentTerms/cbc:Note'),
        notes: list(this.children(document, 'cbc:Note').map((note) => this.note(note))),
        processControl: compact({
          businessProcessType: this.text(document, 'cbc:ProfileID'),
          specificationIdentifier: this.text(document, 'cbc:CustomizationID'),
        }),
        precedingInvoices: list(
          this.children(document, 'cac:BillingReference').map((billing) => {
            const preceding = this.one(billing, 'cac:InvoiceDocumentReference');
            return compact({ number: this.text(preceding, 'cbc:ID'), issueDate: this.text(preceding, 'cbc:IssueDate') });
          }),
        ),
        seller,
        buyer: this.buyer(this.at(document, 'cac:AccountingCustomerParty/cac:Party')),
        payee,
        taxRepresentative: compact({
          name: this.text(taxRepresentative, 'cac:PartyName/cbc:Name'),
          vatId: this.vatId(taxRepresentative),
          address: this.address(this.one(taxRepresentative, 'cac:PostalAddress')),
        }),
        delivery: compact({
          partyName: this.text(delivery, 'cac:DeliveryParty/cac:PartyName/cbc:Name'),
          locationId: this.schemedId(location, 'cbc:ID'),
          actualDeliveryDate: this.text(delivery, 'cbc:ActualDeliveryDate'),
          address: this.address(this.one(location, 'cac:Address')),
        }),
        invoicingPeriod: this.invoicingPeriod(period),
        paymentInstructions: payment.instructions,
        ...this.allowancesAndCharges(document, 'document'),
        totals: compact({
          lineNetTotal: this.amount(totals, 'cbc:LineExtensionAmount'),
          allowanceTotal: this.amount(totals, 'cbc:AllowanceTotalAmount'),
          chargeTotal: this.amount(totals, 'cbc:ChargeTotalAmount'),
          totalWithoutVat: this.amount(totals, 'cbc:TaxExclusiveAmount'),
          vatTotal: tax.vatTotal,
          vatTotalInAccountingCurrency: tax.vatTotalInAccountingCurrency,
          totalWithVat: this.amount(totals, 'cbc:TaxInclusiveAmount'),
          paidAmount: this.amount(totals, 'cbc:PrepaidAmount'),
          roundingAmount: this.amount(totals, 'cbc:PayableRoundingAmount'),
          amountDue: this.amount(totals, 'cbc:PayableAmount'),
        }),
        vatBreakdown: tax.vatBreakdown,
        supportingDocuments: references.supporting,
        lines: lines.map((line) => this.line(line)),
      }) ?? {}
    );
  }
}

/** Schema locations carry no invoice data. */
function isBookkeeping(_node: XmlTreeNode, attribute: XmlTreeAttribute): boolean {
  return attribute.namespace === SCHEMA_INSTANCE_NAMESPACE;
}

/**
 * Digital signatures where UBL puts them, in ext:UBLExtensions/ext:UBLExtension/ext:ExtensionContent:
 * a ds:Signature, or UBL 2.1's sig:UBLDocumentSignatures, which wraps ds:Signature elements with
 * their IDs (UBL-CommonSignatureComponents-2.1.xsd).
 */
function signatures(root: XmlTreeNode): XmlTreeNode[] {
  const inExtension = (node: XmlTreeNode, name: string): XmlTreeNode[] =>
    node.children.filter((child) => child.name === name && child.namespace === EXTENSION_NAMESPACE);
  return inExtension(root, 'UBLExtensions')
    .flatMap((extensions) => inExtension(extensions, 'UBLExtension'))
    .flatMap((extension) => inExtension(extension, 'ExtensionContent'))
    .flatMap((content) =>
      content.children.filter(
        (child) =>
          (child.name === 'Signature' && child.namespace === SIGNATURE_NAMESPACE) ||
          (child.name === 'UBLDocumentSignatures' && child.namespace === SIGNATURES_NAMESPACE),
      ),
    );
}

/** Reads UBL XML. Throws only when the input isn't readable XML or isn't a UBL Invoice or CreditNote. */
export function readUbl(xml: string): ReadResult {
  let root: XmlTreeNode;
  try {
    root = parseXml(xml);
  } catch (error) {
    if (error instanceof XmlReadError) throw new UblReadError(error.message);
    throw error;
  }
  return readUblTree(root);
}

/** Reads a parsed UBL document. Throws only when it isn't a UBL Invoice or CreditNote. */
export function readUblTree(root: XmlTreeNode): ReadResult {
  const kind =(['Invoice', 'CreditNote'] as const).find((name) => root.name === name && root.namespace === UBL_NAMESPACES[name]);
  if (kind === undefined) {
    throw new UblReadError('This is not a UBL 2.1 invoice or credit note (expected Invoice or CreditNote in the UBL namespace).');
  }
  const reader = new Reader(kind);
  for (const signature of signatures(root)) {
    reader.issue({ severity: 'info', message: 'The invoice carries a digital signature, which was not checked.', xmlPath: signature.path });
    reader.markHandled(signature);
  }
  const data = reader.document(root);
  reader.reportUnread(root, isBookkeeping);
  return checkModel(data, reader.issues);
}
