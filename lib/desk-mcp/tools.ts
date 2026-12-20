/** lib/desk-mcp/tools.ts — every tool that is answered by a desk route. */
import type { DeskTool } from "./types.ts";
import { INBOX_TOOLS } from "./tools-inbox.ts";
import { CALL_TOOLS } from "./tools-calls.ts";
import { DOC_TOOLS } from "./tools-docs.ts";
import { SYSTEM_TOOLS } from "./tools-system.ts";

export const ROUTE_TOOLS: readonly DeskTool[] = [...INBOX_TOOLS, ...CALL_TOOLS, ...DOC_TOOLS, ...SYSTEM_TOOLS];
