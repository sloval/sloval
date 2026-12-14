import type { McpServer } from '@modelcontextprotocol/server';
import { MAX_LIMIT, MAX_QUERY_LENGTH, type CompanyDirectory } from '@sloval/lookup/companies';
import { checkVatNumber, splitVatNumber, ViesError, type ViesOptions } from '@sloval/lookup/vies';
import * as z from 'zod';
import { failure, guarded, output } from '../result.ts';
import { Company, CompanyDataSource } from '../schemas.ts';
import { READ_ONLY, READ_ONLY_OPEN_WORLD } from './annotations.ts';

// Company lookups and the VIES check (T8). They run on the hosted side only: the company data is a
// large file built nightly, and the brief has only the hosted side talk to VIES. A result can be a
// natural person's name and address, so nothing here logs one.

const CompanyLookupOutput = z.strictObject({
  by: z.enum(['tax-number', 'registration-number', 'name']).describe('How the query was read.'),
  query: z.string(),
  companies: z.array(Company).describe('Best matches first. Names and addresses may be personal data (sole proprietors).'),
  sources: z.array(CompanyDataSource).describe('Where the data comes from, under CC BY 4.0: name the sources when you show it.'),
});

const VatNumberOutput = z.strictObject({
  vatNumber: z.string(),
  countryCode: z.string(),
  valid: z.boolean().describe('Whether the issuing member state has the number as valid.'),
  checkedAt: z.string().describe("VIES's time of the check."),
  name: z.string().optional().describe("The holder's name, when the member state shares it. May be personal data."),
  address: z.string().optional().describe("The holder's address, when the member state shares it."),
  vatGroup: z.string().optional().describe("For a member of a Slovenian VAT group, the group's VAT number, which VIES knows instead."),
  note: z.string().optional(),
});

export function registerLookupTools(server: McpServer, options: { readonly companies?: CompanyDirectory | undefined; readonly vies?: ViesOptions | undefined }): void {
  const { companies, vies } = options;
  if (companies !== undefined) {
    server.registerTool(
      'company_lookup',
      {
        title: 'Look up a Slovenian company',
        description:
          "Finds Slovenian companies and sole proprietors by tax number (8 digits, with or without SI), registration number (matična številka, 7 or 10 digits) or name, in FURS's taxpayer lists and AJPES's business register. Gives the name, address, legal form, activity and VAT registration.",
        inputSchema: z.object({
          query: z.string().max(MAX_QUERY_LENGTH).describe('A tax number, a registration number, or words of the name.'),
          limit: z.int().min(1).max(MAX_LIMIT).default(10).describe('How many companies at most.'),
        }),
        outputSchema: CompanyLookupOutput,
        annotations: READ_ONLY,
      },
      ({ query, limit }) => guarded(() => output(CompanyLookupOutput, companies.lookup(query, limit))),
    );
  }

  if (vies !== undefined) {
    server.registerTool(
      'vat_number_check',
      {
        title: 'Check an EU VAT number',
        description:
          "Checks an EU VAT number with the European Commission's VIES service: whether the issuing member state has it as valid, with the holder's name and address when that state shares them. The number needs its country code, such as SI12345678 (Greece is EL).",
        inputSchema: z.object({ vatNumber: z.string().max(20).describe('The VAT number with its country code, e.g. SI82646716.') }),
        outputSchema: VatNumberOutput,
        annotations: READ_ONLY_OPEN_WORLD,
      },
      ({ vatNumber }) =>
        guarded(async () => {
          let check;
          try {
            check = await checkVatNumber(vatNumber, vies);
          } catch (error) {
            if (error instanceof ViesError) return failure(`${error.message} (${error.code})${error.retry ? ' Trying again later may help.' : ''}`);
            throw error;
          }
          // Only a Slovenian tax number (8 digits) names a company; the lookup must find that very number.
          let group: string | undefined;
          const { number } = splitVatNumber(vatNumber);
          if (!check.valid && check.countryCode === 'SI' && companies !== undefined && /^\d{8}$/.test(number)) {
            const found = companies.lookup(number, 1);
            const company = found.companies[0];
            if (found.by === 'tax-number' && company?.taxNumber === number) group = company.vat?.group;
          }
          return output(VatNumberOutput, {
            ...check,
            ...(group === undefined
              ? {}
              : {
                  vatGroup: group,
                  note: "The number belongs to a member of a Slovenian VAT group, and VIES has only the group's VAT number as valid; vatGroup gives it.",
                }),
          });
        }),
    );
  }
}
