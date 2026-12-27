import type { Response } from "express";
import type {
  ApiErrorResponse,
  ApiPaginatedResponse,
  ApiSuccessResponse,
  PaginationMeta,
} from "@twiggy/shared-types";

export function sendSuccess<T>(
  res: Response,
  data: T,
  statusCode = 200,
): Response<ApiSuccessResponse<T>> {
  const requestId = typeof res.locals.requestId === "string" ? res.locals.requestId : undefined;
  return res.status(statusCode).json({
    success: true,
    data,
    ...(requestId ? { requestId } : {}),
  });
}

export function sendPaginatedSuccess<T>(
  res: Response,
  data: T[],
  pagination: PaginationMeta,
  statusCode = 200,
): Response<ApiPaginatedResponse<T>> {
  const requestId = typeof res.locals.requestId === "string" ? res.locals.requestId : undefined;
  return res.status(statusCode).json({
    success: true,
    data,
    pagination,
    ...(requestId ? { requestId } : {}),
  });
}

export function sendError(
  res: Response,
  statusCode: number,
  code: string,
  message: string,
  details?: unknown,
): Response<ApiErrorResponse> {
  const requestId = typeof res.locals.requestId === "string" ? res.locals.requestId : undefined;
  return res.status(statusCode).json({
    success: false,
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
    ...(requestId ? { requestId } : {}),
  });
}
