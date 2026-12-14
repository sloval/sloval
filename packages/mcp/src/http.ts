import type { IncomingMessage, ServerResponse } from 'node:http';
import { localhostHostValidation, localhostOriginValidation, toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler, type McpHttpHandler, type McpServer } from '@modelcontextprotocol/server';
import type { CompanyDirectory } from '@sloval/lookup/companies';
import type { ViesOptions } from '@sloval/lookup/vies';
import { createSlovalServer, type SlovalServerOptions } from './server.ts';
import { registerLookupTools } from './tools/lookups.ts';

// The MCP server over Streamable HTTP: the start of the hosted side. It serves the 2026-07-28 spec and,
// statelessly, clients still on 2025-11-25 or earlier. It adds what only the hosted side has: company
// lookups, the VIES check and KoSIT. Access control comes with the hosted deployment, so for now it
// answers only on localhost.

/** The MCP endpoint's path. */
export const MCP_PATH = '/mcp';

/**
 * An invoice may be up to 10 million characters (core's limit), and JSON escaping adds to that. An image
 * for upn_qr_parse may be up to 30 million characters of base64 (image.ts).
 */
const MAX_BODY = 32 * 1024 * 1024;

export interface HostedOptions extends SlovalServerOptions {
  readonly companies?: CompanyDirectory | undefined;
  readonly vies?: ViesOptions | undefined;
}

export function createHostedServer(options: HostedOptions): McpServer {
  // Never the local files: the server's files aren't the client's.
  const server = createSlovalServer({ ...options, localFiles: false });
  registerLookupTools(server, { companies: options.companies, vies: options.vies });
  return server;
}

export function createHttpHandler(options: HostedOptions): McpHttpHandler {
  // A server per request, as the stateless transport asks; the database and clients are shared.
  return createMcpHandler(() => createHostedServer(options), { maxRequestBodySize: MAX_BODY });
}

/** A Node request listener for the MCP endpoint, which refuses hosts and origins other than localhost. */
export function localRequestListener(handler: McpHttpHandler): (request: IncomingMessage, response: ServerResponse) => void {
  const node = toNodeHandler(handler, { maxRequestBodySize: MAX_BODY });
  const validHost = localhostHostValidation();
  const validOrigin = localhostOriginValidation();
  return (request, response) => {
    if (!validHost(request, response) || !validOrigin(request, response)) return;
    // The path is compared as written: parsing an arbitrary request target as a URL can throw.
    if ((request.url ?? '/').split('?', 1)[0] !== MCP_PATH) {
      response.writeHead(404).end();
      return;
    }
    // A server's requests always have a method and URL; Node's type allows none for client-side messages.
    void node(request as IncomingMessage & { method: string; url: string }, response);
  };
}
