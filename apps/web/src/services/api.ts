import type {
  AgentConversationMessageView,
  AgentConversationStateView,
  AgentConversationSummary,
  AgentMessageResponse,
  ApiPaginatedResponse,
  ApiSuccessResponse,
  AuthSessionResponse,
  CartValidationResult,
  CartView,
  DishSummary,
  HealthCheckData,
  LoginRequest,
  OrderPreviewResponse,
  OrderTrackingView,
  OrderView,
  RegisterRequest,
  RestaurantDetail,
  RestaurantSummary,
  UpdatePreferencesRequest,
  UpdateProfileRequest,
  UserProfile,
} from "@twiggy/shared-types";
import { apiClient } from "../lib/api-client";

export const KNOWN_ALLERGENS = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
] as const;

export const DIET_LABELS: Record<string, string> = {
  veg: "Vegetarian",
  eggetarian: "Eggetarian",
  nonveg: "Non-Vegetarian",
  jain: "Jain",
};

export async function fetchApiHealth(): Promise<HealthCheckData> {
  const res = await apiClient.get<ApiSuccessResponse<HealthCheckData>>("/health");
  return res.data.data;
}

export const authApi = {
  async register(payload: RegisterRequest): Promise<AuthSessionResponse> {
    const res = await apiClient.post<ApiSuccessResponse<AuthSessionResponse>>(
      "/auth/register",
      payload,
    );
    return res.data.data;
  },
  async login(payload: LoginRequest): Promise<AuthSessionResponse> {
    const res = await apiClient.post<ApiSuccessResponse<AuthSessionResponse>>(
      "/auth/login",
      payload,
    );
    return res.data.data;
  },
  async me(): Promise<UserProfile> {
    const res = await apiClient.get<ApiSuccessResponse<{ user: UserProfile }>>("/auth/me");
    return res.data.data.user;
  },
  async logout(): Promise<void> {
    await apiClient.post("/auth/logout");
  },
};

export const profileApi = {
  async get(): Promise<UserProfile> {
    const res = await apiClient.get<ApiSuccessResponse<{ user: UserProfile }>>("/users/me");
    return res.data.data.user;
  },
  async update(payload: UpdateProfileRequest): Promise<UserProfile> {
    const res = await apiClient.patch<ApiSuccessResponse<{ user: UserProfile }>>(
      "/users/me",
      payload,
    );
    return res.data.data.user;
  },
  async replacePreferences(payload: UpdatePreferencesRequest): Promise<UserProfile> {
    const res = await apiClient.put<ApiSuccessResponse<{ user: UserProfile }>>(
      "/users/me/preferences",
      payload,
    );
    return res.data.data.user;
  },
};

export const discoveryApi = {
  async searchRestaurants(params: {
    city?: string;
    keyword?: string;
    cuisine?: string;
    openOnly?: boolean;
    limit?: number;
  }): Promise<ApiPaginatedResponse<RestaurantSummary>> {
    const res = await apiClient.get<ApiPaginatedResponse<RestaurantSummary>>(
      "/restaurants/search",
      { params },
    );
    return res.data;
  },
  async getRestaurant(restaurantId: string): Promise<RestaurantDetail> {
    const res = await apiClient.get<ApiSuccessResponse<RestaurantDetail>>(
      `/restaurants/${encodeURIComponent(restaurantId)}`,
    );
    return res.data.data;
  },
  async getMenu(
    restaurantId: string,
    params?: { keyword?: string; maxPrice?: number; maxSpice?: number; limit?: number },
  ): Promise<ApiPaginatedResponse<DishSummary>> {
    const res = await apiClient.get<ApiPaginatedResponse<DishSummary>>(
      `/restaurants/${encodeURIComponent(restaurantId)}/menu`,
      { params },
    );
    return res.data;
  },
  async searchDishes(params: {
    city?: string;
    keyword?: string;
    maxPrice?: number;
    maxSpice?: number;
    minSpice?: number;
    limit?: number;
  }): Promise<ApiPaginatedResponse<DishSummary>> {
    const res = await apiClient.get<ApiPaginatedResponse<DishSummary>>("/dishes/search", {
      params,
    });
    return res.data;
  },
};

export const cartApi = {
  async get(): Promise<CartView> {
    const res = await apiClient.get<ApiSuccessResponse<CartView>>("/cart");
    return res.data.data;
  },
  async addItem(dishId: string, quantity = 1): Promise<CartView> {
    const res = await apiClient.post<ApiSuccessResponse<CartView>>("/cart/items", {
      dishId,
      quantity,
    });
    return res.data.data;
  },
  async updateQuantity(itemId: string, quantity: number): Promise<CartView> {
    const res = await apiClient.patch<ApiSuccessResponse<CartView>>(
      `/cart/items/${encodeURIComponent(itemId)}`,
      { quantity },
    );
    return res.data.data;
  },
  async removeItem(itemId: string): Promise<CartView> {
    const res = await apiClient.delete<ApiSuccessResponse<CartView>>(
      `/cart/items/${encodeURIComponent(itemId)}`,
    );
    return res.data.data;
  },
  async clear(): Promise<CartView> {
    const res = await apiClient.delete<ApiSuccessResponse<CartView>>("/cart");
    return res.data.data;
  },
  async validate(): Promise<CartValidationResult> {
    const res = await apiClient.post<ApiSuccessResponse<CartValidationResult>>("/cart/validate");
    return res.data.data;
  },
};

export const ordersApi = {
  async preview(): Promise<OrderPreviewResponse> {
    const res = await apiClient.post<ApiSuccessResponse<OrderPreviewResponse>>(
      "/orders/preview",
      {},
    );
    return res.data.data;
  },
  async place(confirmationId: string, highValueAcknowledged?: boolean): Promise<OrderView> {
    const res = await apiClient.post<ApiSuccessResponse<OrderView>>("/orders/place", {
      confirmationId,
      ...(highValueAcknowledged !== undefined ? { highValueAcknowledged } : {}),
    });
    return res.data.data;
  },
  async list(page = 1, limit = 20): Promise<ApiPaginatedResponse<OrderView>> {
    const res = await apiClient.get<ApiPaginatedResponse<OrderView>>("/orders", {
      params: { page, limit },
    });
    return res.data;
  },
  async getDetail(orderId: string): Promise<OrderView> {
    const res = await apiClient.get<ApiSuccessResponse<OrderView>>(
      `/orders/${encodeURIComponent(orderId)}`,
    );
    return res.data.data;
  },
  async track(orderId: string): Promise<OrderTrackingView> {
    const res = await apiClient.get<ApiSuccessResponse<OrderTrackingView>>(
      `/orders/${encodeURIComponent(orderId)}/track`,
    );
    return res.data.data;
  },
  async cancel(orderId: string, reason?: string): Promise<OrderView> {
    const res = await apiClient.post<ApiSuccessResponse<OrderView>>(
      `/orders/${encodeURIComponent(orderId)}/cancel`,
      reason ? { reason } : {},
    );
    return res.data.data;
  },
};

export const agentApi = {
  async createConversation(): Promise<AgentConversationStateView> {
    const res = await apiClient.post<ApiSuccessResponse<AgentConversationStateView>>(
      "/agent/conversations",
      {},
    );
    return res.data.data;
  },
  async listConversations(): Promise<AgentConversationSummary[]> {
    const res =
      await apiClient.get<ApiSuccessResponse<AgentConversationSummary[]>>("/agent/conversations");
    return res.data.data;
  },
  async getConversation(conversationId: string): Promise<AgentConversationStateView> {
    const res = await apiClient.get<ApiSuccessResponse<AgentConversationStateView>>(
      `/agent/conversations/${encodeURIComponent(conversationId)}`,
    );
    return res.data.data;
  },
  async listMessages(conversationId: string): Promise<AgentConversationMessageView[]> {
    const res = await apiClient.get<ApiSuccessResponse<AgentConversationMessageView[]>>(
      `/agent/conversations/${encodeURIComponent(conversationId)}/messages`,
    );
    return res.data.data;
  },
  async sendMessage(conversationId: string, message: string): Promise<AgentMessageResponse> {
    const res = await apiClient.post<ApiSuccessResponse<AgentMessageResponse>>(
      `/agent/conversations/${encodeURIComponent(conversationId)}/messages`,
      { message },
      { timeout: 65_000 },
    );
    return res.data.data;
  },
};
