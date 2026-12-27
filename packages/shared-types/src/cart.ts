import type { DishVegType } from "./domain.js";

export const CART_STATUSES = ["ACTIVE", "ABANDONED"] as const;
export type CartStatus = (typeof CART_STATUSES)[number];

export interface CartRestaurantView {
  id: string;
  sourceId: string;
  name: string;
  city: string;
  isOpen: boolean;
  openHours: string;
}

export interface CartItemView {
  id: string;
  dishId: string;
  dishSourceId: string;
  dishName: string;
  vegType: DishVegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  quantity: number;
  unitPrice: number;
  unitPriceSnapshot: number;
  priceChanged: boolean;
  itemSubtotal: number;
}

export interface CartBudgetSummary {
  defaultBudget: number | null;
  subtotal: number;
  exceeded: boolean;
  amountOverBudget: number;
}

export interface CartIssue {
  code: string;
  message: string;
  itemId?: string;
  dishSourceId?: string;
  restaurantSourceId?: string;
  details?: unknown;
}

export interface CartView {
  id: string | null;
  status: CartStatus;
  restaurant: CartRestaurantView | null;
  items: CartItemView[];
  itemCount: number;
  totalQuantity: number;
  subtotal: number;
  budget: CartBudgetSummary;
  highValueThreshold: number;
  requiresAdditionalConfirmation: boolean;
  warnings: CartIssue[];
  updatedAt: string | null;
}

export interface CartValidationResult {
  valid: boolean;
  errors: CartIssue[];
  warnings: CartIssue[];
  cart: CartView;
}
