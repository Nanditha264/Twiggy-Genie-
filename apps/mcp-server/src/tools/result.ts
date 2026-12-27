import { ZodError } from "zod";
import { AppError } from "@twiggy/commerce-api";
import type { McpToolName } from "@twiggy/shared-types";

export interface McpToolSuccessPayload<T> {
  success: true;
  data: T;
  meta: {
    tool: McpToolName;
    [key: string]: unknown;
  };
}

export interface McpToolErrorPayload {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
  meta: {
    tool: McpToolName;
  };
}

export interface McpToolCallResult {
  [key: string]: unknown;
  content: Array<{ type: "text"; text: string }>;
  structuredContent: Record<string, unknown>;
  isError?: boolean;
}

export function formatToolSuccess<T>(
  tool: McpToolName,
  data: T,
  extraMeta?: Record<string, unknown>,
): McpToolCallResult {
  const payload: McpToolSuccessPayload<T> = {
    success: true,
    data,
    meta: {
      tool,
      ...(extraMeta ?? {}),
    },
  };
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload as unknown as Record<string, unknown>,
  };
}

export function formatToolError(tool: McpToolName, error: unknown): McpToolCallResult {
  let code = "INTERNAL_SERVER_ERROR";
  let message = "An unexpected error occurred while executing the tool.";
  let details: unknown;

  if (error instanceof AppError) {
    code = error.code;
    message = error.message;
    details = error.details;
  } else if (error instanceof ZodError) {
    code = "VALIDATION_ERROR";
    message = "Invalid tool arguments";
    details = error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
  }

  const payload: McpToolErrorPayload = {
    success: false,
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
    meta: { tool },
  };

  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload as unknown as Record<string, unknown>,
  };
}
