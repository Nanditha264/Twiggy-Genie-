const DEFAULT_API_BASE_URL = "http://localhost:4000/api";

/**
 * Browser-safe environment configuration.
 * Only VITE_-prefixed variables are accessible in client code.
 */
export const webEnv = {
  apiBaseUrl: (import.meta.env.VITE_API_BASE_URL ?? DEFAULT_API_BASE_URL).replace(/\/+$/, ""),
} as const;
