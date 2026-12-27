import { z } from "zod";
import { allergenNameSchema, dishVegTypeSchema } from "@twiggy/validation";

/**
 * Zod schema matching raw `dataset/raw/restaurants.json` records.
 *
 * Important:
 * - `description` is intentionally preserved verbatim (no sanitization/mutation)
 *   because the database stores original source data as untrusted text.
 * - `price_band` accepts 1–4 to match the documented specification while the
 *   actual v1 dataset contains values 1, 2, and 3 only.
 */
export const rawRestaurantSchema = z.object({
  id: z.string().trim().min(1, "Restaurant id is required").max(32),
  name: z.string().trim().min(1, "Restaurant name is required").max(160),
  city: z.string().trim().min(1, "City is required").max(80),
  cuisine: z.string().trim().min(1, "Cuisine is required").max(80),
  description: z.string().refine((val) => val.trim().length > 0, {
    message: "Description must not be empty",
  }),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  rating: z.number().finite().min(0).max(5),
  open_hours: z.string().trim().min(1, "open_hours is required").max(32),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

export type RawRestaurant = z.infer<typeof rawRestaurantSchema>;

/**
 * Zod schema matching raw `dataset/raw/dishes.json` records.
 *
 * Important:
 * - `spice_level` explicitly allows 0 (0–5) because 430 dishes in the v1 dataset
 *   use `spice_level = 0` even though dataset/raw/README.md describes `1 to 5`.
 * - `allergens` are normalized consistently with `@twiggy/validation`.
 */
export const rawDishSchema = z.object({
  id: z.string().trim().min(1, "Dish id is required").max(32),
  restaurant_id: z.string().trim().min(1, "restaurant_id is required").max(32),
  name: z.string().trim().min(1, "Dish name is required").max(200),
  veg_type: dishVegTypeSchema,
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(allergenNameSchema).refine((items) => new Set(items).size === items.length, {
    message: "Duplicate allergen entries within the same dish",
  }),
  price: z.number().finite().nonnegative(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().finite().min(0).max(5),
});

export type RawDish = z.infer<typeof rawDishSchema>;

export interface ValidationIssueRecord {
  index: number;
  sourceId?: string;
  reason: string;
}

export interface DatasetValidationResult<T> {
  valid: T[];
  rejected: ValidationIssueRecord[];
  duplicateIds: string[];
}

export interface DishValidationResult extends DatasetValidationResult<RawDish> {
  orphanReferences: Array<{ dishId: string; restaurantId: string }>;
}

export function validateRestaurants(rawRecords: unknown): DatasetValidationResult<RawRestaurant> {
  if (!Array.isArray(rawRecords)) {
    throw new Error("Restaurants dataset must be a JSON array.");
  }

  const valid: RawRestaurant[] = [];
  const rejected: ValidationIssueRecord[] = [];
  const seenIds = new Set<string>();
  const duplicateIds: string[] = [];

  rawRecords.forEach((record, index) => {
    const parsed = rawRestaurantSchema.safeParse(record);
    if (!parsed.success) {
      const candidateId =
        record && typeof record === "object" && "id" in record && typeof record.id === "string"
          ? record.id
          : undefined;
      rejected.push({
        index,
        ...(candidateId ? { sourceId: candidateId } : {}),
        reason: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
      });
      return;
    }

    if (seenIds.has(parsed.data.id)) {
      duplicateIds.push(parsed.data.id);
      rejected.push({
        index,
        sourceId: parsed.data.id,
        reason: `Duplicate restaurant id: ${parsed.data.id}`,
      });
      return;
    }

    seenIds.add(parsed.data.id);
    valid.push(parsed.data);
  });

  return { valid, rejected, duplicateIds };
}

export function validateDishes(
  rawRecords: unknown,
  validRestaurantIds: ReadonlySet<string>,
): DishValidationResult {
  if (!Array.isArray(rawRecords)) {
    throw new Error("Dishes dataset must be a JSON array.");
  }

  const valid: RawDish[] = [];
  const rejected: ValidationIssueRecord[] = [];
  const seenIds = new Set<string>();
  const duplicateIds: string[] = [];
  const orphanReferences: Array<{ dishId: string; restaurantId: string }> = [];

  rawRecords.forEach((record, index) => {
    const parsed = rawDishSchema.safeParse(record);
    if (!parsed.success) {
      const candidateId =
        record && typeof record === "object" && "id" in record && typeof record.id === "string"
          ? record.id
          : undefined;
      rejected.push({
        index,
        ...(candidateId ? { sourceId: candidateId } : {}),
        reason: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
      });
      return;
    }

    if (seenIds.has(parsed.data.id)) {
      duplicateIds.push(parsed.data.id);
      rejected.push({
        index,
        sourceId: parsed.data.id,
        reason: `Duplicate dish id: ${parsed.data.id}`,
      });
      return;
    }

    if (!validRestaurantIds.has(parsed.data.restaurant_id)) {
      orphanReferences.push({
        dishId: parsed.data.id,
        restaurantId: parsed.data.restaurant_id,
      });
      rejected.push({
        index,
        sourceId: parsed.data.id,
        reason: `Unknown restaurant_id reference: ${parsed.data.restaurant_id}`,
      });
      return;
    }

    seenIds.add(parsed.data.id);
    valid.push(parsed.data);
  });

  return { valid, rejected, duplicateIds, orphanReferences };
}
