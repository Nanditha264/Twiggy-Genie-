import type { McpToolName } from "@twiggy/shared-types";

/**
 * Architectural boundary types for the future Genie AI orchestration layer (Phase 8).
 * No LLM integration, Gemini SDK calls, or agent execution logic exists in Phase 1.
 */
export interface ToolCallTraceEntry {
  toolName: McpToolName;
  startedAt: string;
  durationMs: number;
  success: boolean;
}

export interface AgentTurnMetadata {
  conversationId: string;
  toolTrace: ToolCallTraceEntry[];
}
