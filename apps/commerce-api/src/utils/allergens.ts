import type { Prisma, PrismaClient } from "@prisma/client";
import { normalizeAllergen } from "@twiggy/validation";
import { ValidationError } from "../common/app-error.js";

/**
 * Merges authenticated user allergens with request-level allergen filters.
 * Client-supplied lists can only ADD exclusions, never weaken stored user allergies.
 */
export function mergeMandatoryAllergens(
  userAllergens: readonly string[] = [],
  requestedAllergens: readonly string[] = [],
): string[] {
  const merged = new Set<string>();
  for (const item of userAllergens) {
    const normalized = normalizeAllergen(item);
    if (normalized.length > 0) {
      merged.add(normalized);
    }
  }
  for (const item of requestedAllergens) {
    const normalized = normalizeAllergen(item);
    if (normalized.length > 0) {
      merged.add(normalized);
    }
  }
  return [...merged].sort();
}

/**
 * Exact normalized allergen exclusion check for unit tests and service guards.
 * Uses set intersection — never substring matching.
 */
export function isDishSafeFromAllergens(
  dishAllergens: readonly string[],
  prohibitedAllergens: readonly string[],
): boolean {
  if (prohibitedAllergens.length === 0) {
    return true;
  }
  const prohibitedSet = new Set(prohibitedAllergens.map(normalizeAllergen));
  return !dishAllergens.some((allergen) => prohibitedSet.has(normalizeAllergen(allergen)));
}

/**
 * Validates that every allergen name exists in the PostgreSQL `allergens` master table.
 */
export async function assertKnownAllergens(
  prisma: PrismaClient,
  allergens: readonly string[],
): Promise<string[]> {
  const uniqueNormalized = [...new Set(allergens.map(normalizeAllergen))];
  if (uniqueNormalized.length === 0) {
    return [];
  }
  const found = await prisma.allergen.findMany({
    where: { name: { in: uniqueNormalized } },
    select: { name: true },
  });
  const foundSet = new Set(found.map((a) => a.name));
  const unknown = uniqueNormalized.filter((name) => !foundSet.has(name));
  if (unknown.length > 0) {
    throw new ValidationError(`Unknown allergen(s): ${unknown.join(", ")}`, {
      unknownAllergens: unknown,
    });
  }
  return uniqueNormalized.sort();
}

/**
 * Builds an exact relational Prisma exclusion clause using the `dish_allergens` join table.
 */
export function buildPrismaAllergenExclusionWhere(
  prohibitedAllergens: readonly string[],
): Prisma.DishWhereInput {
  if (prohibitedAllergens.length === 0) {
    return {};
  }
  return {
    allergens: {
      none: {
        allergen: {
          name: {
            in: [...prohibitedAllergens],
          },
        },
      },
    },
  };
}
