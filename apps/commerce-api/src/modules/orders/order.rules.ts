import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import type { DietType, OrderStatus } from "@twiggy/shared-types";
import { DEFAULT_DELIVERY_FEE_INR } from "../../config/constants.js";
import { BusinessRuleError, ConflictError } from "../../common/app-error.js";

export const PRICING_POLICY_VERSION = "v1-zero-delivery-fee";

export function getDeliveryFeeDecimal(): Prisma.Decimal {
  return new Prisma.Decimal(DEFAULT_DELIVERY_FEE_INR.toFixed(2));
}

export function generateConfirmationToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function hashConfirmationToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export function safeHashEquals(hashA: string, hashB: string): boolean {
  const bufA = Buffer.from(hashA, "hex");
  const bufB = Buffer.from(hashB, "hex");
  if (bufA.length !== bufB.length || bufA.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function generateOrderNumber(now: Date = new Date()): string {
  const yyyy = now.getUTCFullYear().toString();
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(now.getUTCDate()).padStart(2, "0");
  const suffix = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `TWG-${yyyy}${mm}${dd}-${suffix}`;
}

export interface SnapshotItemInput {
  dishId: string;
  dishName: string;
  quantity: number;
  unitPrice: Prisma.Decimal;
  subtotal: Prisma.Decimal;
}

export interface CanonicalCartSnapshotInput {
  cartId: string;
  userId: string;
  userDiet: DietType;
  userAllergens: string[];
  restaurantId: string;
  items: SnapshotItemInput[];
  subtotal: Prisma.Decimal;
  deliveryFee: Prisma.Decimal;
  total: Prisma.Decimal;
}

/**
 * Produces a deterministic canonical JSON representation of cart + profile + pricing state.
 * Intentionally excludes volatile timestamps so identical logical carts hash identically.
 */
export function buildCanonicalCartSnapshot(input: CanonicalCartSnapshotInput): string {
  const sortedItems = [...input.items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((item) => ({
      dishId: item.dishId,
      dishName: item.dishName,
      quantity: item.quantity,
      unitPrice: item.unitPrice.toFixed(2),
      subtotal: item.subtotal.toFixed(2),
    }));

  const canonical = {
    pricingPolicyVersion: PRICING_POLICY_VERSION,
    currency: "INR",
    cartId: input.cartId,
    userId: input.userId,
    userDiet: input.userDiet,
    userAllergens: [...new Set(input.userAllergens.map((a) => a.trim().toLowerCase()))].sort(),
    restaurantId: input.restaurantId,
    items: sortedItems,
    subtotal: input.subtotal.toFixed(2),
    deliveryFee: input.deliveryFee.toFixed(2),
    total: input.total.toFixed(2),
  };

  return JSON.stringify(canonical);
}

export function hashCartSnapshot(input: CanonicalCartSnapshotInput): string {
  return crypto
    .createHash("sha256")
    .update(buildCanonicalCartSnapshot(input), "utf8")
    .digest("hex");
}

export const ALLOWED_ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  PLACED: ["ACCEPTED", "REJECTED", "CANCELLED"],
  ACCEPTED: ["PREPARING", "CANCELLED"],
  PREPARING: ["OUT_FOR_DELIVERY"],
  OUT_FOR_DELIVERY: ["DELIVERED"],
  DELIVERED: [],
  REJECTED: [],
  CANCELLED: [],
};

export const TERMINAL_ORDER_STATUSES: readonly OrderStatus[] = [
  "DELIVERED",
  "REJECTED",
  "CANCELLED",
];

export const CANCELLABLE_ORDER_STATUSES: readonly OrderStatus[] = ["PLACED", "ACCEPTED"];

export const SIMULATOR_NEXT_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  PLACED: "ACCEPTED",
  ACCEPTED: "PREPARING",
  PREPARING: "OUT_FOR_DELIVERY",
  OUT_FOR_DELIVERY: "DELIVERED",
};

export function isValidOrderTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ALLOWED_ORDER_TRANSITIONS[from].includes(to);
}

export function assertValidOrderTransition(from: OrderStatus, to: OrderStatus): void {
  if (TERMINAL_ORDER_STATUSES.includes(from)) {
    throw new ConflictError(
      `Order is already in terminal status "${from}" and cannot transition to "${to}".`,
      { fromStatus: from, toStatus: to },
      "ORDER_TERMINAL_STATE",
    );
  }
  if (!isValidOrderTransition(from, to)) {
    throw new BusinessRuleError(
      "INVALID_ORDER_TRANSITION",
      `Transition from "${from}" to "${to}" is not permitted.`,
      { fromStatus: from, toStatus: to },
    );
  }
}

export function getStatusTimestampField(
  status: OrderStatus,
):
  | "placedAt"
  | "acceptedAt"
  | "preparingAt"
  | "outForDeliveryAt"
  | "deliveredAt"
  | "cancelledAt"
  | "rejectedAt" {
  switch (status) {
    case "PLACED":
      return "placedAt";
    case "ACCEPTED":
      return "acceptedAt";
    case "PREPARING":
      return "preparingAt";
    case "OUT_FOR_DELIVERY":
      return "outForDeliveryAt";
    case "DELIVERED":
      return "deliveredAt";
    case "CANCELLED":
      return "cancelledAt";
    case "REJECTED":
      return "rejectedAt";
  }
}
