import type { DietType, SupportedCity } from "./domain.js";

/**
 * Safe public representation of an authenticated user profile.
 * Never includes `passwordHash` or internal authorization flags.
 */
export interface UserProfile {
  id: string;
  name: string;
  email: string;
  city: SupportedCity | string;
  diet: DietType;
  allergens: string[];
  defaultBudget: number | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Standard JWT claims issued by both normal login/register and POST /api/eval/token.
 */
export interface AuthTokenClaims {
  sub: string;
  tokenType: "user" | "eval";
  iat?: number;
  exp?: number;
  iss?: string;
}

export interface AuthSessionResponse {
  user: UserProfile;
  token: string;
}

export interface RegisterRequest {
  name: string;
  email: string;
  password: string;
  city: string;
  diet: DietType;
  allergens: string[];
  defaultBudget?: number;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface UpdateProfileRequest {
  name?: string;
  city?: string;
  diet?: DietType;
  defaultBudget?: number | null;
  allergens?: string[];
}

export interface UpdatePreferencesRequest {
  city?: string;
  diet?: DietType;
  defaultBudget?: number | null;
  allergens: string[];
}
