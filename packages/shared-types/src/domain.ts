/**
 * Core domain literal types aligned with the Twiggy Genie specification and dataset.
 * Full database models and runtime workflows are implemented in Phases 2+.
 */
export const DIET_TYPES = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type DietType = (typeof DIET_TYPES)[number];

export const DISH_VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type DishVegType = (typeof DISH_VEG_TYPES)[number];

export const ORDER_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "REJECTED",
  "CANCELLED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const SUPPORTED_CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;
export type SupportedCity = (typeof SUPPORTED_CITIES)[number];

/**
 * Evaluation token request/response contract required by the assignment specification.
 * Endpoint implementation belongs to Phase 3.
 */
export interface EvalTokenRequest {
  diet: DietType;
  allergens: string[];
  city: string;
  budget: number;
}

export interface EvalTokenResponse {
  token: string;
}
