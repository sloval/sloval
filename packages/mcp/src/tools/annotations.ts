import type { ToolAnnotations } from '@modelcontextprotocol/server';

/** Every Phase 1 tool only reads: it computes from its input and changes nothing. */
export const READ_ONLY: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

/** A read-only tool that asks an outside service, whose answer can change. */
export const READ_ONLY_OPEN_WORLD: ToolAnnotations = { ...READ_ONLY, idempotentHint: false, openWorldHint: true };
