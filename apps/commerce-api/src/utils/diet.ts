import type { Prisma } from "@prisma/client";
import type { DietType, DishVegType } from "@twiggy/shared-types";

/**
 * Authoritative dietary eligibility check reused across user profiles and discovery/ordering.
 *
 * - veg: veg dishes only
 * - eggetarian: veg and egg dishes
 * - nonveg: veg, egg, and nonveg dishes
 * - jain: veg dishes with jain_friendly = true
 */
export function isDishCompatibleWithDiet(
  diet: DietType,
  dish: { vegType: DishVegType; jainFriendly: boolean },
): boolean {
  switch (diet) {
    case "veg":
      return dish.vegType === "veg";
    case "eggetarian":
      return dish.vegType === "veg" || dish.vegType === "egg";
    case "nonveg":
      return true;
    case "jain":
      return dish.vegType === "veg" && dish.jainFriendly;
  }
}

const DIET_RESTRICTIVENESS_RANK: Record<DietType, number> = {
  nonveg: 1,
  eggetarian: 2,
  veg: 3,
  jain: 4,
};

/**
 * Returns the stricter of two diet preferences so client-supplied filters
 * can only narrow (never weaken) an authenticated user's mandatory dietary rule.
 */
export function getStrictestDiet(
  userDiet: DietType | undefined,
  requestedDiet: DietType | undefined,
): DietType | undefined {
  if (!userDiet) {
    return requestedDiet;
  }
  if (!requestedDiet) {
    return userDiet;
  }
  return DIET_RESTRICTIVENESS_RANK[requestedDiet] > DIET_RESTRICTIVENESS_RANK[userDiet]
    ? requestedDiet
    : userDiet;
}

/**
 * Builds the PostgreSQL Prisma `where` clause enforcing a dietary rule at the database layer.
 */
export function buildPrismaDietWhere(diet: DietType): Prisma.DishWhereInput {
  switch (diet) {
    case "veg":
      return { vegType: "veg" };
    case "eggetarian":
      return { vegType: { in: ["veg", "egg"] } };
    case "nonveg":
      return {};
    case "jain":
      return { vegType: "veg", jainFriendly: true };
  }
}

/**
 * Computes whether a requested `vegType` filter is allowed under the active mandatory `diet`.
 * Returns `null` when the requested vegType contradicts the user's diet (caller should return empty results).
 */
export function resolveAllowedVegTypes(
  diet: DietType | undefined,
  requestedVegType: DishVegType | undefined,
): { vegTypes?: DishVegType[]; jainOnly?: boolean } | null {
  if (!requestedVegType) {
    if (diet === "jain") {
      return { vegTypes: ["veg"], jainOnly: true };
    }
    if (diet === "veg") {
      return { vegTypes: ["veg"] };
    }
    if (diet === "eggetarian") {
      return { vegTypes: ["veg", "egg"] };
    }
    return {};
  }

  if (diet === "jain") {
    return requestedVegType === "veg" ? { vegTypes: ["veg"], jainOnly: true } : null;
  }
  if (diet === "veg") {
    return requestedVegType === "veg" ? { vegTypes: ["veg"] } : null;
  }
  if (diet === "eggetarian") {
    return requestedVegType === "veg" || requestedVegType === "egg"
      ? { vegTypes: [requestedVegType] }
      : null;
  }
  return { vegTypes: [requestedVegType] };
}
