import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import type {
  AgentConversationStateView,
  AgentMessageResponse,
  CartView,
  OrderPreviewResponse,
  OrderTrackingView,
  OrderView,
  UserProfile,
} from "@twiggy/shared-types";
import { AuthProvider } from "../src/contexts/AuthContext";
import { CartProvider } from "../src/contexts/CartContext";
import { ProtectedRoute } from "../src/components/layout/ProtectedRoute";
import { RootLayout } from "../src/layouts/RootLayout";
import { CartPage } from "../src/pages/CartPage";
import { ChatPage } from "../src/pages/ChatPage";
import { LoginPage } from "../src/pages/LoginPage";
import { OrderDetailPage } from "../src/pages/OrderDetailPage";
import { OrdersPage } from "../src/pages/OrdersPage";
import { RegisterPage } from "../src/pages/RegisterPage";
import { AUTH_TOKEN_STORAGE_KEY } from "../src/lib/api-client";

const mockUser: UserProfile = {
  id: "user-1",
  name: "Aarav Mehta",
  email: "aarav@example.com",
  city: "Bengaluru",
  diet: "veg",
  allergens: ["peanut"],
  defaultBudget: 500,
  createdAt: "2026-12-23T00:00:00.000Z",
  updatedAt: "2026-12-23T00:00:00.000Z",
};

const emptyCart: CartView = {
  id: "cart-1",
  status: "ACTIVE",
  restaurant: null,
  items: [],
  itemCount: 0,
  totalQuantity: 0,
  subtotal: 0,
  budget: {
    defaultBudget: 500,
    subtotal: 0,
    exceeded: false,
    amountOverBudget: 0,
  },
  highValueThreshold: 2000,
  requiresAdditionalConfirmation: false,
  warnings: [],
  updatedAt: "2026-12-23T00:00:00.000Z",
};

const filledCart: CartView = {
  id: "cart-1",
  status: "ACTIVE",
  restaurant: {
    id: "rest-uuid-1",
    sourceId: "R001",
    name: "Spice Garden",
    city: "Bengaluru",
    isOpen: true,
    openHours: "09:00-23:00",
  },
  items: [
    {
      id: "item-1",
      dishId: "dish-uuid-1",
      dishSourceId: "D001",
      dishName: "Paneer Tikka",
      vegType: "veg",
      jainFriendly: false,
      spiceLevel: 3,
      allergens: ["dairy"],
      quantity: 1,
      unitPrice: 260,
      unitPriceSnapshot: 260,
      priceChanged: false,
      itemSubtotal: 260,
    },
  ],
  itemCount: 1,
  totalQuantity: 1,
  subtotal: 260,
  budget: {
    defaultBudget: 500,
    subtotal: 260,
    exceeded: false,
    amountOverBudget: 0,
  },
  highValueThreshold: 2000,
  requiresAdditionalConfirmation: false,
  warnings: [],
  updatedAt: "2026-12-23T00:00:00.000Z",
};

const baseOrder: OrderView = {
  id: "order-1",
  orderNumber: "TG-20261223-0001",
  status: "PLACED",
  restaurant: {
    id: "rest-uuid-1",
    sourceId: "R001",
    name: "Spice Garden",
    city: "Bengaluru",
  },
  items: [
    {
      id: "oi-1",
      dishId: "dish-uuid-1",
      dishSourceIdSnapshot: "D001",
      dishNameSnapshot: "Paneer Tikka",
      unitPrice: 260,
      quantity: 1,
      subtotal: 260,
    },
  ],
  subtotal: 260,
  deliveryFee: 40,
  total: 300,
  currency: "INR",
  cancellationReason: null,
  rejectionReason: null,
  timestamps: {
    placedAt: "2026-12-23T10:00:00.000Z",
    acceptedAt: null,
    preparingAt: null,
    outForDeliveryAt: null,
    deliveredAt: null,
    cancelledAt: null,
    rejectedAt: null,
  },
  createdAt: "2026-12-23T10:00:00.000Z",
  updatedAt: "2026-12-23T10:00:00.000Z",
};

const baseTracking: OrderTrackingView = {
  id: "order-1",
  orderNumber: "TG-20261223-0001",
  status: "PLACED",
  restaurant: baseOrder.restaurant,
  total: 300,
  currency: "INR",
  cancellationReason: null,
  rejectionReason: null,
  timestamps: baseOrder.timestamps,
  history: [
    {
      id: "h-1",
      fromStatus: null,
      toStatus: "PLACED",
      actor: "user",
      reason: null,
      createdAt: "2026-12-23T10:00:00.000Z",
    },
  ],
};

const mockApi = vi.hoisted(() => ({
  authApi: {
    register: vi.fn(),
    login: vi.fn(),
    me: vi.fn(),
    logout: vi.fn(),
  },
  profileApi: {
    get: vi.fn(),
    update: vi.fn(),
    replacePreferences: vi.fn(),
  },
  discoveryApi: {
    searchRestaurants: vi.fn(),
    getRestaurant: vi.fn(),
    getMenu: vi.fn(),
    searchDishes: vi.fn(),
  },
  cartApi: {
    get: vi.fn(),
    addItem: vi.fn(),
    updateQuantity: vi.fn(),
    removeItem: vi.fn(),
    clear: vi.fn(),
    validate: vi.fn(),
  },
  ordersApi: {
    preview: vi.fn(),
    place: vi.fn(),
    list: vi.fn(),
    getDetail: vi.fn(),
    track: vi.fn(),
    cancel: vi.fn(),
  },
  agentApi: {
    createConversation: vi.fn(),
    listConversations: vi.fn(),
    getConversation: vi.fn(),
    listMessages: vi.fn(),
    sendMessage: vi.fn(),
  },
  fetchApiHealth: vi.fn(),
}));

const mockSse = vi.hoisted(() => ({
  streamAgentMessage: vi.fn(),
  subscribeOrderEvents: vi.fn(() => ({ close: vi.fn() })),
}));

vi.mock("../src/lib/sse-client", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    ...mockSse,
  };
});

vi.mock("../src/services/api", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    ...mockApi,
  };
});

function renderAt(path: string) {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <RootLayout />,
        children: [
          { path: "login", element: <LoginPage /> },
          { path: "register", element: <RegisterPage /> },
          {
            element: <ProtectedRoute />,
            children: [
              { path: "chat", element: <ChatPage /> },
              { path: "cart", element: <CartPage /> },
              { path: "orders", element: <OrdersPage /> },
              { path: "orders/:orderId", element: <OrderDetailPage /> },
            ],
          },
        ],
      },
    ],
    { initialEntries: [path] },
  );

  return render(
    <AuthProvider>
      <CartProvider>
        <RouterProvider router={router} />
      </CartProvider>
    </AuthProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  Element.prototype.scrollIntoView = vi.fn();
  mockApi.authApi.me.mockResolvedValue(mockUser);
  mockApi.authApi.logout.mockResolvedValue(undefined);
  mockApi.cartApi.get.mockResolvedValue(emptyCart);
});

describe("Authentication and routing", () => {
  it("redirects unauthenticated users from protected routes to login", async () => {
    renderAt("/chat");
    expect(await screen.findByRole("heading", { name: /welcome back/i })).toBeInTheDocument();
  });

  it("validates empty login submission without calling API", async () => {
    renderAt("/login");
    fireEvent.click(screen.getByRole("button", { name: /log in/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /please enter both your email address and password/i,
    );
    expect(mockApi.authApi.login).not.toHaveBeenCalled();
  });

  it("logs in, stores session token, and navigates to chat", async () => {
    mockApi.authApi.login.mockResolvedValue({ token: "jwt-123", user: mockUser });
    mockApi.agentApi.listConversations.mockResolvedValue([]);
    const createdConv: AgentConversationStateView = {
      id: "conv-1",
      status: "ACTIVE",
      activeRestaurantSourceId: null,
      activeOrderId: null,
      context: {
        lastRestaurants: [],
        lastDishes: [],
        pendingConfirmation: null,
        pendingClarification: null,
        overrides: {},
      },
      createdAt: "2026-12-23T00:00:00.000Z",
      updatedAt: "2026-12-23T00:00:00.000Z",
    };
    mockApi.agentApi.createConversation.mockResolvedValue(createdConv);

    renderAt("/login");
    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: "aarav@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: "StrongPass123!" },
    });
    fireEvent.click(screen.getByRole("button", { name: /log in/i }));

    expect(await screen.findByRole("heading", { name: /twiggy genie/i })).toBeInTheDocument();
    expect(sessionStorage.getItem(AUTH_TOKEN_STORAGE_KEY)).toBe("jwt-123");
  });

  it("clears token on logout", async () => {
    sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, "jwt-123");
    mockApi.agentApi.listConversations.mockResolvedValue([]);
    mockApi.agentApi.createConversation.mockResolvedValue({
      id: "conv-1",
      status: "ACTIVE",
      activeRestaurantSourceId: null,
      activeOrderId: null,
      context: {
        lastRestaurants: [],
        lastDishes: [],
        pendingConfirmation: null,
        pendingClarification: null,
        overrides: {},
      },
      createdAt: "2026-12-23T00:00:00.000Z",
      updatedAt: "2026-12-23T00:00:00.000Z",
    });

    renderAt("/chat");
    const logoutBtn = await screen.findByRole("button", { name: /log out/i });
    fireEvent.click(logoutBtn);

    expect(await screen.findByRole("heading", { name: /welcome back/i })).toBeInTheDocument();
    expect(sessionStorage.getItem(AUTH_TOKEN_STORAGE_KEY)).toBeNull();
  });
});

describe("Chat workspace", () => {
  it("submits message, displays tool trace accordion, and blocks empty input", async () => {
    sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, "jwt-123");
    const convState: AgentConversationStateView = {
      id: "conv-1",
      status: "ACTIVE",
      activeRestaurantSourceId: "R001",
      activeOrderId: null,
      context: {
        lastRestaurants: [],
        lastDishes: [
          {
            sourceId: "D001",
            restaurantSourceId: "R001",
            name: "Paneer Tikka",
            price: 260,
            vegType: "veg",
            spiceLevel: 3,
            jainFriendly: false,
            allergens: ["dairy"],
          },
        ],
        pendingConfirmation: null,
        pendingClarification: null,
        overrides: {},
      },
      createdAt: "2026-12-23T00:00:00.000Z",
      updatedAt: "2026-12-23T00:00:00.000Z",
    };

    mockApi.agentApi.listConversations.mockResolvedValue([
      {
        id: "conv-1",
        status: "ACTIVE",
        activeRestaurantSourceId: null,
        activeOrderId: null,
        createdAt: "2026-12-23T00:00:00.000Z",
        updatedAt: "2026-12-23T00:00:00.000Z",
      },
    ]);
    mockApi.agentApi.getConversation.mockResolvedValue(convState);
    mockApi.agentApi.listMessages.mockResolvedValueOnce([]);
    const msgResp: AgentMessageResponse = {
      conversationId: "conv-1",
      status: "COMPLETED",
      reply: "I found Paneer Tikka under ₹300 at Spice Garden.",
      toolTrace: [
        {
          toolName: "search_restaurants",
          arguments: { city: "Bengaluru" },
          success: true,
          durationMs: 42,
          summary: "Found 8 matching restaurants",
        },
      ],
      context: convState.context,
    };
    mockSse.streamAgentMessage.mockImplementationOnce(async ({ onEvent }) => {
      onEvent({
        id: "e-1",
        version: "1.0",
        type: "assistant.completed",
        timestamp: "2026-12-23T00:00:02.000Z",
        payload: {
          conversationId: "conv-1",
          userMessageId: "m-1",
          assistantMessageId: "m-2",
          assistantResponse: msgResp.reply,
          status: "COMPLETED",
          intent: null,
          toolTrace: msgResp.toolTrace,
          pendingClarification: null,
          pendingConfirmation: null,
          metadata: {},
        },
      });
    });
    mockApi.agentApi.listMessages.mockResolvedValueOnce([
      {
        id: "m-1",
        conversationId: "conv-1",
        role: "user",
        content: "Find spicy veg food under 300",
        status: "COMPLETED",
        toolTrace: [],
        metadata: null,
        createdAt: "2026-12-23T00:00:01.000Z",
      },
      {
        id: "m-2",
        conversationId: "conv-1",
        role: "assistant",
        content: msgResp.reply,
        status: "COMPLETED",
        toolTrace: msgResp.toolTrace,
        metadata: null,
        createdAt: "2026-12-23T00:00:02.000Z",
      },
    ]);

    renderAt("/chat");
    const input = await screen.findByLabelText(/message twiggy genie/i);
    await waitFor(() => expect(input).not.toBeDisabled());

    const sendBtn = screen.getByRole("button", { name: /send message/i });
    expect(sendBtn).toBeDisabled();

    fireEvent.change(input, { target: { value: "Find spicy veg food under 300" } });
    fireEvent.click(sendBtn);

    expect(
      await screen.findByText(/i found paneer tikka under ₹300 at spice garden/i),
    ).toBeInTheDocument();
    const accordionToggle = screen.getByRole("button", { name: /1 mcp tool call/i });
    fireEvent.click(accordionToggle);
    const rowToggle = await screen.findByRole("button", { name: /search_restaurants/i });
    fireEvent.click(rowToggle);
    expect(await screen.findByText(/found 8 matching restaurants/i)).toBeInTheDocument();
    expect(screen.getByText(/"city": "Bengaluru"/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /paneer tikka/i })).toBeInTheDocument();
  });

  it("shows error alert when chat request fails and restores user input", async () => {
    sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, "jwt-123");
    mockApi.agentApi.listConversations.mockResolvedValue([
      {
        id: "conv-1",
        status: "ACTIVE",
        activeRestaurantSourceId: null,
        activeOrderId: null,
        createdAt: "2026-12-23T00:00:00.000Z",
        updatedAt: "2026-12-23T00:00:00.000Z",
      },
    ]);
    mockApi.agentApi.getConversation.mockResolvedValue({
      id: "conv-1",
      status: "ACTIVE",
      activeRestaurantSourceId: null,
      activeOrderId: null,
      context: {
        lastRestaurants: [],
        lastDishes: [],
        pendingConfirmation: null,
        pendingClarification: null,
        overrides: {},
      },
      createdAt: "2026-12-23T00:00:00.000Z",
      updatedAt: "2026-12-23T00:00:00.000Z",
    });
    mockApi.agentApi.listMessages.mockResolvedValue([]);
    mockSse.streamAgentMessage.mockRejectedValueOnce(new Error("AI provider unavailable"));

    renderAt("/chat");
    const input = await screen.findByLabelText(/message twiggy genie/i);
    await waitFor(() => expect(input).not.toBeDisabled());

    fireEvent.change(input, { target: { value: "Hello Genie" } });
    fireEvent.click(screen.getByRole("button", { name: /send message/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/ai provider unavailable/i);
    expect(input).toHaveValue("Hello Genie");
  });
});

describe("Cart and checkout confirmation security", () => {
  it("shows empty cart state with links to chat and discover", async () => {
    sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, "jwt-123");
    mockApi.cartApi.get.mockResolvedValue(emptyCart);

    renderAt("/cart");
    expect(await screen.findByRole("heading", { name: /your cart is empty/i })).toBeInTheDocument();
  });

  it("invalidates active preview when cart quantity changes", async () => {
    sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, "jwt-123");
    mockApi.cartApi.get.mockResolvedValue(filledCart);
    const updatedCart: CartView = {
      ...filledCart,
      items: [{ ...filledCart.items[0]!, quantity: 2, itemSubtotal: 520 }],
      totalQuantity: 2,
      subtotal: 520,
    };
    mockApi.cartApi.updateQuantity.mockResolvedValue(updatedCart);

    const previewResp: OrderPreviewResponse = {
      orderPreview: {
        restaurant: {
          id: "rest-uuid-1",
          sourceId: "R001",
          name: "Spice Garden",
          city: "Bengaluru",
          openHours: "09:00-23:00",
        },
        items: [
          {
            dishId: "dish-uuid-1",
            dishSourceId: "D001",
            dishName: "Paneer Tikka",
            quantity: 1,
            unitPrice: 260,
            subtotal: 260,
            allergens: ["dairy"],
          },
        ],
        subtotal: 260,
        deliveryFee: 40,
        total: 300,
        currency: "INR",
        highValueThreshold: 2000,
        requiresAdditionalConfirmation: false,
        budgetExceeded: false,
        amountOverBudget: 0,
      },
      confirmationId: "conf-token-secret-should-not-display",
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    };
    mockApi.ordersApi.preview.mockResolvedValue(previewResp);

    renderAt("/cart");
    const previewBtn = await screen.findByRole("button", { name: /preview order/i });
    fireEvent.click(previewBtn);

    expect(await screen.findByText(/preview verified by server/i)).toBeInTheDocument();
    expect(screen.queryByText(/conf-token-secret-should-not-display/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /increase quantity of paneer tikka/i }));
    await waitFor(() =>
      expect(screen.queryByText(/preview verified by server/i)).not.toBeInTheDocument(),
    );
  });

  it("blocks high-value order placement until explicit checkbox is checked", async () => {
    sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, "jwt-123");
    const bigCart: CartView = {
      ...filledCart,
      items: [{ ...filledCart.items[0]!, quantity: 10, itemSubtotal: 2600 }],
      totalQuantity: 10,
      subtotal: 2600,
    };
    mockApi.cartApi.get.mockResolvedValue(bigCart);
    const highValuePreview: OrderPreviewResponse = {
      orderPreview: {
        restaurant: {
          id: "rest-uuid-1",
          sourceId: "R001",
          name: "Spice Garden",
          city: "Bengaluru",
          openHours: "09:00-23:00",
        },
        items: [
          {
            dishId: "dish-uuid-1",
            dishSourceId: "D001",
            dishName: "Paneer Tikka",
            quantity: 10,
            unitPrice: 260,
            subtotal: 2600,
            allergens: ["dairy"],
          },
        ],
        subtotal: 2600,
        deliveryFee: 40,
        total: 2640,
        currency: "INR",
        highValueThreshold: 2000,
        requiresAdditionalConfirmation: true,
        budgetExceeded: true,
        amountOverBudget: 2140,
      },
      confirmationId: "conf-high-val",
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    };
    mockApi.ordersApi.preview.mockResolvedValue(highValuePreview);

    let resolvePlace: ((value: OrderView) => void) | undefined;
    mockApi.ordersApi.place.mockReturnValue(
      new Promise<OrderView>((resolve) => {
        resolvePlace = resolve;
      }),
    );
    mockApi.ordersApi.getDetail.mockResolvedValue({ ...baseOrder, total: 2640 });
    mockApi.ordersApi.track.mockResolvedValue({ ...baseTracking, total: 2640 });

    renderAt("/cart");
    fireEvent.click(await screen.findByRole("button", { name: /preview order/i }));

    const confirmBtn = await screen.findByRole("button", { name: /confirm & place order/i });
    expect(confirmBtn).toBeDisabled();

    const checkbox = screen.getByRole("checkbox");
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
    expect(confirmBtn).not.toBeDisabled();

    // Double click should issue only one backend place call.
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);
    expect(mockApi.ordersApi.place).toHaveBeenCalledTimes(1);
    expect(mockApi.ordersApi.place).toHaveBeenCalledWith("conf-high-val", true);

    resolvePlace?.({ ...baseOrder, total: 2640 });
    expect(await screen.findByText(/has been placed successfully/i)).toBeInTheDocument();
  });
});

describe("Orders history and tracking", () => {
  it("renders order history list and empty state", async () => {
    sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, "jwt-123");
    mockApi.ordersApi.list.mockResolvedValueOnce({
      success: true,
      data: [baseOrder],
      pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
    });

    renderAt("/orders");
    expect(await screen.findByText("Spice Garden")).toBeInTheDocument();
    expect(screen.getByText(/TG-20261223-0001/)).toBeInTheDocument();
    expect(screen.getByText("Placed")).toBeInTheDocument();
  });

  it("renders order lifecycle timeline and allows cancelling a PLACED order", async () => {
    sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, "jwt-123");
    mockApi.ordersApi.getDetail.mockResolvedValue(baseOrder);
    mockApi.ordersApi.track.mockResolvedValue(baseTracking);
    mockApi.ordersApi.cancel.mockResolvedValue({
      ...baseOrder,
      status: "CANCELLED",
      cancellationReason: "Changed my mind",
      timestamps: { ...baseOrder.timestamps, cancelledAt: "2026-12-23T10:05:00.000Z" },
    });

    renderAt("/orders/order-1");
    expect(await screen.findByText(/delivery progress/i)).toBeInTheDocument();
    expect(screen.getByText(/order placed/i)).toBeInTheDocument();
    expect(screen.getByText(/out for delivery/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^cancel order$/i }));
    fireEvent.change(screen.getByLabelText(/reason/i), {
      target: { value: "Changed my mind" },
    });
    fireEvent.click(screen.getByRole("button", { name: /confirm cancellation/i }));

    expect(await screen.findByText(/order cancelled/i)).toBeInTheDocument();
    expect(mockApi.ordersApi.cancel).toHaveBeenCalledWith("order-1", "Changed my mind");
  });

  it("displays friendly error state when tracking fails to load", async () => {
    sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, "jwt-123");
    mockApi.ordersApi.getDetail.mockRejectedValue(new Error("Order not found"));
    mockApi.ordersApi.track.mockRejectedValue(new Error("Order not found"));

    renderAt("/orders/missing-id");
    expect(await screen.findByRole("alert")).toHaveTextContent(/order not found/i);
  });

  it("refreshes status and hides cancel form when cancel fails because order advanced to PREPARING", async () => {
    sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, "jwt-123");
    mockApi.ordersApi.getDetail
      .mockResolvedValueOnce({ ...baseOrder, status: "ACCEPTED" })
      .mockResolvedValueOnce({ ...baseOrder, status: "PREPARING" });
    mockApi.ordersApi.track
      .mockResolvedValueOnce({ ...baseTracking, status: "ACCEPTED" })
      .mockResolvedValueOnce({ ...baseTracking, status: "PREPARING" });
    mockApi.ordersApi.cancel.mockRejectedValue(
      new Error('Orders in status "PREPARING" cannot be cancelled.'),
    );

    renderAt("/orders/order-1");
    fireEvent.click(await screen.findByRole("button", { name: /^cancel order$/i }));
    fireEvent.click(screen.getByRole("button", { name: /confirm cancellation/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /orders in status "preparing" cannot be cancelled/i,
    );
    await waitFor(() => expect(screen.queryByText(/cancel this order\?/i)).not.toBeInTheDocument());
    expect(screen.getByText("Preparing")).toBeInTheDocument();
  });
});
