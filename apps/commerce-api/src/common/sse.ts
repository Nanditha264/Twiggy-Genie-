import type { Response } from "express";
import { formatSseComment, formatSseEvent } from "@twiggy/validation";

export const MAX_SSE_CONNECTIONS_PER_USER = 5;
const activeConnectionsByUser = new Map<string, number>();

export function acquireUserSseSlot(userId: string): boolean {
  const current = activeConnectionsByUser.get(userId) ?? 0;
  if (current >= MAX_SSE_CONNECTIONS_PER_USER) {
    return false;
  }
  activeConnectionsByUser.set(userId, current + 1);
  return true;
}

export function releaseUserSseSlot(userId: string): void {
  const current = activeConnectionsByUser.get(userId) ?? 0;
  if (current <= 1) {
    activeConnectionsByUser.delete(userId);
  } else {
    activeConnectionsByUser.set(userId, current - 1);
  }
}

export function getActiveSseConnectionCount(userId?: string): number {
  if (userId) {
    return activeConnectionsByUser.get(userId) ?? 0;
  }
  let total = 0;
  for (const count of activeConnectionsByUser.values()) {
    total += count;
  }
  return total;
}

export interface SseWriter {
  send(event: { id: string; type: string; [key: string]: unknown }): boolean;
  comment(text: string): boolean;
  end(): void;
  isClosed(): boolean;
}

export function openSseStream(res: Response, heartbeatIntervalMs = 15_000): SseWriter {
  let closed = false;

  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  if (typeof res.flushHeaders === "function") {
    res.flushHeaders();
  }

  const writeRaw = (chunk: string): boolean => {
    if (closed || res.writableEnded || res.destroyed) {
      closed = true;
      return false;
    }
    try {
      res.write(chunk, "utf8");
      return true;
    } catch {
      closed = true;
      return false;
    }
  };

  const heartbeat =
    heartbeatIntervalMs > 0
      ? setInterval(() => {
          writeRaw(formatSseComment("keep-alive"));
        }, heartbeatIntervalMs)
      : null;
  if (heartbeat && typeof heartbeat.unref === "function") {
    heartbeat.unref();
  }

  const cleanup = () => {
    closed = true;
    if (heartbeat) {
      clearInterval(heartbeat);
    }
  };

  res.on("close", cleanup);
  res.on("error", cleanup);

  return {
    send(event) {
      return writeRaw(formatSseEvent(event));
    },
    comment(text) {
      return writeRaw(formatSseComment(text));
    },
    end() {
      cleanup();
      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    },
    isClosed() {
      return closed || res.writableEnded || res.destroyed;
    },
  };
}
