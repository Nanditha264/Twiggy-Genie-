import {
  CHAT_STREAM_EVENT_TYPES,
  ORDER_STREAM_EVENT_TYPES,
  STREAM_PROTOCOL_VERSION,
  type ChatStreamEvent,
  type OrderStreamEvent,
} from "@twiggy/shared-types";
import { ApiClientError, getStoredToken, notifyUnauthorized } from "./api-client";
import { webEnv } from "./env";

export type OrderConnectionState =
  "connecting" | "live" | "reconnecting" | "disconnected" | "complete";

export interface ParsedSseFrame {
  id?: string;
  event?: string;
  data: string;
}

/**
 * Parses complete SSE frames separated by a blank line (`\n\n`).
 * Returns parsed frames plus any trailing incomplete buffer chunk.
 */
export function parseSseBuffer(buffer: string): { frames: ParsedSseFrame[]; remainder: string } {
  const normalized = buffer.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const blocks = normalized.split("\n\n");
  const remainder = blocks.pop() ?? "";
  const frames: ParsedSseFrame[] = [];

  for (const block of blocks) {
    if (!block.trim()) continue;
    let id: string | undefined;
    let event: string | undefined;
    const dataLines: string[] = [];

    for (const line of block.split("\n")) {
      if (line.startsWith(":")) continue; // SSE comment / heartbeat
      const colonIdx = line.indexOf(":");
      const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
      const rawValue = colonIdx === -1 ? "" : line.slice(colonIdx + 1);
      const value = rawValue.startsWith(" ") ? rawValue.slice(1) : rawValue;

      if (field === "id") id = value;
      else if (field === "event") event = value;
      else if (field === "data") dataLines.push(value);
    }

    if (dataLines.length > 0) {
      frames.push({ id, event, data: dataLines.join("\n") });
    }
  }

  return { frames, remainder };
}

function isValidEventEnvelope(
  raw: unknown,
  allowedTypes: readonly string[],
): raw is {
  id: string;
  version: string;
  type: string;
  timestamp: string;
  payload: Record<string, unknown>;
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.id === "string" &&
    obj.id.length > 0 &&
    obj.version === STREAM_PROTOCOL_VERSION &&
    typeof obj.type === "string" &&
    allowedTypes.includes(obj.type) &&
    typeof obj.timestamp === "string" &&
    typeof obj.payload === "object" &&
    obj.payload !== null &&
    !Array.isArray(obj.payload)
  );
}

async function readSseResponse(
  response: Response,
  signal: AbortSignal,
  onFrame: (frame: ParsedSseFrame) => void,
): Promise<void> {
  if (!response.body) {
    throw new ApiClientError(0, "STREAM_EMPTY_BODY", "Server returned an empty event stream.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const { frames, remainder } = parseSseBuffer(buffer);
      buffer = remainder;
      for (const frame of frames) {
        if (signal.aborted) break;
        onFrame(frame);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      const { frames } = parseSseBuffer(`${buffer}\n\n`);
      for (const frame of frames) {
        if (signal.aborted) break;
        onFrame(frame);
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Ignore cancel errors on already-closed streams.
    }
    reader.releaseLock();
  }
}

async function parseErrorResponse(response: Response): Promise<ApiClientError> {
  try {
    const json = (await response.json()) as {
      error?: { code?: string; message?: string; details?: unknown };
    };
    return new ApiClientError(
      response.status,
      json?.error?.code ?? "API_ERROR",
      json?.error?.message ?? `Request failed (${response.status})`,
      json?.error?.details,
    );
  } catch {
    return new ApiClientError(response.status, "API_ERROR", `Request failed (${response.status})`);
  }
}

export async function streamAgentMessage(params: {
  conversationId: string;
  message: string;
  signal: AbortSignal;
  onEvent: (event: ChatStreamEvent) => void;
}): Promise<void> {
  const token = getStoredToken();
  if (!token) {
    notifyUnauthorized();
    throw new ApiClientError(401, "UNAUTHORIZED", "Authentication required.");
  }

  const url = `${webEnv.apiBaseUrl}/agent/conversations/${encodeURIComponent(params.conversationId)}/messages/stream`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ message: params.message }),
    signal: params.signal,
  });

  if (!response.ok) {
    const err = await parseErrorResponse(response);
    if (response.status === 401) {
      notifyUnauthorized();
    }
    throw err;
  }

  await readSseResponse(response, params.signal, (frame) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(frame.data);
    } catch {
      return;
    }
    if (isValidEventEnvelope(parsed, CHAT_STREAM_EVENT_TYPES)) {
      params.onEvent(parsed as unknown as ChatStreamEvent);
    }
  });
}

export interface OrderEventSubscriptionOptions {
  orderId: string;
  maxRetries?: number;
  baseDelayMs?: number;
  onEvent: (event: OrderStreamEvent) => void;
  onConnectionState: (state: OrderConnectionState) => void;
  onReconnect?: () => void;
}

/**
 * Authenticated fetch-based SSE subscription with bounded exponential backoff + jitter,
 * tab-visibility awareness, terminal-status auto-close, and clean abort teardown.
 * Never places JWT tokens in URL query strings.
 */
export function subscribeOrderEvents(options: OrderEventSubscriptionOptions): {
  close: () => void;
} {
  const maxRetries = options.maxRetries ?? 5;
  const baseDelayMs = options.baseDelayMs ?? 1_000;

  let disposed = false;
  let completed = false;
  let attempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let currentController: AbortController | null = null;
  let hasConnectedOnce = false;

  const scheduleReconnect = () => {
    if (disposed || completed) return;
    if (attempt >= maxRetries) {
      options.onConnectionState("disconnected");
      return;
    }
    if (typeof document !== "undefined" && document.hidden) {
      options.onConnectionState("reconnecting");
      return;
    }
    const exp = Math.min(baseDelayMs * 2 ** attempt, 16_000);
    const jitter = Math.floor(Math.random() * 400);
    attempt += 1;
    options.onConnectionState("reconnecting");
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void connect();
    }, exp + jitter);
  };

  const connect = async () => {
    if (disposed || completed) return;
    const token = getStoredToken();
    if (!token) {
      options.onConnectionState("disconnected");
      notifyUnauthorized();
      return;
    }

    currentController = new AbortController();
    options.onConnectionState(hasConnectedOnce ? "reconnecting" : "connecting");

    const url = `${webEnv.apiBaseUrl}/orders/${encodeURIComponent(options.orderId)}/events`;
    try {
      const response = await fetch(url, {
        method: "GET",
        headers: {
          Accept: "text/event-stream",
          Authorization: `Bearer ${token}`,
        },
        signal: currentController.signal,
      });

      if (!response.ok) {
        if (response.status === 401) {
          options.onConnectionState("disconnected");
          notifyUnauthorized();
          completed = true;
          return;
        }
        if (response.status === 403 || response.status === 404) {
          options.onConnectionState("disconnected");
          completed = true;
          return;
        }
        throw new Error(`HTTP ${response.status}`);
      }

      attempt = 0;
      const isReconnect = hasConnectedOnce;
      hasConnectedOnce = true;
      options.onConnectionState("live");
      if (isReconnect) {
        options.onReconnect?.();
      }

      await readSseResponse(response, currentController.signal, (frame) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(frame.data);
        } catch {
          return;
        }
        if (!isValidEventEnvelope(parsed, ORDER_STREAM_EVENT_TYPES)) {
          return;
        }
        const ev = parsed as unknown as OrderStreamEvent;
        if (ev.payload.orderId !== options.orderId) {
          return;
        }
        options.onEvent(ev);
        if (ev.type === "order.completed") {
          completed = true;
          options.onConnectionState("complete");
        }
      });

      if (!disposed && !completed) {
        scheduleReconnect();
      }
    } catch {
      if (disposed || completed) return;
      scheduleReconnect();
    }
  };

  const onVisibilityChange = () => {
    if (
      !disposed &&
      !completed &&
      typeof document !== "undefined" &&
      !document.hidden &&
      !reconnectTimer &&
      (!currentController || currentController.signal.aborted)
    ) {
      void connect();
    }
  };

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }

  void connect();

  return {
    close() {
      disposed = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
      currentController?.abort();
    },
  };
}
