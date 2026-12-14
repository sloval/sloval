#!/usr/bin/env node
import { createServer } from 'node:http';
import { CompanyDirectory } from '@sloval/lookup/companies';
import { kositClient } from '@sloval/validate';
import { createHttpHandler, localRequestListener, MCP_PATH } from '../http.ts';

// The MCP server over Streamable HTTP on localhost, configured by environment variables:
//   SLOVAL_HTTP_PORT     the port, 8082 unless given;
//   SLOVAL_COMPANIES_DB  the company database that pnpm lookup:import builds, for company_lookup;
//   SLOVAL_KOSIT_URL     a KoSIT daemon, such as http://127.0.0.1:8081, for the Peppol rules;
//   SLOVAL_VIES=off      to leave out vat_number_check, which asks the European Commission's VIES.
// It logs its own settings and KoSIT's failures, never a request or a document: results can be personal data.

const port = Number(process.env.SLOVAL_HTTP_PORT ?? '8082');
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new RangeError('SLOVAL_HTTP_PORT must be a port number.');
const database = process.env.SLOVAL_COMPANIES_DB;
const kositUrl = process.env.SLOVAL_KOSIT_URL;
const companies = database === undefined || database === '' ? undefined : CompanyDirectory.open(database);
const kosit = kositUrl === undefined || kositUrl === '' ? undefined : kositClient({ url: kositUrl });
const vies = process.env.SLOVAL_VIES === 'off' ? undefined : {};

// KoSIT's failures go to the log without the document; clients get the offline checks and peppolRules: unavailable.
const onKositError = (error: Error) => process.stderr.write(`KoSIT failed: ${error.message}\n`);
const handler = createHttpHandler({ companies, kosit, vies, onKositError });
void kosit?.healthy().then((healthy) => {
  if (!healthy) process.stderr.write(`KoSIT at ${String(kositUrl)} is not answering; invoice_validate will say the Peppol rules are unavailable.\n`);
});
const server = createServer(localRequestListener(handler));
server.listen(port, '127.0.0.1', () => {
  const hosted = [companies && 'company_lookup', vies && 'vat_number_check', kosit && 'KoSIT'].filter(Boolean).join(', ') || 'none';
  process.stderr.write(`sloval MCP server on http://127.0.0.1:${String(port)}${MCP_PATH} (hosted tools: ${hosted})\n`);
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close();
    void handler.close();
    companies?.close();
  });
}
