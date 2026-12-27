import { z } from "zod";
import { DIET_TYPES, DISH_VEG_TYPES, ORDER_STATUSES } from "@twiggy/shared-types";

/**
 * Reusable primitive validation schemas shared across Commerce API, MCP server, and clients.
 * Feature-specific request schemas are added in their corresponding implementation phases.
 */
export const dietTypeSchema = z.enum(DIET_TYPES);
export const dishVegTypeSchema = z.enum(DISH_VEG_TYPES);
export const orderStatusSchema = z.enum(ORDER_STATUSES);

export const nonEmptyTrimmedStringSchema = z.string().trim().min(1);

export const positiveIntSchema = z.number().int().positive();

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

/**
 * Normalizes allergen strings consistently (trim, lowercase, collapse internal whitespace/hyphens to underscores).
 */
export function normalizeAllergen(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

export const allergenNameSchema = z.string().trim().min(1).transform(normalizeAllergen);
