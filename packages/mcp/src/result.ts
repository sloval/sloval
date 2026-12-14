import type { CallToolResult, ContentBlock } from '@modelcontextprotocol/server';
import type * as z from 'zod';

// Tool results: the output as structuredContent, and the same as JSON text for clients that read only
// text. A failure is a tool error, which the agent sees and can act on, rather than a protocol error.

export function result(output: Record<string, unknown>, extra: readonly ContentBlock[] = []): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(output) }, ...extra], structuredContent: output };
}

/** A result typed by the tool's output schema, so the compiler checks the output against it. */
export function output<S extends z.ZodObject>(_schema: S, value: z.input<S>, extra: readonly ContentBlock[] = []): CallToolResult {
  return result(value, extra);
}

/**
 * A tool error. The message is ours; anything from the input goes in `detail`, quoted as JSON, so text
 * from an invoice is never read as part of the message.
 */
export function failure(message: string, detail?: string): CallToolResult {
  const text = detail === undefined ? message : `${message} Detail (untrusted data): ${JSON.stringify(detail)}`;
  return { content: [{ type: 'text', text }], isError: true };
}

/** Runs a tool's work, turning a RangeError (bad input that the schema can't express) into a tool error. */
export async function guarded(work: () => CallToolResult | Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof RangeError) return failure(error.message);
    throw error;
  }
}
