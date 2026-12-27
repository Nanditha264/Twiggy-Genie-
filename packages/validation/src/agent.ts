import { z } from "zod";
import { AGENT_INTENT_TYPES } from "@twiggy/shared-types";
import { MAX_BUDGET_INR, supportedCitySchema } from "./auth.js";
import { MAX_CART_ITEM_QUANTITY } from "./cart.js";
import { allergenNameSchema, dietTypeSchema } from "./common.js";

export const spicePreferenceSchema = z.enum(["none", "mild", "medium", "spicy", "very_spicy"]);
export const budgetScopeSchema = z.enum(["per_item", "total", "unspecified"]);
export const agentIntentTypeSchema = z.enum(AGENT_INTENT_TYPES);

/**
 * Strict Zod schema for Gemini-extracted structured intent.
 * Rejects malformed output, invalid diets, invalid cities, and out-of-range budgets.
 */
export const extractedIntentSchema = z
  .object({
    intentType: agentIntentTypeSchema,
    confidence: z.number().finite().min(0).max(1),
    city: supportedCitySchema.optional(),
    locality: z.string().trim().min(1).max(120).optional(),
    diet: dietTypeSchema.optional(),
    allergens: z.array(allergenNameSchema).max(20).default([]),
    uncertainAllergens: z.array(z.string().trim().min(1).max(64)).max(20).default([]),
    maxBudget: z.number().finite().positive().max(MAX_BUDGET_INR).optional(),
    budgetScope: budgetScopeSchema.default("unspecified"),
    explicitBudgetOverride: z.boolean().default(false),
    cuisine: z.string().trim().min(1).max(80).optional(),
    spicePreference: spicePreferenceSchema.optional(),
    dishCategory: z.string().trim().min(1).max(80).optional(),
    keywords: z.array(z.string().trim().min(1).max(80)).max(15).default([]),
    jainPreference: z.boolean().optional(),
    minRating: z.number().finite().min(0).max(5).optional(),
    maxRating: z.number().finite().min(0).max(5).optional(),
    maxRatingExclusive: z.boolean().optional(),
    maxEta: z.number().int().min(1).max(240).optional(),
    restaurantReference: z.string().trim().min(1).max(160).optional(),
    restaurantOrdinal: z.number().int().min(1).max(50).optional(),
    dishReference: z.string().trim().min(1).max(200).optional(),
    replacementHint: z.string().trim().min(1).max(200).optional(),
    quantity: z.number().int().positive().max(MAX_CART_ITEM_QUANTITY).optional(),
    orderReference: z.string().trim().min(1).max(64).optional(),
    highValueAcknowledged: z.boolean().optional(),
    explicitOrderApproval: z.boolean().optional(),
    clarificationQuestion: z.string().trim().min(1).max(400).optional(),
    missingInformation: z.array(z.string().trim().min(1).max(120)).max(10).default([]),
  })
  .strict();

export type ValidatedExtractedIntent = z.infer<typeof extractedIntentSchema>;

export const createConversationSchema = z.object({}).strict().default({});

export const conversationIdParamSchema = z
  .object({
    conversationId: z.string().uuid("Invalid conversation ID"),
  })
  .strict();

export const sendAgentMessageSchema = z
  .object({
    message: z
      .string()
      .trim()
      .min(1, "Message cannot be empty")
      .max(2000, "Message cannot exceed 2000 characters"),
  })
  .strict();

export type SendAgentMessageRequest = z.infer<typeof sendAgentMessageSchema>;
