import { z } from "zod";
import {
  MAX_BUDGET_INR,
  MAX_CART_ITEM_QUANTITY,
  allergenNameSchema,
  dietTypeSchema,
  dishSortBySchema,
  restaurantSortBySchema,
  supportedCitySchema,
} from "@twiggy/validation";

/**
 * Strict Zod raw-shape input schemas for all 8 required MCP tools.
 * None accept `userId`, `price`, `subtotal`, or authoritative client-supplied safety overrides.
 */
export const searchRestaurantsInputShape = {
  city: supportedCitySchema.optional().describe("Target city (defaults to user profile city)"),
  keyword: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe("Search by name, cuisine, or description"),
  cuisine: z.string().trim().min(1).max(80).optional().describe("Exact cuisine filter"),
  minRating: z
    .number()
    .finite()
    .min(0)
    .max(5)
    .optional()
    .describe("Minimum restaurant rating (0-5)"),
  maxRating: z
    .number()
    .finite()
    .min(0)
    .max(5)
    .optional()
    .describe("Maximum restaurant rating (0-5)"),
  maxRatingExclusive: z
    .boolean()
    .optional()
    .describe("When true, require rating strictly less than maxRating (e.g. below 4 stars)"),
  minSpice: z
    .number()
    .int()
    .min(0)
    .max(5)
    .optional()
    .describe("Require at least one matching dish with spiceLevel >= minSpice"),
  maxSpice: z
    .number()
    .int()
    .min(0)
    .max(5)
    .optional()
    .describe("Require at least one matching dish with spiceLevel <= maxSpice"),
  openOnly: z.boolean().optional().default(true).describe("Filter to currently open restaurants"),
  maxEta: z
    .number()
    .int()
    .min(1)
    .max(240)
    .optional()
    .describe("Maximum estimated delivery time in minutes"),
  maxBudget: z
    .number()
    .finite()
    .positive()
    .max(MAX_BUDGET_INR)
    .optional()
    .describe("Maximum dish price budget in INR"),
  diet: dietTypeSchema
    .optional()
    .describe("Optional stricter dietary filter (cannot weaken user profile diet)"),
  allergens: z
    .array(allergenNameSchema)
    .max(50)
    .optional()
    .describe("Additional allergens to exclude (merged with user allergies)"),
  page: z.number().int().min(1).optional().default(1),
  limit: z.number().int().min(1).max(50).optional().default(10),
  sortBy: restaurantSortBySchema.optional().default("rating"),
  sortOrder: z.enum(["asc", "desc"]).optional().default("desc"),
};

export const getMenuInputShape = {
  restaurantId: z.string().trim().min(1).max(64).describe("Restaurant ID (e.g. R001 or UUID)"),
  keyword: z.string().trim().min(1).max(120).optional().describe("Filter menu dishes by keyword"),
  spiceLevel: z
    .number()
    .int()
    .min(0)
    .max(5)
    .optional()
    .describe("Exact spice level (0-5; 0 is preserved from dataset)"),
  minSpice: z.number().int().min(0).max(5).optional().describe("Minimum spice level (0-5)"),
  maxSpice: z.number().int().min(0).max(5).optional().describe("Maximum spice level (0-5)"),
  minPrice: z
    .number()
    .finite()
    .min(0)
    .max(MAX_BUDGET_INR)
    .optional()
    .describe("Minimum dish price in INR"),
  maxPrice: z
    .number()
    .finite()
    .min(0)
    .max(MAX_BUDGET_INR)
    .optional()
    .describe("Maximum dish price in INR"),
  diet: dietTypeSchema
    .optional()
    .describe("Optional stricter diet filter (cannot weaken user profile diet)"),
  allergens: z
    .array(allergenNameSchema)
    .max(50)
    .optional()
    .describe("Additional allergens to exclude"),
  jainOnly: z.boolean().optional().describe("Filter to Jain-friendly vegetarian dishes"),
  page: z.number().int().min(1).optional().default(1),
  limit: z.number().int().min(1).max(100).optional().default(25),
  sortBy: dishSortBySchema.optional().default("rating"),
  sortOrder: z.enum(["asc", "desc"]).optional().default("desc"),
};

export const addToCartInputShape = {
  dishId: z.string().trim().min(1).max(64).describe("Dish ID to add (e.g. D0001 or UUID)"),
  quantity: z
    .number()
    .int()
    .positive()
    .max(MAX_CART_ITEM_QUANTITY)
    .default(1)
    .describe("Positive quantity to add"),
};

export const viewCartInputShape = {};

export const previewOrderInputShape = {};

export const placeOrderInputShape = {
  confirmationId: z
    .string()
    .trim()
    .min(1)
    .max(256)
    .describe("Valid, unexpired, unused confirmation ID returned by preview_order"),
  highValueAcknowledged: z
    .boolean()
    .optional()
    .describe("Must be true for orders above INR 2,000 after explicit user acknowledgement"),
};

export const trackOrderInputShape = {
  orderId: z.string().trim().min(1).max(64).describe("Order ID (UUID) or order number (TWG-...)"),
};

export const cancelOrderInputShape = {
  orderId: z.string().trim().min(1).max(64).describe("Order ID (UUID) or order number (TWG-...)"),
  reason: z.string().trim().min(1).max(300).optional().describe("Optional cancellation reason"),
};
