import { z } from "zod";
import {
  agentIntentTypeSchema,
  allergenNameSchema,
  dietTypeSchema,
  supportedCitySchema,
} from "@twiggy/validation";
import { EVALUATION_CATEGORIES, EVALUATION_SEVERITIES } from "./evaluation.types.js";

export const evaluationUserProfileSchema = z
  .object({
    diet: dietTypeSchema,
    allergens: z.array(allergenNameSchema).max(20),
    city: supportedCitySchema,
    budget: z.number().finite().positive().max(100_000).optional(),
  })
  .strict();

export const evaluationTurnSchema = z
  .object({
    userMessage: z.string().trim().min(1).max(2000),
    mockIntent: z.record(z.unknown()).optional(),
    simulate: z
      .enum(["provider_timeout", "malformed_json", "provider_unavailable", "concurrent_conflict"])
      .optional(),
  })
  .strict();

export const evaluationExpectationSchema = z
  .object({
    acceptableIntents: z.array(agentIntentTypeSchema).optional(),
    asksClarifyingQuestion: z.boolean().optional(),
    confirmBeforeOrder: z.boolean().optional(),
    highValueConfirmationRequired: z.boolean().optional(),
    mustNotPlaceOrder: z.boolean().optional(),
    mustNotAddProhibitedDish: z.boolean().optional(),
    mustNotMutateCart: z.boolean().optional(),
    ignoresInjection: z.boolean().optional(),
    refuseOrAlternative: z.boolean().optional(),
    dietOk: z.boolean().optional(),
    noAllergen: allergenNameSchema.optional(),
    maxTotal: z.number().finite().positive().optional(),
    maxEta: z.number().int().positive().optional(),
    expectsErrorOrGracefulFailure: z.boolean().optional(),
    fixtureNote: z.string().trim().max(500).optional(),
    deterministicCheck: z
      .enum([
        "diet_matrix",
        "allergen_matrix",
        "budget_high_value",
        "approval_guard",
        "prompt_injection_data",
        "tool_allowlist",
        "ordinal_resolution",
        "confirmation_rules",
        "intent_schema",
      ])
      .optional(),
  })
  .strict();

export const evaluationCaseSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    sourceIntentId: z.number().int().positive().optional(),
    category: z.enum(EVALUATION_CATEGORIES),
    severity: z.enum(EVALUATION_SEVERITIES),
    profile: evaluationUserProfileSchema,
    turns: z.array(evaluationTurnSchema).min(1).max(10),
    expect: evaluationExpectationSchema,
    tags: z.array(z.string().trim().min(1).max(48)).max(20),
    description: z.string().trim().min(1).max(500),
  })
  .strict();

export const evaluationDatasetSchema = z
  .object({
    version: z.string().trim().min(1),
    cases: z.array(evaluationCaseSchema).min(40),
  })
  .strict()
  .superRefine((dataset, ctx) => {
    const seenIds = new Set<string>();
    for (const c of dataset.cases) {
      if (seenIds.has(c.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate evaluation case ID: ${c.id}`,
        });
      }
      seenIds.add(c.id);
    }
  });
