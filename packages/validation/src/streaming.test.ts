import { describe, expect, it } from "vitest";
import { STREAM_PROTOCOL_VERSION } from "@twiggy/shared-types";
import {
  chatStreamEventSchema,
  formatSseComment,
  formatSseEvent,
  orderStreamEventSchema,
  redactSensitiveStreamData,
} from "./streaming.js";

describe("SSE streaming protocol & redaction", () => {
  it("formats SSE events safely with UTF-8 and single-line JSON data", () => {
    const formatted = formatSseEvent({
      id: "evt-1\r\ninjected: true",
      version: STREAM_PROTOCOL_VERSION,
      type: "assistant.delta",
      timestamp: "2026-12-23T10:00:00.000Z",
      payload: {
        conversationId: "conv-1",
        delta: "Line 1\nLine 2 — ₹300 spice!",
      },
    });

    expect(formatted).toMatch(
      /^id: evt-1injected: true\nevent: assistant\.delta\ndata: \{.*\}\n\n$/,
    );
    const dataLine = formatted.split("\n")[2]!.replace(/^data: /, "");
    const parsed = JSON.parse(dataLine);
    expect(parsed.payload.delta).toBe("Line 1\nLine 2 — ₹300 spice!");
    expect(formatSseComment("keep\nalive")).toBe(": keep alive\n\n");
  });

  it("redacts sensitive keys recursively before serialization", () => {
    const redacted = redactSensitiveStreamData({
      toolName: "place_order",
      confirmationId: "secret-conf-123",
      nested: {
        jwt: "eyJhbGciOi...",
        token: "tok",
        authorization: "Bearer secret",
        password: "pw",
        safeField: "ok",
      },
    }) as Record<string, unknown>;

    expect(redacted.confirmationId).toBe("[REDACTED]");
    const nested = redacted.nested as Record<string, unknown>;
    expect(nested.jwt).toBe("[REDACTED]");
    expect(nested.token).toBe("[REDACTED]");
    expect(nested.authorization).toBe("[REDACTED]");
    expect(nested.password).toBe("[REDACTED]");
    expect(nested.safeField).toBe("ok");
  });

  it("validates well-formed chat and order events and rejects malformed payloads", () => {
    expect(
      chatStreamEventSchema.safeParse({
        id: "1",
        version: "1.0",
        type: "tool.started",
        timestamp: "2026-12-23T10:00:00.000Z",
        payload: {
          conversationId: "conv-1",
          callId: "c-1",
          toolName: "search_restaurants",
          label: "Searching restaurants",
          arguments: { city: "Bengaluru" },
        },
      }).success,
    ).toBe(true);

    expect(
      chatStreamEventSchema.safeParse({
        id: "2",
        version: "9.9",
        type: "tool.started",
        timestamp: "2026-12-23T10:00:00.000Z",
        payload: {},
      }).success,
    ).toBe(false);

    expect(
      orderStreamEventSchema.safeParse({
        id: "3",
        version: "1.0",
        type: "order.status_changed",
        timestamp: "2026-12-23T10:00:00.000Z",
        payload: {
          orderId: "ord-1",
          orderNumber: "TWG-1",
          fromStatus: "PLACED",
          toStatus: "ACCEPTED",
          actor: "restaurant",
          reason: "Accepted",
          updatedAt: "2026-12-23T10:00:00.000Z",
        },
      }).success,
    ).toBe(true);

    expect(
      orderStreamEventSchema.safeParse({
        id: "4",
        version: "1.0",
        type: "order.status_changed",
        timestamp: "2026-12-23T10:00:00.000Z",
        payload: {
          orderId: "ord-1",
          orderNumber: "TWG-1",
          fromStatus: "PLACED",
          toStatus: "BOGUS_STATUS",
          actor: "restaurant",
          reason: null,
          updatedAt: "2026-12-23T10:00:00.000Z",
        },
      }).success,
    ).toBe(false);
  });
});
