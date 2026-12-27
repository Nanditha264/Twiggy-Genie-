import { z } from "zod";
import { normalizeAllergen, dietTypeSchema, dishVegTypeSchema } from "./common.js";
import { MAX_BUDGET_INR, supportedCitySchema } from "./auth.js";

const queryBooleanSchema = z.preprocess((value) => {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true" || normalized === "1") {
      return true;
    }
    if (normalized === "false" || normalized === "0") {
      return false;
    }
  }
  return value;
}, z.boolean());

const queryAllergensSchema = z.preprocess(
  (value) => {
    if (value === undefined || value === null || value === "") {
      return [];
    }
    const rawItems = Array.isArray(value) ? value : [value];
    const expanded: string[] = [];
    for (const item of rawItems) {
      if (typeof item !== "string") {
        return item;
      }
      for (const part of item.split(",")) {
        const trimmed = part.trim();
        if (trimmed.length > 0) {
          expanded.push(normalizeAllergen(trimmed));
        }
      }
    }
    return [...new Set(expanded)];
  },
  z.array(z.string().min(1)).max(50),
);

const keywordSchema = z.string().trim().min(1).max(120);
const cuisineSchema = z.string().trim().min(1).max(80);
const priceQuerySchema = z.coerce.number().finite().min(0).max(MAX_BUDGET_INR);
const ratingQuerySchema = z.coerce.number().finite().min(0).max(5);
const spiceQuerySchema = z.coerce.number().int().min(0).max(5);
const etaQuerySchema = z.coerce.number().int().min(1).max(240);
const pageQuerySchema = z.coerce.number().int().min(1).default(1);
const limitQuerySchema = z.coerce.number().int().min(1).max(100).default(20);
const sortOrderSchema = z.enum(["asc", "desc"]);

export const restaurantSortBySchema = z.enum(["rating", "priceBand", "eta", "name"]);
export const dishSortBySchema = z.enum(["price", "rating", "prepMinutes", "spiceLevel", "name"]);

export const listRestaurantsQuerySchema = z
  .object({
    city: supportedCitySchema.optional(),
    cuisine: cuisineSchema.optional(),
    keyword: keywordSchema.optional(),
    minRating: ratingQuerySchema.optional(),
    maxPriceBand: z.coerce.number().int().min(1).max(4).optional(),
    isOpen: queryBooleanSchema.optional(),
    page: pageQuerySchema,
    limit: limitQuerySchema,
    sortBy: restaurantSortBySchema.default("rating"),
    sortOrder: sortOrderSchema.default("desc"),
  })
  .strict();

export type ListRestaurantsQuery = z.infer<typeof listRestaurantsQuerySchema>;

export const searchRestaurantsQuerySchema = z
  .object({
    city: supportedCitySchema.optional(),
    keyword: keywordSchema.optional(),
    cuisine: cuisineSchema.optional(),
    minRating: ratingQuerySchema.optional(),
    maxRating: ratingQuerySchema.optional(),
    maxRatingExclusive: queryBooleanSchema.optional(),
    maxPriceBand: z.coerce.number().int().min(1).max(4).optional(),
    maxEta: etaQuerySchema.optional(),
    openOnly: queryBooleanSchema.default(true),
    diet: dietTypeSchema.optional(),
    allergens: queryAllergensSchema.default([]),
    minPrice: priceQuerySchema.optional(),
    maxPrice: priceQuerySchema.optional(),
    budget: priceQuerySchema.optional(),
    minSpice: spiceQuerySchema.optional(),
    maxSpice: spiceQuerySchema.optional(),
    page: pageQuerySchema,
    limit: limitQuerySchema,
    sortBy: restaurantSortBySchema.default("rating"),
    sortOrder: sortOrderSchema.default("desc"),
  })
  .strict()
  .refine(
    (data) =>
      data.minPrice === undefined || data.maxPrice === undefined || data.minPrice <= data.maxPrice,
    { message: "minPrice must not exceed maxPrice", path: ["minPrice"] },
  )
  .refine(
    (data) =>
      data.minRating === undefined ||
      data.maxRating === undefined ||
      data.minRating <= data.maxRating,
    { message: "minRating must not exceed maxRating", path: ["minRating"] },
  )
  .refine(
    (data) =>
      data.minSpice === undefined || data.maxSpice === undefined || data.minSpice <= data.maxSpice,
    { message: "minSpice must not exceed maxSpice", path: ["minSpice"] },
  );

export type SearchRestaurantsQuery = z.infer<typeof searchRestaurantsQuerySchema>;

export const restaurantIdParamSchema = z.object({
  restaurantId: z.string().trim().min(1).max(64),
});

export const dishIdParamSchema = z.object({
  dishId: z.string().trim().min(1).max(64),
});

export const restaurantMenuQuerySchema = z
  .object({
    diet: dietTypeSchema.optional(),
    vegType: dishVegTypeSchema.optional(),
    allergens: queryAllergensSchema.default([]),
    jainOnly: queryBooleanSchema.optional(),
    minPrice: priceQuerySchema.optional(),
    maxPrice: priceQuerySchema.optional(),
    budget: priceQuerySchema.optional(),
    spiceLevel: spiceQuerySchema.optional(),
    minSpice: spiceQuerySchema.optional(),
    maxSpice: spiceQuerySchema.optional(),
    keyword: keywordSchema.optional(),
    page: pageQuerySchema,
    limit: limitQuerySchema,
    sortBy: dishSortBySchema.default("rating"),
    sortOrder: sortOrderSchema.default("desc"),
  })
  .strict()
  .refine(
    (data) =>
      data.minPrice === undefined || data.maxPrice === undefined || data.minPrice <= data.maxPrice,
    { message: "minPrice must not exceed maxPrice", path: ["minPrice"] },
  )
  .refine(
    (data) =>
      data.minSpice === undefined || data.maxSpice === undefined || data.minSpice <= data.maxSpice,
    { message: "minSpice must not exceed maxSpice", path: ["minSpice"] },
  );

export type RestaurantMenuQuery = z.infer<typeof restaurantMenuQuerySchema>;

export const searchDishesQuerySchema = z
  .object({
    city: supportedCitySchema.optional(),
    restaurantId: z.string().trim().min(1).max(64).optional(),
    keyword: keywordSchema.optional(),
    diet: dietTypeSchema.optional(),
    vegType: dishVegTypeSchema.optional(),
    allergens: queryAllergensSchema.default([]),
    jainOnly: queryBooleanSchema.optional(),
    minPrice: priceQuerySchema.optional(),
    maxPrice: priceQuerySchema.optional(),
    budget: priceQuerySchema.optional(),
    spiceLevel: spiceQuerySchema.optional(),
    minSpice: spiceQuerySchema.optional(),
    maxSpice: spiceQuerySchema.optional(),
    openOnly: queryBooleanSchema.default(true),
    page: pageQuerySchema,
    limit: limitQuerySchema,
    sortBy: dishSortBySchema.default("rating"),
    sortOrder: sortOrderSchema.default("desc"),
  })
  .strict()
  .refine(
    (data) =>
      data.minPrice === undefined || data.maxPrice === undefined || data.minPrice <= data.maxPrice,
    { message: "minPrice must not exceed maxPrice", path: ["minPrice"] },
  )
  .refine(
    (data) =>
      data.minSpice === undefined || data.maxSpice === undefined || data.minSpice <= data.maxSpice,
    { message: "minSpice must not exceed maxSpice", path: ["minSpice"] },
  );

export type SearchDishesQuery = z.infer<typeof searchDishesQuerySchema>;
