import { Prisma } from "@prisma/client";
import type {
  CartBudgetSummary,
  CartIssue,
  CartItemView,
  CartRestaurantView,
  CartView,
  DietType,
  DishVegType,
} from "@twiggy/shared-types";
import { MAX_CART_ITEM_QUANTITY } from "@twiggy/validation";
import { getHighValueThresholdInr } from "../../config/constants.js";
import { BusinessRuleError } from "../../common/app-error.js";
import { isDishSafeFromAllergens } from "../../utils/allergens.js";
import { isDishCompatibleWithDiet } from "../../utils/diet.js";

export interface DishEligibilityInput {
  sourceId: string;
  name: string;
  vegType: DishVegType;
  jainFriendly: boolean;
  price: Prisma.Decimal;
  allergens: string[];
  restaurant: {
    sourceId: string;
    name: string;
    isOpen: boolean;
  };
}

export interface UserSafetyProfile {
  id: string;
  diet: DietType;
  allergens: string[];
  defaultBudget: number | null;
}

/**
 * Computes exact decimal multiplication and returns both Decimal and numeric representation.
 * Never uses floating-point arithmetic for monetary math.
 */
export function computeItemSubtotalDecimal(
  unitPrice: Prisma.Decimal,
  quantity: number,
): Prisma.Decimal {
  return unitPrice.mul(quantity).toDecimalPlaces(2);
}

export function findConflictingAllergens(
  dishAllergens: readonly string[],
  userAllergens: readonly string[],
): string[] {
  if (userAllergens.length === 0 || dishAllergens.length === 0) {
    return [];
  }
  const prohibited = new Set(userAllergens.map((a) => a.trim().toLowerCase()));
  return dishAllergens
    .map((a) => a.trim().toLowerCase())
    .filter((a) => prohibited.has(a))
    .sort();
}

/**
 * Asserts a dish may be added/updated in the authenticated user's cart.
 * Throws structured HTTP 422 business-rule errors without leaking unrelated user info.
 */
export function assertDishEligibleForCart(
  dish: DishEligibilityInput,
  user: UserSafetyProfile,
): void {
  if (!dish.restaurant.isOpen) {
    throw new BusinessRuleError(
      "RESTAURANT_CLOSED",
      `Restaurant "${dish.restaurant.name}" (${dish.restaurant.sourceId}) is currently closed and cannot accept items.`,
      {
        restaurantSourceId: dish.restaurant.sourceId,
        dishSourceId: dish.sourceId,
      },
    );
  }

  if (dish.price.isNegative()) {
    throw new BusinessRuleError(
      "INVALID_PRICE",
      `Dish "${dish.name}" (${dish.sourceId}) does not have a valid price.`,
      { dishSourceId: dish.sourceId },
    );
  }

  if (
    !isDishCompatibleWithDiet(user.diet, { vegType: dish.vegType, jainFriendly: dish.jainFriendly })
  ) {
    throw new BusinessRuleError(
      "DIET_VIOLATION",
      `Dish "${dish.name}" (${dish.sourceId}) is incompatible with your "${user.diet}" dietary preference.`,
      {
        dishSourceId: dish.sourceId,
        dishVegType: dish.vegType,
        jainFriendly: dish.jainFriendly,
        userDiet: user.diet,
      },
    );
  }

  if (!isDishSafeFromAllergens(dish.allergens, user.allergens)) {
    const matched = findConflictingAllergens(dish.allergens, user.allergens);
    throw new BusinessRuleError(
      "ALLERGEN_VIOLATION",
      `Dish "${dish.name}" (${dish.sourceId}) contains prohibited allergen(s): ${matched.join(", ")}.`,
      {
        dishSourceId: dish.sourceId,
        allergens: matched,
      },
    );
  }
}

export function buildBudgetSummary(
  subtotalDecimal: Prisma.Decimal,
  defaultBudget: number | null,
): CartBudgetSummary {
  if (defaultBudget === null || !Number.isFinite(defaultBudget)) {
    return {
      defaultBudget: null,
      subtotal: Number(subtotalDecimal.toFixed(2)),
      exceeded: false,
      amountOverBudget: 0,
    };
  }

  const budgetDecimal = new Prisma.Decimal(defaultBudget.toFixed(2));
  const exceeded = subtotalDecimal.gt(budgetDecimal);
  const amountOver = exceeded
    ? subtotalDecimal.sub(budgetDecimal).toDecimalPlaces(2)
    : new Prisma.Decimal(0);

  return {
    defaultBudget: Number(budgetDecimal.toFixed(2)),
    subtotal: Number(subtotalDecimal.toFixed(2)),
    exceeded,
    amountOverBudget: Number(amountOver.toFixed(2)),
  };
}

export function buildEmptyCartView(
  user: UserSafetyProfile,
  cartId: string | null = null,
  updatedAt: string | null = null,
): CartView {
  const threshold = getHighValueThresholdInr();
  return {
    id: cartId,
    status: "ACTIVE",
    restaurant: null,
    items: [],
    itemCount: 0,
    totalQuantity: 0,
    subtotal: 0,
    budget: buildBudgetSummary(new Prisma.Decimal(0), user.defaultBudget),
    highValueThreshold: threshold,
    requiresAdditionalConfirmation: false,
    warnings: [],
    updatedAt,
  };
}

export interface HydratedCartItemInput {
  id: string;
  dishId: string;
  quantity: number;
  unitPriceSnapshot: Prisma.Decimal;
  dish: DishEligibilityInput & { spiceLevel: number };
}

export function buildCartViewAndIssues(params: {
  cartId: string;
  restaurant: CartRestaurantView | null;
  items: HydratedCartItemInput[];
  user: UserSafetyProfile;
  updatedAt: Date;
}): { cart: CartView; errors: CartIssue[]; warnings: CartIssue[] } {
  const errors: CartIssue[] = [];
  const warnings: CartIssue[] = [];
  const threshold = getHighValueThresholdInr();
  const thresholdDecimal = new Prisma.Decimal(threshold.toFixed(2));

  let subtotalDecimal = new Prisma.Decimal(0);
  let totalQuantity = 0;

  const itemViews: CartItemView[] = params.items.map((item) => {
    const unitPriceDecimal = item.dish.price.toDecimalPlaces(2);
    const snapshotDecimal = item.unitPriceSnapshot.toDecimalPlaces(2);
    const itemSubtotalDecimal = computeItemSubtotalDecimal(unitPriceDecimal, item.quantity);
    const priceChanged = !unitPriceDecimal.eq(snapshotDecimal);

    subtotalDecimal = subtotalDecimal.add(itemSubtotalDecimal);
    totalQuantity += item.quantity;

    if (priceChanged) {
      warnings.push({
        code: "PRICE_CHANGED",
        message: `Price for "${item.dish.name}" (${item.dish.sourceId}) changed from ₹${snapshotDecimal.toFixed(2)} to ₹${unitPriceDecimal.toFixed(2)}.`,
        itemId: item.id,
        dishSourceId: item.dish.sourceId,
        restaurantSourceId: item.dish.restaurant.sourceId,
        details: {
          previousPrice: Number(snapshotDecimal.toFixed(2)),
          currentPrice: Number(unitPriceDecimal.toFixed(2)),
        },
      });
    }

    if (item.quantity <= 0 || item.quantity > MAX_CART_ITEM_QUANTITY) {
      errors.push({
        code: "INVALID_QUANTITY",
        message: `Quantity ${item.quantity} for "${item.dish.name}" is outside allowed bounds (1–${MAX_CART_ITEM_QUANTITY}).`,
        itemId: item.id,
        dishSourceId: item.dish.sourceId,
      });
    }

    if (unitPriceDecimal.isNegative()) {
      errors.push({
        code: "INVALID_PRICE",
        message: `Dish "${item.dish.name}" (${item.dish.sourceId}) has an invalid negative price.`,
        itemId: item.id,
        dishSourceId: item.dish.sourceId,
      });
    }

    if (!item.dish.restaurant.isOpen) {
      errors.push({
        code: "RESTAURANT_CLOSED",
        message: `Restaurant "${item.dish.restaurant.name}" (${item.dish.restaurant.sourceId}) is currently closed.`,
        itemId: item.id,
        dishSourceId: item.dish.sourceId,
        restaurantSourceId: item.dish.restaurant.sourceId,
      });
    }

    if (
      !isDishCompatibleWithDiet(params.user.diet, {
        vegType: item.dish.vegType,
        jainFriendly: item.dish.jainFriendly,
      })
    ) {
      errors.push({
        code: "DIET_VIOLATION",
        message: `Dish "${item.dish.name}" (${item.dish.sourceId}) is no longer compatible with your "${params.user.diet}" diet.`,
        itemId: item.id,
        dishSourceId: item.dish.sourceId,
        details: {
          dishVegType: item.dish.vegType,
          jainFriendly: item.dish.jainFriendly,
          userDiet: params.user.diet,
        },
      });
    }

    if (!isDishSafeFromAllergens(item.dish.allergens, params.user.allergens)) {
      const matched = findConflictingAllergens(item.dish.allergens, params.user.allergens);
      errors.push({
        code: "ALLERGEN_VIOLATION",
        message: `Dish "${item.dish.name}" (${item.dish.sourceId}) contains prohibited allergen(s): ${matched.join(", ")}.`,
        itemId: item.id,
        dishSourceId: item.dish.sourceId,
        details: { allergens: matched },
      });
    }

    return {
      id: item.id,
      dishId: item.dishId,
      dishSourceId: item.dish.sourceId,
      dishName: item.dish.name,
      vegType: item.dish.vegType,
      jainFriendly: item.dish.jainFriendly,
      spiceLevel: item.dish.spiceLevel,
      allergens: item.dish.allergens,
      quantity: item.quantity,
      unitPrice: Number(unitPriceDecimal.toFixed(2)),
      unitPriceSnapshot: Number(snapshotDecimal.toFixed(2)),
      priceChanged,
      itemSubtotal: Number(itemSubtotalDecimal.toFixed(2)),
    };
  });

  // Verify single-restaurant consistency across all items in the cart.
  const distinctRestaurants = new Set(params.items.map((i) => i.dish.restaurant.sourceId));
  if (distinctRestaurants.size > 1) {
    errors.push({
      code: "MULTIPLE_RESTAURANTS",
      message: "Cart contains items from multiple restaurants, which is not permitted.",
      details: { restaurants: [...distinctRestaurants].sort() },
    });
  }

  const budget = buildBudgetSummary(subtotalDecimal, params.user.defaultBudget);
  if (budget.exceeded) {
    warnings.push({
      code: "BUDGET_EXCEEDED",
      message: `Cart subtotal ₹${budget.subtotal.toFixed(2)} exceeds your default budget of ₹${budget.defaultBudget?.toFixed(2)} by ₹${budget.amountOverBudget.toFixed(2)}.`,
      details: budget,
    });
  }

  const requiresAdditionalConfirmation = subtotalDecimal.gt(thresholdDecimal);
  if (requiresAdditionalConfirmation) {
    warnings.push({
      code: "HIGH_VALUE_CART",
      message: `Cart subtotal exceeds ₹${thresholdDecimal.toFixed(2)}. Additional confirmation will be required before order placement.`,
      details: {
        threshold: Number(thresholdDecimal.toFixed(2)),
        subtotal: budget.subtotal,
      },
    });
  }

  const cart: CartView = {
    id: params.cartId,
    status: "ACTIVE",
    restaurant: params.items.length > 0 ? params.restaurant : null,
    items: itemViews,
    itemCount: itemViews.length,
    totalQuantity,
    subtotal: Number(subtotalDecimal.toFixed(2)),
    budget,
    highValueThreshold: Number(thresholdDecimal.toFixed(2)),
    requiresAdditionalConfirmation,
    warnings,
    updatedAt: params.updatedAt.toISOString(),
  };

  return { cart, errors, warnings };
}
