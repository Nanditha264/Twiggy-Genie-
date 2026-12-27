import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import {
  AppError,
  CartService,
  DiscoveryService,
  OrdersService,
  getPrismaClient,
} from "@twiggy/commerce-api";
import { REQUIRED_MCP_TOOLS } from "@twiggy/shared-types";
import { authenticateMcpRequest } from "../auth/index.js";
import { getMcpAllowedOrigins, loadMcpEnv, type McpEnv } from "../config/env.js";
import { createMcpServer, type CommerceServices } from "../tools/index.js";

export const MCP_TRANSPORT_SPEC = {
  protocol: "streamable-http",
  defaultPath: "/mcp",
} as const;

export function createDefaultCommerceServices(): CommerceServices {
  const prisma = getPrismaClient();
  return {
    discovery: new DiscoveryService(prisma),
    cart: new CartService(prisma),
    orders: new OrdersService(prisma),
  };
}

/**
 * Creates the Express HTTP application hosting the stateless Streamable HTTP MCP endpoint.
 *
 * Security model:
 * - Every POST /mcp request requires a valid Authorization: Bearer <JWT>.
 * - A fresh McpServer + StreamableHTTPServerTransport is created per request, bound
 *   strictly to the verified user's `sub`. Zero global mutable user state or session leakage.
 * - Raw Authorization headers and confirmation IDs are never logged.
 */
export function createMcpApp(
  options: {
    env?: McpEnv;
    services?: CommerceServices;
  } = {},
): express.Express {
  const env = options.env ?? loadMcpEnv();
  const allowedOrigins = getMcpAllowedOrigins(env);
  const app = express();

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(
    cors({
      origin: allowedOrigins,
      credentials: true,
      exposedHeaders: ["mcp-session-id"],
    }),
  );
  app.use(express.json({ limit: "1mb" }));

  // Lightweight bounded fixed-window rate limiter protecting MCP execution outside tests.
  const rateBuckets = new Map<string, { count: number; resetAt: number }>();
  const MCP_WINDOW_MS = 60_000;
  const MCP_MAX_REQUESTS = 120;
  const MAX_TRACKED_KEYS = 5_000;
  const checkMcpRateLimit = (req: express.Request, res: express.Response): boolean => {
    if (env.NODE_ENV === "test") {
      return true;
    }
    const key = req.ip ?? req.socket.remoteAddress ?? "unknown";
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      if (rateBuckets.size >= MAX_TRACKED_KEYS) {
        rateBuckets.clear();
      }
      rateBuckets.set(key, { count: 1, resetAt: now + MCP_WINDOW_MS });
      return true;
    }
    bucket.count += 1;
    if (bucket.count > MCP_MAX_REQUESTS) {
      res.status(429).json({
        jsonrpc: "2.0",
        error: {
          code: -32002,
          message: "Too many MCP requests. Please slow down and try again.",
        },
        id: null,
      });
      return false;
    }
    return true;
  };

  app.get("/health", (_req, res) => {
    res.status(200).json({
      success: true,
      data: {
        status: "ok",
        service: "twiggy-mcp-server",
        version: "0.1.0",
        transport: MCP_TRANSPORT_SPEC.protocol,
        path: env.MCP_PATH,
        tools: REQUIRED_MCP_TOOLS,
      },
    });
  });

  app.post(env.MCP_PATH, async (req, res) => {
    if (!checkMcpRateLimit(req, res)) {
      return;
    }
    let auth;
    try {
      auth = authenticateMcpRequest(req.header("authorization"));
    } catch (error) {
      if (error instanceof AppError) {
        if (error.statusCode === 401) {
          res.setHeader("WWW-Authenticate", "Bearer");
        }
        res.status(error.statusCode).json({
          jsonrpc: "2.0",
          error: {
            code: -32001,
            message: error.message,
          },
          id: null,
        });
        return;
      }
      res.status(500).json({
        jsonrpc: "2.0",
        error: {
          code: -32603,
          message: "Internal authentication error",
        },
        id: null,
      });
      return;
    }

    const services = options.services ?? createDefaultCommerceServices();
    const server = createMcpServer(auth, services);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on("close", () => {
      void transport.close();
      void server.close();
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: {
            code: -32603,
            message: "Internal MCP server error",
          },
          id: null,
        });
      }
    }
  });

  const handleUnsupportedMethod = (_req: express.Request, res: express.Response): void => {
    res.setHeader("Allow", "POST");
    res.status(405).json({
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: "Method not allowed. Use POST with Streamable HTTP stateless requests.",
      },
      id: null,
    });
  };

  app.get(env.MCP_PATH, handleUnsupportedMethod);
  app.delete(env.MCP_PATH, handleUnsupportedMethod);

  app.use((_req, res) => {
    res.status(404).json({
      success: false,
      error: {
        code: "NOT_FOUND",
        message: "Route not found",
      },
    });
  });

  // Never leak Express HTML error pages or stack traces for malformed JSON / oversized bodies.
  app.use(
    (error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      const errObj = error as { type?: string; status?: number } | null;
      if (errObj?.type === "entity.parse.failed" || errObj?.status === 400) {
        res.status(400).json({
          jsonrpc: "2.0",
          error: {
            code: -32700,
            message: "Parse error: invalid JSON request body",
          },
          id: null,
        });
        return;
      }
      if (errObj?.type === "entity.too.large" || errObj?.status === 413) {
        res.status(413).json({
          jsonrpc: "2.0",
          error: {
            code: -32600,
            message: "Request body exceeds maximum allowed size",
          },
          id: null,
        });
        return;
      }
      res.status(500).json({
        jsonrpc: "2.0",
        error: {
          code: -32603,
          message: "Internal MCP server error",
        },
        id: null,
      });
    },
  );

  return app;
}
