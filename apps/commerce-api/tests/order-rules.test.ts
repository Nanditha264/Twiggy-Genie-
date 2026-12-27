import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  assertValidOrderTransition,
  buildCanonicalCartSnapshot,
  generateConfirmationToken,
  generateOrderNumber,
  hashCartSnapshot,
  hashConfirmationToken,
  isValidOrderTransition,
  safeHashEquals,
} from "../src/modules/orders/order.rules.js";

describe("Order rules & confirmation cryptography (unit)", () => {
  const baseSnapshot = {
    cartId: "cart-1",
    userId: "user-1",
    userDiet: "veg" as const,
    userAllergens: ["peanut", "dairy"],
    restaurantId: "rest-1",
    items: [
      {
        dishId: "d-2",
        dishName: "Dal Fry",
        quantity: 1,
        unitPrice: new Prisma.Decimal("180.00"),
        subtotal: new Prisma.Decimal("180.00"),
      },
      {
        dishId: "d-1",
        dishName: "Paneer Tikka",
        quantity: 2,
        unitPrice: new Prisma.Decimal("200.00"),
        subtotal: new Prisma.Decimal("400.00"),
      },
    ],
    subtotal: new Prisma.Decimal("580.00"),
    deliveryFee: new Prisma.Decimal("0.00"),
    total: new Prisma.Decimal("580.00"),
  };

  it("hashes confirmation tokens deterministically with timing-safe comparison", () => {
    const t1 = generateConfirmationToken();
    const t2 = generateConfirmationToken();
    expect(t1).not.toBe(t2);
    expect(t1.length).toBeGreaterThanOrEqual(40);

    const h1 = hashConfirmationToken(t1);
    const h2 = hashConfirmationToken(t2);
    expect(h1).toHaveLength(64);
    expect(h1).not.toBe(t1);
    expect(safeHashEquals(h1, hashConfirmationToken(t1))).toBe(true);
    expect(safeHashEquals(h1, h2)).toBe(false);
  });

  it("produces order numbers in the expected unique format", () => {
    const n1 = generateOrderNumber(new Date("2026-12-23T00:00:00Z"));
    const n2 = generateOrderNumber(new Date("2026-12-23T00:00:00Z"));
    expect(n1).toMatch(/^TWG-20261223-[0-9A-F]{8}$/);
    expect(n1).not.toBe(n2);
  });

  it("produces order-independent canonical cart snapshots sensitive to every security field", () => {
    const reversed = {
      ...baseSnapshot,
      userAllergens: ["dairy", "PEANUT"],
      items: [...baseSnapshot.items].reverse(),
    };
    expect(buildCanonicalCartSnapshot(baseSnapshot)).toBe(buildCanonicalCartSnapshot(reversed));
    expect(hashCartSnapshot(baseSnapshot)).toBe(hashCartSnapshot(reversed));

    // Any meaningful mutation changes the snapshot hash
    expect(hashCartSnapshot({ ...baseSnapshot, userDiet: "jain" })).not.toBe(
      hashCartSnapshot(baseSnapshot),
    );
    expect(hashCartSnapshot({ ...baseSnapshot, userAllergens: ["peanut"] })).not.toBe(
      hashCartSnapshot(baseSnapshot),
    );
    expect(
      hashCartSnapshot({
        ...baseSnapshot,
        total: new Prisma.Decimal("600.00"),
      }),
    ).not.toBe(hashCartSnapshot(baseSnapshot));
  });

  it("enforces allowed order lifecycle transitions and terminal states", () => {
    expect(isValidOrderTransition("PLACED", "ACCEPTED")).toBe(true);
    expect(isValidOrderTransition("PLACED", "REJECTED")).toBe(true);
    expect(isValidOrderTransition("PLACED", "CANCELLED")).toBe(true);
    expect(isValidOrderTransition("ACCEPTED", "PREPARING")).toBe(true);
    expect(isValidOrderTransition("ACCEPTED", "CANCELLED")).toBe(true);
    expect(isValidOrderTransition("PREPARING", "OUT_FOR_DELIVERY")).toBe(true);
    expect(isValidOrderTransition("OUT_FOR_DELIVERY", "DELIVERED")).toBe(true);

    expect(isValidOrderTransition("PLACED", "DELIVERED")).toBe(false);
    expect(isValidOrderTransition("ACCEPTED", "OUT_FOR_DELIVERY")).toBe(false);
    expect(isValidOrderTransition("PREPARING", "CANCELLED")).toBe(false);
    expect(isValidOrderTransition("OUT_FOR_DELIVERY", "CANCELLED")).toBe(false);
    expect(isValidOrderTransition("DELIVERED", "CANCELLED")).toBe(false);
    expect(isValidOrderTransition("REJECTED", "ACCEPTED")).toBe(false);

    expect(() => assertValidOrderTransition("DELIVERED", "CANCELLED")).toThrow(/terminal/i);
    expect(() => assertValidOrderTransition("PLACED", "DELIVERED")).toThrow(/not permitted/i);
  });
});
