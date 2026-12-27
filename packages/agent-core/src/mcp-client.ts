import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { AgentToolCallTrace, McpToolName } from "@twiggy/shared-types";
import {
  assertAllowedMcpTool,
  assertSafeToolArguments,
  sanitizeTraceArguments,
} from "./safety-policy.js";

export interface McpToolExecutionResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
  meta?: Record<string, unknown>;
  trace: AgentToolCallTrace;
}

export interface McpToolClient {
  callTool<T = unknown>(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<McpToolExecutionResult<T>>;
  close(): Promise<void>;
}

/**
 * Official @modelcontextprotocol/sdk Streamable HTTP client adapter.
 * Connects using the caller's verified JWT and enforces the exact 8-tool allowlist.
 */
export class TwiggyMcpClientAdapter implements McpToolClient {
  private readonly serverUrl: URL;
  private readonly bearerToken: string;
  private client: Client | null = null;

  constructor(options: { serverUrl: string; bearerToken: string }) {
    if (!options.bearerToken.trim()) {
      throw new Error("Bearer JWT is required to initialize Twiggy MCP client.");
    }
    this.serverUrl = new URL(options.serverUrl);
    this.bearerToken = options.bearerToken.trim();
  }

  private async ensureConnected(): Promise<Client> {
    if (this.client) {
      return this.client;
    }
    const client = new Client({
      name: "twiggy-genie-agent",
      version: "0.1.0",
    });
    const transport = new StreamableHTTPClientTransport(this.serverUrl, {
      requestInit: {
        headers: {
          Authorization: `Bearer ${this.bearerToken}`,
        },
      },
    });
    await client.connect(transport);
    this.client = client;
    return client;
  }

  async callTool<T = unknown>(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<McpToolExecutionResult<T>> {
    assertAllowedMcpTool(toolName);
    assertSafeToolArguments(toolName, args);

    const startedAtIso = new Date().toISOString();
    const startedMs = Date.now();
    const sanitizedArgs = sanitizeTraceArguments(args);

    try {
      const client = await this.ensureConnected();
      const raw = (await client.callTool({
        name: toolName,
        arguments: args,
      })) as {
        isError?: boolean;
        structuredContent?: Record<string, unknown>;
        content?: Array<{ type: string; text?: string }>;
      };

      const durationMs = Date.now() - startedMs;
      const structured = raw.structuredContent;

      if (structured && typeof structured.success === "boolean") {
        if (structured.success) {
          return {
            success: true,
            data: structured.data as T,
            meta:
              structured.meta && typeof structured.meta === "object"
                ? (structured.meta as Record<string, unknown>)
                : undefined,
            trace: {
              toolName: toolName as McpToolName,
              arguments: sanitizedArgs,
              startedAt: startedAtIso,
              durationMs,
              success: true,
            },
          };
        }

        const errObj = structured.error as
          { code?: string; message?: string; details?: unknown } | undefined;
        const errorCode = errObj?.code ?? "TOOL_ERROR";
        return {
          success: false,
          error: {
            code: errorCode,
            message: errObj?.message ?? "Tool execution failed",
            ...(errObj?.details !== undefined ? { details: errObj.details } : {}),
          },
          trace: {
            toolName: toolName as McpToolName,
            arguments: sanitizedArgs,
            startedAt: startedAtIso,
            durationMs,
            success: false,
            errorCode,
          },
        };
      }

      if (raw.isError) {
        const text = raw.content?.[0]?.text ?? "MCP tool returned an error";
        return {
          success: false,
          error: {
            code: "MCP_TOOL_ERROR",
            message: text,
          },
          trace: {
            toolName: toolName as McpToolName,
            arguments: sanitizedArgs,
            startedAt: startedAtIso,
            durationMs,
            success: false,
            errorCode: "MCP_TOOL_ERROR",
          },
        };
      }

      return {
        success: false,
        error: {
          code: "INVALID_TOOL_RESPONSE",
          message: "MCP server returned an unrecognized response format.",
        },
        trace: {
          toolName: toolName as McpToolName,
          arguments: sanitizedArgs,
          startedAt: startedAtIso,
          durationMs,
          success: false,
          errorCode: "INVALID_TOOL_RESPONSE",
        },
      };
    } catch {
      const durationMs = Date.now() - startedMs;
      return {
        success: false,
        error: {
          code: "MCP_CONNECTION_ERROR",
          message: "Unable to complete the request with the Twiggy MCP server.",
        },
        trace: {
          toolName: toolName as McpToolName,
          arguments: sanitizedArgs,
          startedAt: startedAtIso,
          durationMs,
          success: false,
          errorCode: "MCP_CONNECTION_ERROR",
        },
      };
    }
  }

  async close(): Promise<void> {
    if (this.client) {
      const active = this.client;
      this.client = null;
      await active.close();
    }
  }
}
