import type { OrderStatus } from "./domain.js";

export interface OrderPreviewItem {
  dishId: string;
  dishSourceId: string;
  dishName: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  allergens: string[];
}

export interface OrderPreviewRestaurant {
  id: string;
  sourceId: string;
  name: string;
  city: string;
  openHours: string;
}

export interface OrderPreviewResponse {
  orderPreview: {
    restaurant: OrderPreviewRestaurant;
    items: OrderPreviewItem[];
    subtotal: number;
    deliveryFee: number;
    total: number;
    currency: "INR";
    highValueThreshold: number;
    requiresAdditionalConfirmation: boolean;
    budgetExceeded: boolean;
    amountOverBudget: number;
  };
  confirmationId: string;
  expiresAt: string;
}

export interface OrderItemView {
  id: string;
  dishId: string | null;
  dishSourceIdSnapshot: string;
  dishNameSnapshot: string;
  unitPrice: number;
  quantity: number;
  subtotal: number;
}

export interface OrderStatusHistoryEntry {
  id: string;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  actor: string;
  reason: string | null;
  createdAt: string;
}

export interface OrderTimestamps {
  placedAt: string;
  acceptedAt: string | null;
  preparingAt: string | null;
  outForDeliveryAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  rejectedAt: string | null;
}

export interface OrderView {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  restaurant: {
    id: string;
    sourceId: string;
    name: string;
    city: string;
  };
  items: OrderItemView[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  currency: "INR";
  cancellationReason: string | null;
  rejectionReason: string | null;
  timestamps: OrderTimestamps;
  createdAt: string;
  updatedAt: string;
}

export interface OrderTrackingView {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  restaurant: {
    id: string;
    sourceId: string;
    name: string;
    city: string;
  };
  total: number;
  currency: "INR";
  cancellationReason: string | null;
  rejectionReason: string | null;
  timestamps: OrderTimestamps;
  history: OrderStatusHistoryEntry[];
}
