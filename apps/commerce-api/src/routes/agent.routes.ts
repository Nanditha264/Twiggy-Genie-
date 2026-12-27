import { Router, type Router as ExpressRouter } from "express";
import {
  conversationIdParamSchema,
  createConversationSchema,
  sendAgentMessageSchema,
} from "@twiggy/validation";
import { sendError, sendSuccess } from "../common/api-response.js";
import { UnauthorizedError } from "../common/app-error.js";
import { acquireUserSseSlot, openSseStream, releaseUserSseSlot } from "../common/sse.js";
import { getPrismaClient } from "../config/database.js";
import { getAuthContext, requireAuth } from "../middleware/auth.js";
import {
  agentConversationCreateRateLimit,
  agentMessageRateLimit,
} from "../middleware/rate-limit.js";
import { validateRequest } from "../middleware/validate.js";
import { AgentService } from "../modules/agent/agent.service.js";

function extractRawBearer(headerValue: string | undefined): string {
  const match = headerValue ? /^Bearer\s+(.+)$/i.exec(headerValue.trim()) : null;
  const token = match?.[1]?.trim();
  if (!token) {
    throw new UnauthorizedError("Missing bearer token");
  }
  return token;
}

export function createAgentRouter(serviceFactory?: () => AgentService): ExpressRouter {
  const router: ExpressRouter = Router();
  const getService = serviceFactory ?? (() => new AgentService(getPrismaClient()));

  router.use(requireAuth);

  router.post(
    "/conversations",
    agentConversationCreateRateLimit,
    validateRequest({ body: createConversationSchema }),
    async (_req, res, next) => {
      try {
        const auth = getAuthContext(res);
        const state = await getService().createConversation(auth.userId);
        sendSuccess(res, state, 201);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get("/conversations", async (_req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const list = await getService().listConversations(auth.userId);
      sendSuccess(res, list);
    } catch (error) {
      next(error);
    }
  });

  router.get(
    "/conversations/:conversationId",
    validateRequest({ params: conversationIdParamSchema }),
    async (req, res, next) => {
      try {
        const auth = getAuthContext(res);
        const state = await getService().getConversationState(
          auth.userId,
          req.params.conversationId ?? "",
        );
        sendSuccess(res, state);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/conversations/:conversationId/messages",
    validateRequest({ params: conversationIdParamSchema }),
    async (req, res, next) => {
      try {
        const auth = getAuthContext(res);
        const messages = await getService().listMessages(
          auth.userId,
          req.params.conversationId ?? "",
        );
        sendSuccess(res, messages);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/conversations/:conversationId/messages",
    agentMessageRateLimit,
    validateRequest({ params: conversationIdParamSchema, body: sendAgentMessageSchema }),
    async (req, res, next) => {
      try {
        const auth = getAuthContext(res);
        const bearerToken = extractRawBearer(req.header("authorization"));
        const response = await getService().sendMessage({
          userId: auth.userId,
          bearerToken,
          conversationId: req.params.conversationId ?? "",
          message: req.body.message,
        });
        sendSuccess(res, response);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/conversations/:conversationId/messages/stream",
    agentMessageRateLimit,
    validateRequest({ params: conversationIdParamSchema, body: sendAgentMessageSchema }),
    async (req, res, next) => {
      const auth = getAuthContext(res);
      let bearerToken: string;
      try {
        bearerToken = extractRawBearer(req.header("authorization"));
      } catch (error) {
        next(error);
        return;
      }

      if (!acquireUserSseSlot(auth.userId)) {
        sendError(
          res,
          429,
          "SSE_CONNECTION_LIMIT",
          "Too many active live streams for your account. Close an existing tab and retry.",
        );
        return;
      }

      const conversationId = req.params.conversationId ?? "";
      const service = getService();

      // Pre-verify conversation ownership BEFORE switching to text/event-stream headers
      // so missing/cross-user conversations receive clean HTTP 404 JSON.
      try {
        await service.getConversationState(auth.userId, conversationId);
      } catch (error) {
        releaseUserSseSlot(auth.userId);
        next(error);
        return;
      }

      const sse = openSseStream(res);
      const abortController = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      };
      res.on("close", onClose);

      try {
        await service.streamMessage({
          userId: auth.userId,
          bearerToken,
          conversationId,
          message: req.body.message,
          signal: abortController.signal,
          onEvent(event) {
            if (!sse.isClosed()) {
              sse.send(event as unknown as { id: string; type: string; [key: string]: unknown });
            }
          },
        });
      } finally {
        res.off("close", onClose);
        releaseUserSseSlot(auth.userId);
        sse.end();
      }
    },
  );

  return router;
}

export const agentRouter: ExpressRouter = createAgentRouter();
