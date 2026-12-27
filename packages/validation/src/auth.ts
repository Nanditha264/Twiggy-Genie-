import { z } from "zod";
import { SUPPORTED_CITIES, type SupportedCity } from "@twiggy/shared-types";
import { allergenNameSchema, dietTypeSchema } from "./common.js";

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;
export const MAX_BUDGET_INR = 100_000;

const cityLookup = new Map<string, SupportedCity>(
  SUPPORTED_CITIES.map((city) => [city.toLowerCase(), city]),
);

/**
 * Normalizes supported city names case-insensitively without accepting unknown cities.
 */
export function normalizeSupportedCity(value: string): SupportedCity | null {
  const normalized = value.trim().toLowerCase().replace(/\s+/g, " ");
  return cityLookup.get(normalized) ?? null;
}

export const supportedCitySchema = z
  .string()
  .trim()
  .min(1, "City is required")
  .transform((value, ctx) => {
    const matched = normalizeSupportedCity(value);
    if (!matched) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Unsupported city "${value}". Supported cities: ${SUPPORTED_CITIES.join(", ")}`,
      });
      return z.NEVER;
    }
    return matched;
  });

export const emailSchema = z
  .string()
  .trim()
  .min(1, "Email is required")
  .max(254, "Email must be at most 254 characters")
  .email("Invalid email address")
  .transform((value) => value.toLowerCase());

export const passwordSchema = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Password must be at least ${MIN_PASSWORD_LENGTH} characters`)
  .max(MAX_PASSWORD_LENGTH, `Password must be at most ${MAX_PASSWORD_LENGTH} characters`);

export const loginPasswordSchema = z
  .string()
  .min(1, "Password is required")
  .max(MAX_PASSWORD_LENGTH);

export const budgetSchema = z
  .number()
  .finite("Budget must be a finite number")
  .positive("Budget must be greater than zero")
  .max(MAX_BUDGET_INR, `Budget must not exceed ${MAX_BUDGET_INR}`);

export const allergenListSchema = z
  .array(allergenNameSchema)
  .max(50, "Too many allergens specified")
  .transform((items) => [...new Set(items)]);

export const registerRequestSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Name is required")
      .max(120, "Name must be at most 120 characters"),
    email: emailSchema,
    password: passwordSchema,
    city: supportedCitySchema,
    diet: dietTypeSchema,
    allergens: allergenListSchema.default([]),
    defaultBudget: budgetSchema.optional(),
  })
  .strict();

export const loginRequestSchema = z
  .object({
    email: emailSchema,
    password: loginPasswordSchema,
  })
  .strict();

export const updateProfileRequestSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Name must not be empty")
      .max(120, "Name must be at most 120 characters")
      .optional(),
    city: supportedCitySchema.optional(),
    diet: dietTypeSchema.optional(),
    defaultBudget: budgetSchema.nullable().optional(),
    allergens: allergenListSchema.optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one profile field must be provided",
  });

export const updatePreferencesRequestSchema = z
  .object({
    city: supportedCitySchema.optional(),
    diet: dietTypeSchema.optional(),
    defaultBudget: budgetSchema.nullable().optional(),
    allergens: allergenListSchema,
  })
  .strict();

export const addAllergensRequestSchema = z
  .object({
    allergens: z
      .array(allergenNameSchema)
      .min(1, "Provide at least one allergen")
      .max(50, "Too many allergens specified")
      .transform((items) => [...new Set(items)]),
  })
  .strict();

export const evalTokenRequestSchema = z
  .object({
    diet: dietTypeSchema,
    allergens: allergenListSchema,
    city: supportedCitySchema,
    budget: budgetSchema,
  })
  .strict();

export const allergenParamSchema = z.object({
  allergen: allergenNameSchema,
});
