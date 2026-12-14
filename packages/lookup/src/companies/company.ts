import type { SourceId } from './sources.ts';

/** A taxpayer or business register unit, from the FURS lists and the business register (PRS). */
export interface Company {
  /**
   * The register's full name when PRS has the unit, otherwise the name on the FURS list (in capitals).
   * Absent in the rare case that neither gives one.
   */
  name?: string;
  /** The tax number (davčna številka), 8 digits. Business units in PRS that aren't taxpayers have none. */
  taxNumber?: string;
  /** The registration number (matična številka), 10 digits: 7 for the entity, then 000 or a business unit's number. */
  registrationNumber?: string;
  /** Which FURS list has it: legal entities, or natural persons with a registered activity, such as a sole proprietor (s.p.). */
  taxpayer?: 'legal-entity' | 'natural-person';
  /** The legal form in the business register, such as »Družba z omejeno odgovornostjo d.o.o.«. */
  legalForm?: string;
  address?: CompanyAddress;
  /** The main activity's code in the standard classification (SKD), such as 64.190. */
  activityCode?: string;
  /** Present when the taxpayer is identified for VAT. */
  vat?: CompanyVat;
}

export interface CompanyAddress {
  /** The address on one line, as the FURS list gives it. */
  text?: string;
  /** The address in parts, as the business register gives it. */
  street?: string;
  houseNumber?: string;
  settlement?: string;
  postcode?: string;
  post?: string;
  country?: string;
}

/**
 * What the first column of the FURS lists marks:
 * - `limited`: not a VAT payer, identified only under Art. 76a ZDDV-1;
 * - `road-passenger-transport`: the special scheme for occasional international road passenger transport;
 * - `group`: a VAT group;
 * - `group-member`: a member of a VAT group.
 */
export type VatStatus = 'limited' | 'road-passenger-transport' | 'group' | 'group-member';

export interface CompanyVat {
  /** The VAT identification number: SI and the tax number. */
  number: string;
  /** The date of registration for VAT, when FURS gives it. */
  since?: string;
  status?: VatStatus;
  /** For a member of a VAT group, the group's VAT number. VIES knows the group's number, not the member's. */
  group?: string;
}

/** Where the data came from and when, for the attribution that CC BY 4.0 asks for. */
export interface CompanyDataSource {
  id: SourceId;
  publisher: string;
  title: string;
  url: string;
  licence: string;
  /** The day the file was downloaded. */
  retrieved: string;
  /** When the publisher last changed the file, from its Last-Modified header. */
  modified?: string;
  /** How many records the file had. */
  records: number;
}

export interface CompanyLookup {
  /** How the query was read: a tax number (or VAT number), a registration number, or a name. */
  by: 'tax-number' | 'registration-number' | 'name';
  /** The query as it was searched: the digits of a number, or the words of a name. */
  query: string;
  companies: Company[];
  sources: CompanyDataSource[];
}
