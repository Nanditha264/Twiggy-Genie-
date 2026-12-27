import { describe, expect, it } from "vitest";
import { type ZodError, z } from "zod";
import { BusinessRuleError, ConflictError, NotFoundError } from "@twiggy/commerce-api";
import { REQUIRED_MCP_TOOLS } from "@twiggy/shared-types";
import { extractBearerToken } from "../src/auth/index.js";
import { PLANNED_MCP_TOOLS } from "../src/tools/index.js";
import { formatToolError, formatToolSuccess } from "../src/tools/result.js";
import {
  addToCartInputShape,
  placeOrderInputShape,
  searchRestaurantsInputShape,
} from "../src/tools/schemas.js";

describe("MCP server unit tests", () => {
  it("exposes exactly the 8 required tool names", () => {
    expect(PLANNED_MCP_TOOLS).toHaveLength(8);
    expect([...PLANNED_MCP_TOOLS]).toEqual([...REQUIRED_MCP_TOOLS]);
  });

  it("extracts bearer tokens cleanly and rejects missing/malformed headers", () => {
    expect(extractBearerToken("Bearer abc.def.ghi")).toBe("abc.def.ghi");
    expect(extractBearerToken("bearer   tok123  ")).toBe("tok123");
    expect(() => extractBearerToken(undefined)).toThrow();
    expect(() => extractBearerToken("")).toThrow();
    expect(() => extractBearerToken("Basic xyz")).toThrow();
    expect(() => extractBearerToken("Bearer   ")).toThrow();
  });

  it("does not allow userId or client price fields in tool input schemas", () => {
    expect(Object.keys(searchRestaurantsInputShape)).not.toContain("userId");
    expect(Object.keys(addToCartInputShape)).not.toContain("userId");
    expect(Object.keys(addToCartInputShape)).not.toContain("price");
    expect(Object.keys(addToCartInputShape)).not.toContain("restaurantId");
    expect(Object.keys(placeOrderInputShape)).not.toContain("userId");

    expect(() => z.object(addToCartInputShape).parse({ dishId: "D0001", quantity: 0 })).toThrow();
    expect(() => z.object(searchRestaurantsInputShape).parse({ city: "Atlantis" })).toThrow();
  });

  it("formats success and error tool results consistently without leaking internals", () => {
    const ok = formatToolSuccess("view_cart", { subtotal: 0 }, { count: 0 });
    expect(ok.isError).toBeUndefined();
    expect(ok.structuredContent).toEqual({
      success: true,
      data: { subtotal: 0 },
      meta: { tool: "view_cart", count: 0 },
    });

    const businessErr = formatToolError(
      "add_to_cart",
      new BusinessRuleError("ALLERGEN_VIOLATION", "Contains peanut"),
    );
    expect(businessErr.isError).toBe(true);
    expect(businessErr.structuredContent).toMatchObject({
      success: false,
      error: { code: "ALLERGEN_VIOLATION", message: "Contains peanut" },
      meta: { tool: "add_to_cart" },
    });

    const conflictErr = formatToolError(
      "place_order",
      new ConflictError("Already used", undefined, "CONFIRMATION_ALREADY_USED"),
    );
    expect(conflictErr.isError).toBe(true);
    expect(conflictErr.structuredContent.error).toMatchObject({
      code: "CONFIRMATION_ALREADY_USED",
    });

    const notFoundErr = formatToolError("track_order", new NotFoundError("Order not found"));
    expect(notFoundErr.isError).toBe(true);
    expect(notFoundErr.structuredContent.error).toMatchObject({ code: "NOT_FOUND" });

    let zodErr: ZodError | undefined;
    try {
      z.number().parse("bad");
    } catch (e) {
      zodErr = e as ZodError;
    }
    const valErr = formatToolError("add_to_cart", zodErr);
    expect(valErr.isError).toBe(true);
    expect(valErr.structuredContent.error).toMatchObject({ code: "VALIDATION_ERROR" });

    const unknownErr = formatToolError("place_order", new Error("SELECT secret FROM pg_shadow"));
    expect(unknownErr.isError).toBe(true);
    expect(JSON.stringify(unknownErr)).not.toContain("pg_shadow");
  });
});
