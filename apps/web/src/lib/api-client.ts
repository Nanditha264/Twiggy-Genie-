import axios, { type AxiosError } from "axios";
import type { ApiErrorResponse } from "@twiggy/shared-types";
import { webEnv } from "./env";

export const AUTH_TOKEN_STORAGE_KEY = "twiggy_genie_auth_token";

export function getStoredToken(): string | null {
  try {
    return sessionStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) {
      sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
    } else {
      sessionStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage unavailability errors in restricted environments.
  }
}

export class ApiClientError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

let onUnauthorizedCallback: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorizedCallback = handler;
}

export function notifyUnauthorized(): void {
  onUnauthorizedCallback?.();
}

export const apiClient = axios.create({
  baseURL: webEnv.apiBaseUrl,
  timeout: 25_000,
  headers: {
    "Content-Type": "application/json",
  },
});

apiClient.interceptors.request.use((config) => {
  const token = getStoredToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  (error: unknown) => {
    if (axios.isAxiosError(error)) {
      const axiosErr = error as AxiosError<ApiErrorResponse>;
      const status = axiosErr.response?.status ?? 0;
      const apiErr = axiosErr.response?.data?.error;
      const code = apiErr?.code ?? (status === 0 ? "NETWORK_ERROR" : "API_ERROR");
      const message =
        apiErr?.message ??
        (status === 0
          ? "Unable to reach the Twiggy API. Please check your connection and try again."
          : "Something went wrong. Please try again.");

      if (status === 401 && onUnauthorizedCallback) {
        onUnauthorizedCallback();
      }

      return Promise.reject(new ApiClientError(status, code, message, apiErr?.details));
    }
    return Promise.reject(new ApiClientError(0, "UNKNOWN_ERROR", "An unexpected error occurred."));
  },
);

export function parseErrorMessage(error: unknown, fallback = "Something went wrong."): string {
  if (error instanceof ApiClientError) {
    return error.message;
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return fallback;
}
