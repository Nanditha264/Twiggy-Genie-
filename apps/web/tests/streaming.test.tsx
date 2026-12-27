import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import type {
  ChatStreamEvent,
  OrderStreamEvent,
  OrderTrackingView,
  OrderView,
  UserProfile,
} from "@twiggy/shared-types";
import { AuthProvider } from "../src/contexts/AuthContext";
import { CartProvider } from "../src/contexts/CartContext";
import { ProtectedRoute } from "../src/components/layout/ProtectedRoute";
import { RootLayout } from "../src/layouts/RootLayout";
import { AUTH_TOKEN_STORAGE_KEY } from "../src/lib/api-client";
import { parseSseBuffer, type OrderConnectionState } from "../src/lib/sse-client";
import { ChatPage } from "../src/pages/ChatPage";
import { OrderDetailPage } from "../src/pages/OrderDetailPage";

const mockUser: UserProfile = {
  id: "user-1",
  name: "Phase12 User",
  email: "p12@example.com",
  city: "Bengaluru",
  diet: "veg",
  allergens: ["peanut"],
  defaultBudget: 500,
  createdAt: "2026-12-23T00:00:00.000Z",
  updatedAt: "2026-12-23T00:00:00.000Z",
};

const emptyCart = {
  id: "cart-1",
  status: "ACTIVE" as const,
  restaurant: null,
  items: [],
  itemCount: 0,
  totalQuantity: 0,
  subtotal: 0,
  budget: { defaultBudget: 500, subtotal: 0, exceeded: false, amountOverBudget: 0 },
  highValueThreshold: 2000,
  requiresAdditionalConfirmation: false,
  warnings: [],
  updatedAt: "2026-12-23T00:00:00.000Z",
};

const baseOrder: OrderView = {
  id: "ord-1",
  orderNumber: "TWG-20261223-P12",
  status: "PLACED",
  restaurant: { id: "r1", sourceId: "R001", name: "Spice Garden", city: "Bengaluru" },
  items: [
    {
      id: "oi-1",
      dishId: "d1",
      dishSourceIdSnapshot: "D001",
      dishNameSnapshot: "Masala Dosa",
      unitPrice: 180,
      quantity: 1,
      subtotal: 180,
    },
  ],
  subtotal: 180,
  deliveryFee: 0,
  total: 180,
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
  id: "ord-1",
  orderNumber: "TWG-20261223-P12",
  status: "PLACED",
  restaurant: baseOrder.restaurant,
  total: 180,
  currency: "INR",
  cancellationReason: null,
  rejectionReason: null,
  timestamps: baseOrder.timestamps,
  history: [
    {
      id: "h-1",
      fromStatus: null,
      toStatus: "PLACED",
      actor: "customer",
      reason: null,
      createdAt: "2026-12-23T10:00:00.000Z",
    },
  ],
};

const mockApi = vi.hoisted(() => ({
  authApi: { me: vi.fn(), login: vi.fn(), register: vi.fn(), logout: vi.fn() },
  cartApi: { get: vi.fn() },
  ordersApi: { getDetail: vi.fn(), track: vi.fn(), cancel: vi.fn() },
  agentApi: {
    listConversations: vi.fn(),
    getConversation: vi.fn(),
    listMessages: vi.fn(),
    createConversation: vi.fn(),
  },
}));

const mockSse = vi.hoisted(() => ({
  streamAgentMessage: vi.fn(),
  subscribeOrderEvents: vi.fn(),
}));

vi.mock("../src/services/api", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, ...mockApi };
});

vi.mock("../src/lib/sse-client", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, ...mockSse };
});

function renderAt(path: string) {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <RootLayout />,
        children: [
          {
            element: <ProtectedRoute />,
            children: [
              { path: "chat", element: <ChatPage /> },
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
  sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, "jwt-p12");
  mockApi.authApi.me.mockResolvedValue(mockUser);
  mockApi.cartApi.get.mockResolvedValue(emptyCart);
  mockSse.subscribeOrderEvents.mockReturnValue({ close: vi.fn() });
});

describe("SSE frame parser", () => {
  it("parses complete frames across chunk boundaries and ignores comments", () => {
    const first = parseSseBuffer(': keep-alive\n\nid: 1\nevent: assistant.delta\ndata: {"a":');
    expect(first.frames).toEqual([]);
    expect(first.remainder).toContain("assistant.delta");

    const second = parseSseBuffer(`${first.remainder}1}\n\n`);
    expect(second.frames).toEqual([{ id: "1", event: "assistant.delta", data: '{"a":1}' }]);
    expect(second.remainder).toBe("");
  });
});

describe("Phase 12 streaming chat UX", () => {
  it("renders live tool progress, incremental deltas, and supports Stop generation", async () => {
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

    let emitEvent!: (e: ChatStreamEvent) => void;
    let capturedSignal!: AbortSignal;
    let resolveStream!: () => void;

    mockSse.streamAgentMessage.mockImplementationOnce(
      ({ onEvent, signal }: { onEvent: (e: ChatStreamEvent) => void; signal: AbortSignal }) => {
        emitEvent = onEvent;
        capturedSignal = signal;
        return new Promise<void>((resolve) => {
          resolveStream = resolve;
        });
      },
    );

    renderAt("/chat");
    const input = await screen.findByLabelText(/message twiggy genie/i);
    await waitFor(() => expect(input).not.toBeDisabled());

    fireEvent.change(input, { target: { value: "Find spicy veg food" } });
    fireEvent.click(screen.getByRole("button", { name: /send message/i }));

    act(() => {
      emitEvent({
        id: "1",
        version: "1.0",
        type: "tool.started",
        timestamp: "2026-12-23T10:00:00.000Z",
        payload: {
          conversationId: "conv-1",
          callId: "c-1",
          toolName: "search_restaurants",
          label: "Searching restaurants",
          arguments: { city: "Bengaluru" },
        },
      });
    });
    expect(await screen.findByText(/searching restaurants/i)).toBeInTheDocument();

    act(() => {
      emitEvent({
        id: "2",
        version: "1.0",
        type: "assistant.delta",
        timestamp: "2026-12-23T10:00:01.000Z",
        payload: { conversationId: "conv-1", delta: "Checking top spots..." },
      });
    });
    await waitFor(() => expect(screen.getByText(/checking top spots/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /stop generation/i }));
    expect(capturedSignal.aborted).toBe(true);
    expect(await screen.findByText(/generation stopped/i)).toBeInTheDocument();

    act(() => resolveStream());
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /send message/i })).toBeInTheDocument(),
    );
  });
});

describe("Phase 12 live order tracking SSE", () => {
  it("updates status live, prevents duplicate transitions, shows connection state, and cleans up on unmount", async () => {
    mockApi.ordersApi.getDetail.mockResolvedValue(baseOrder);
    mockApi.ordersApi.track.mockResolvedValue(baseTracking);

    const closeSpy = vi.fn();
    let emitOrder!: (e: OrderStreamEvent) => void;
    let setConn!: (s: OrderConnectionState) => void;

    mockSse.subscribeOrderEvents.mockImplementationOnce(
      ({
        onEvent,
        onConnectionState,
      }: {
        onEvent: (e: OrderStreamEvent) => void;
        onConnectionState: (s: OrderConnectionState) => void;
      }) => {
        emitOrder = onEvent;
        setConn = onConnectionState;
        return { close: closeSpy };
      },
    );

    const view = renderAt("/orders/ord-1");
    expect(await screen.findByText("Spice Garden")).toBeInTheDocument();

    act(() => setConn("live"));
    expect(await screen.findByText(/live updates/i)).toBeInTheDocument();

    const acceptedEvent: OrderStreamEvent = {
      id: "ord-1:ACCEPTED:2026-12-23T10:01:00.000Z",
      version: "1.0",
      type: "order.status_changed",
      timestamp: "2026-12-23T10:01:00.000Z",
      payload: {
        orderId: "ord-1",
        orderNumber: "TWG-20261223-P12",
        fromStatus: "PLACED",
        toStatus: "ACCEPTED",
        actor: "restaurant",
        reason: "Auto-accepted",
        updatedAt: "2026-12-23T10:01:00.000Z",
      },
    };

    // Emit the same transition twice to verify duplicate protection
    act(() => {
      emitOrder(acceptedEvent);
      emitOrder(acceptedEvent);
    });

    expect(await screen.findByText("Accepted")).toBeInTheDocument();
    expect(screen.getAllByText(/PLACED → ACCEPTED/)).toHaveLength(1);

    act(() => setConn("reconnecting"));
    expect(await screen.findByText(/reconnecting/i)).toBeInTheDocument();

    view.unmount();
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });
});
