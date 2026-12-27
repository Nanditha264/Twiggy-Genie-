import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  assertDishEligibleForCart,
  buildBudgetSummary,
  buildCartViewAndIssues,
  computeItemSubtotalDecimal,
} from "../src/modules/cart/cart.rules.js";

describe("Cart deterministic business rules (unit)", () => {
  it("computes decimal currency multiplication accurately without floating-point drift", () => {
    expect(computeItemSubtotalDecimal(new Prisma.Decimal("19.99"), 3).toFixed(2)).toBe("59.97");
    expect(computeItemSubtotalDecimal(new Prisma.Decimal("343.00"), 2).toFixed(2)).toBe("686.00");
  });

  it("reports budget exceeded warning and exact overage", () => {
    const ok = buildBudgetSummary(new Prisma.Decimal("300.00"), 300);
    expect(ok.exceeded).toBe(false);
    expect(ok.amountOverBudget).toBe(0);

    const over = buildBudgetSummary(new Prisma.Decimal("450.00"), 300);
    expect(over.exceeded).toBe(true);
    expect(over.amountOverBudget).toBe(150);
  });

  it("detects price changes and high-value carts above ₹2,000", () => {
    const result = buildCartViewAndIssues({
      cartId: "cart-1",
      restaurant: {
        id: "r-1",
        sourceId: "R001",
        name: "Test Kitchen",
        city: "Bengaluru",
        isOpen: true,
        openHours: "10:00-23:00",
      },
      items: [
        {
          id: "item-1",
          dishId: "d-1",
          quantity: 10,
          unitPriceSnapshot: new Prisma.Decimal("200.00"),
          dish: {
            sourceId: "D0001",
            name: "Paneer Biryani",
            vegType: "veg",
            jainFriendly: false,
            spiceLevel: 2,
            price: new Prisma.Decimal("210.00"),
            allergens: [],
            restaurant: { sourceId: "R001", name: "Test Kitchen", isOpen: true },
          },
        },
      ],
      user: { id: "u-1", diet: "veg", allergens: [], defaultBudget: 500 },
      updatedAt: new Date("2026-12-23T00:00:00Z"),
    });

    expect(result.errors).toHaveLength(0);
    expect(result.cart.subtotal).toBe(2100);
    expect(result.cart.items[0]?.priceChanged).toBe(true);
    expect(result.cart.items[0]?.unitPriceSnapshot).toBe(200);
    expect(result.cart.items[0]?.unitPrice).toBe(210);
    expect(result.cart.requiresAdditionalConfirmation).toBe(true);
    expect(result.cart.budget.exceeded).toBe(true);
    expect(result.cart.budget.amountOverBudget).toBe(1600);
    expect(result.warnings.map((w) => w.code)).toContain("PRICE_CHANGED");
    expect(result.warnings.map((w) => w.code)).toContain("BUDGET_EXCEEDED");
    expect(result.warnings.map((w) => w.code)).toContain("HIGH_VALUE_CART");
  });

  it("enforces diet, allergen, and closed-restaurant guards with 422 codes", () => {
    const baseDish = {
      sourceId: "D0001",
      name: "Test Dish",
      vegType: "veg" as const,
      jainFriendly: false,
      price: new Prisma.Decimal("150.00"),
      allergens: ["peanut"],
      restaurant: { sourceId: "R001", name: "Test Kitchen", isOpen: true },
    };

    expect(() =>
      assertDishEligibleForCart(
        { ...baseDish, restaurant: { ...baseDish.restaurant, isOpen: false } },
        { id: "u1", diet: "nonveg", allergens: [], defaultBudget: null },
      ),
    ).toThrow(/closed/i);

    expect(() =>
      assertDishEligibleForCart(baseDish, {
        id: "u1",
        diet: "jain",
        allergens: [],
        defaultBudget: null,
      }),
    ).toThrow(/jain/i);

    expect(() =>
      assertDishEligibleForCart(baseDish, {
        id: "u1",
        diet: "veg",
        allergens: ["peanut", "dairy"],
        defaultBudget: null,
      }),
    ).toThrow(/peanut/i);

    // Substring non-match ("nut" vs "tree_nut") must NOT false-positive
    expect(() =>
      assertDishEligibleForCart(
        { ...baseDish, allergens: ["tree_nut"] },
        { id: "u1", diet: "veg", allergens: ["nut"], defaultBudget: null },
      ),
    ).not.toThrow();
  });
});
