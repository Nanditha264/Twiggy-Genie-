import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, Circle, Radio, RefreshCw, WifiOff, XCircle } from "lucide-react";
import type {
  OrderStatus,
  OrderStreamEvent,
  OrderTrackingView,
  OrderView,
} from "@twiggy/shared-types";
import { parseErrorMessage } from "../lib/api-client";
import { subscribeOrderEvents, type OrderConnectionState } from "../lib/sse-client";
import { ordersApi } from "../services/api";
import { formatInr } from "../components/discovery/RecommendationCards";
import { Alert } from "../components/ui/Alert";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { ORDER_STATUS_META } from "./OrdersPage";

const LIFECYCLE_STEPS: { status: OrderStatus; label: string }[] = [
  { status: "PLACED", label: "Order placed" },
  { status: "ACCEPTED", label: "Accepted by restaurant" },
  { status: "PREPARING", label: "Preparing your food" },
  { status: "OUT_FOR_DELIVERY", label: "Out for delivery" },
  { status: "DELIVERED", label: "Delivered" },
];

const CANCELLABLE_STATUSES: ReadonlySet<OrderStatus> = new Set(["PLACED", "ACCEPTED"]);
const TERMINAL_STATUSES: ReadonlySet<OrderStatus> = new Set(["DELIVERED", "REJECTED", "CANCELLED"]);

function getStepTimestamp(order: OrderView, status: OrderStatus): string | null {
  switch (status) {
    case "PLACED":
      return order.timestamps.placedAt;
    case "ACCEPTED":
      return order.timestamps.acceptedAt;
    case "PREPARING":
      return order.timestamps.preparingAt;
    case "OUT_FOR_DELIVERY":
      return order.timestamps.outForDeliveryAt;
    case "DELIVERED":
      return order.timestamps.deliveredAt;
    default:
      return null;
  }
}

function ConnectionBadge({ state }: { state: OrderConnectionState }) {
  if (state === "live") {
    return (
      <Badge tone="success">
        <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" aria-hidden="true" />
        Live updates
      </Badge>
    );
  }
  if (state === "reconnecting" || state === "connecting") {
    return (
      <Badge tone="warn">
        <Radio className="h-3 w-3 animate-pulse" aria-hidden="true" />
        {state === "connecting" ? "Connecting..." : "Reconnecting..."}
      </Badge>
    );
  }
  if (state === "complete") {
    return <Badge tone="neutral">Updates complete</Badge>;
  }
  return (
    <Badge tone="danger">
      <WifiOff className="h-3 w-3" aria-hidden="true" />
      Disconnected
    </Badge>
  );
}

export function OrderDetailPage() {
  const { orderId } = useParams<{ orderId: string }>();
  const location = useLocation();
  const justPlaced = Boolean((location.state as { justPlaced?: boolean } | null)?.justPlaced);

  const [order, setOrder] = useState<OrderView | null>(null);
  const [tracking, setTracking] = useState<OrderTrackingView | null>(null);
  const [connectionState, setConnectionState] = useState<OrderConnectionState>("connecting");
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [showCancelForm, setShowCancelForm] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);

  const seenEventIdsRef = useRef<Set<string>>(new Set());

  const fetchOrder = useCallback(
    async (isManualRefresh = false) => {
      if (!orderId) return;
      if (isManualRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const [detail, track] = await Promise.all([
          ordersApi.getDetail(orderId),
          ordersApi.track(orderId),
        ]);
        setOrder(detail);
        setTracking(track);
        setLastUpdatedAt(detail.updatedAt);
        if (!CANCELLABLE_STATUSES.has(detail.status)) {
          setShowCancelForm(false);
          setCancelReason("");
        }
        if (TERMINAL_STATUSES.has(detail.status)) {
          setConnectionState("complete");
        }
      } catch (err) {
        setError(parseErrorMessage(err, "Unable to load order details."));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [orderId],
  );

  useEffect(() => {
    seenEventIdsRef.current.clear();
    void fetchOrder(false);
  }, [fetchOrder]);

  useEffect(() => {
    if (!orderId) return;

    const handleEvent = (ev: OrderStreamEvent) => {
      if (ev.payload.orderId !== orderId) {
        return;
      }
      if (seenEventIdsRef.current.has(ev.id)) {
        return;
      }
      seenEventIdsRef.current.add(ev.id);

      if (ev.type === "order.connected") {
        setOrder(ev.payload.order);
        setLastUpdatedAt(ev.payload.order.updatedAt);
        if (!CANCELLABLE_STATUSES.has(ev.payload.order.status)) {
          setShowCancelForm(false);
          setCancelReason("");
        }
      } else if (ev.type === "order.status_changed") {
        const { toStatus, fromStatus, actor, reason, updatedAt } = ev.payload;
        setLastUpdatedAt(updatedAt);
        if (!CANCELLABLE_STATUSES.has(toStatus)) {
          setShowCancelForm(false);
          setCancelReason("");
        }
        setOrder((prev) => {
          if (!prev) return prev;
          const nextTimestamps = { ...prev.timestamps };
          if (toStatus === "ACCEPTED") nextTimestamps.acceptedAt = updatedAt;
          if (toStatus === "PREPARING") nextTimestamps.preparingAt = updatedAt;
          if (toStatus === "OUT_FOR_DELIVERY") nextTimestamps.outForDeliveryAt = updatedAt;
          if (toStatus === "DELIVERED") nextTimestamps.deliveredAt = updatedAt;
          if (toStatus === "CANCELLED") nextTimestamps.cancelledAt = updatedAt;
          if (toStatus === "REJECTED") nextTimestamps.rejectedAt = updatedAt;
          return {
            ...prev,
            status: toStatus,
            updatedAt,
            timestamps: nextTimestamps,
            ...(toStatus === "CANCELLED" && reason ? { cancellationReason: reason } : {}),
            ...(toStatus === "REJECTED" && reason ? { rejectionReason: reason } : {}),
          };
        });
        setTracking((prev) => {
          if (!prev) return prev;
          const alreadyExists = prev.history.some(
            (h) => h.toStatus === toStatus && h.fromStatus === fromStatus,
          );
          return {
            ...prev,
            status: toStatus,
            history: alreadyExists
              ? prev.history
              : [
                  ...prev.history,
                  {
                    id: ev.id,
                    fromStatus,
                    toStatus,
                    actor,
                    reason,
                    createdAt: updatedAt,
                  },
                ],
          };
        });
      } else if (ev.type === "order.completed") {
        setConnectionState("complete");
      } else if (ev.type === "order.error") {
        setError(ev.payload.message);
      }
    };

    const subscription = subscribeOrderEvents({
      orderId,
      onEvent: handleEvent,
      onConnectionState: setConnectionState,
      onReconnect: () => {
        // Reconcile authoritative state against backend REST API after every reconnect.
        void fetchOrder(true);
      },
    });

    return () => {
      subscription.close();
    };
  }, [orderId, fetchOrder]);

  const handleCancel = async () => {
    if (!orderId || cancelling) return;
    setCancelling(true);
    setError(null);
    try {
      const updated = await ordersApi.cancel(orderId, cancelReason.trim() || undefined);
      setOrder(updated);
      setLastUpdatedAt(updated.updatedAt);
      setShowCancelForm(false);
      setCancelReason("");
      const updatedTrack = await ordersApi.track(orderId);
      setTracking(updatedTrack);
    } catch (err) {
      setError(parseErrorMessage(err, "Could not cancel order."));
      try {
        const [latestOrder, latestTrack] = await Promise.all([
          ordersApi.getDetail(orderId),
          ordersApi.track(orderId),
        ]);
        setOrder(latestOrder);
        setTracking(latestTrack);
        setLastUpdatedAt(latestOrder.updatedAt);
        if (!CANCELLABLE_STATUSES.has(latestOrder.status)) {
          setShowCancelForm(false);
          setCancelReason("");
        }
      } catch {
        // Keep the original cancellation error message visible if refresh fails.
      }
    } finally {
      setCancelling(false);
    }
  };

  if (loading && !order) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="rounded-3xl border border-stone-200 bg-white p-10 text-center text-sm text-ink-500">
          Loading order details...
        </div>
      </div>
    );
  }

  if (error && !order) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:px-8">
        <Link
          to="/orders"
          className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-ink-700 hover:text-ink-900"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to orders
        </Link>
        <Alert tone="error">{error}</Alert>
        <div className="mt-4">
          <Button variant="secondary" size="sm" onClick={() => void fetchOrder(true)}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Retry
          </Button>
        </div>
      </div>
    );
  }

  if (!order) return null;

  const meta = ORDER_STATUS_META[order.status];
  const isTerminalNegative = order.status === "CANCELLED" || order.status === "REJECTED";
  const currentStepIdx = LIFECYCLE_STEPS.findIndex((s) => s.status === order.status);
  const canCancel = CANCELLABLE_STATUSES.has(order.status);

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/orders"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-700 hover:text-ink-900"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to orders
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <ConnectionBadge state={connectionState} />
          <Button
            variant="secondary"
            size="sm"
            loading={refreshing}
            onClick={() => void fetchOrder(true)}
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh status
          </Button>
        </div>
      </div>

      {justPlaced && (
        <Alert tone="success" className="mb-5">
          Order <strong>{order.orderNumber}</strong> has been placed successfully. Live updates are
          connected below.
        </Alert>
      )}

      {error && (
        <Alert tone="error" className="mb-5">
          {error}
        </Alert>
      )}

      <div className="space-y-6">
        <section className="rounded-3xl border border-stone-200 bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-stone-100 pb-4">
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-ink-500">
                Order {order.orderNumber}
              </p>
              <h1 className="mt-0.5 font-display text-2xl font-bold text-ink-900">
                {order.restaurant.name}
              </h1>
              <p className="mt-0.5 text-xs text-ink-500">
                {order.restaurant.city} · Placed{" "}
                {new Date(order.timestamps.placedAt).toLocaleString()}
                {lastUpdatedAt
                  ? ` · Last updated ${new Date(lastUpdatedAt).toLocaleTimeString()}`
                  : ""}
              </p>
            </div>
            <Badge tone={meta.tone} className="px-3 py-1 text-sm">
              {meta.label}
            </Badge>
          </div>

          <div className="mt-6">
            <h2 className="text-sm font-semibold text-ink-900">Delivery progress</h2>
            {isTerminalNegative ? (
              <Alert tone="error" className="mt-3">
                <p className="flex items-center gap-1.5 font-semibold">
                  <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Order {order.status === "CANCELLED" ? "cancelled" : "rejected"}
                </p>
                {(order.cancellationReason || order.rejectionReason) && (
                  <p className="mt-1 text-xs">
                    Reason: {order.cancellationReason ?? order.rejectionReason}
                  </p>
                )}
              </Alert>
            ) : (
              <ol className="mt-4 space-y-3" aria-label="Order lifecycle timeline">
                {LIFECYCLE_STEPS.map((step, idx) => {
                  const ts = getStepTimestamp(order, step.status);
                  const reached = Boolean(ts) || (currentStepIdx >= 0 && idx <= currentStepIdx);
                  const isCurrent = step.status === order.status;
                  return (
                    <li key={step.status} className="flex items-start gap-3">
                      {reached ? (
                        <CheckCircle2
                          className={`mt-0.5 h-5 w-5 shrink-0 ${
                            isCurrent ? "text-brand-600" : "text-emerald-600"
                          }`}
                          aria-hidden="true"
                        />
                      ) : (
                        <Circle
                          className="mt-0.5 h-5 w-5 shrink-0 text-stone-300"
                          aria-hidden="true"
                        />
                      )}
                      <div className="flex flex-1 flex-wrap items-baseline justify-between gap-2">
                        <span
                          className={`text-sm ${
                            isCurrent
                              ? "font-semibold text-ink-900"
                              : reached
                                ? "font-medium text-ink-700"
                                : "text-ink-500"
                          }`}
                        >
                          {step.label}
                        </span>
                        {ts && (
                          <span className="text-xs text-ink-500">
                            {new Date(ts).toLocaleString()}
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>

          {canCancel && (
            <div className="mt-6 border-t border-stone-100 pt-4">
              {!showCancelForm ? (
                <Button variant="secondary" size="sm" onClick={() => setShowCancelForm(true)}>
                  Cancel order
                </Button>
              ) : (
                <div className="rounded-2xl border border-red-200 bg-red-50/60 p-4">
                  <p className="text-sm font-semibold text-red-900">Cancel this order?</p>
                  <p className="mt-0.5 text-xs text-red-800">
                    Orders can only be cancelled while in Placed or Accepted status.
                  </p>
                  <label
                    htmlFor="cancel-reason"
                    className="mt-3 block text-xs font-medium text-red-900"
                  >
                    Reason (optional)
                  </label>
                  <input
                    id="cancel-reason"
                    type="text"
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="Changed my mind"
                    maxLength={240}
                    className="mt-1 w-full rounded-xl border border-red-200 bg-white px-3 py-2 text-sm text-ink-900 focus:border-red-400 focus:outline-none"
                  />
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      variant="danger"
                      size="sm"
                      loading={cancelling}
                      onClick={() => void handleCancel()}
                    >
                      Confirm cancellation
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={cancelling}
                      onClick={() => {
                        setShowCancelForm(false);
                        setCancelReason("");
                      }}
                    >
                      Keep order
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        <section className="rounded-3xl border border-stone-200 bg-white p-6 shadow-xs">
          <h2 className="text-base font-semibold text-ink-900">Items ordered</h2>
          <ul className="mt-3 divide-y divide-stone-100">
            {order.items.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-4 py-3 text-sm">
                <div>
                  <p className="font-medium text-ink-900">{item.dishNameSnapshot}</p>
                  <p className="text-xs text-ink-500">
                    {item.quantity} × {formatInr(item.unitPrice)}
                  </p>
                </div>
                <span className="font-semibold text-ink-900">{formatInr(item.subtotal)}</span>
              </li>
            ))}
          </ul>

          <dl className="mt-4 space-y-1.5 border-t border-stone-100 pt-4 text-sm">
            <div className="flex justify-between text-ink-700">
              <dt>Subtotal</dt>
              <dd>{formatInr(order.subtotal)}</dd>
            </div>
            <div className="flex justify-between text-ink-700">
              <dt>Delivery fee</dt>
              <dd>{formatInr(order.deliveryFee)}</dd>
            </div>
            <div className="flex justify-between border-t border-stone-200 pt-2 text-base font-bold text-ink-900">
              <dt>Total ({order.currency})</dt>
              <dd>{formatInr(order.total)}</dd>
            </div>
          </dl>
        </section>

        {tracking && tracking.history.length > 0 && (
          <section className="rounded-3xl border border-stone-200 bg-white p-6 shadow-xs">
            <h2 className="text-base font-semibold text-ink-900">Status history</h2>
            <ul className="mt-3 space-y-2 text-xs">
              {tracking.history.map((entry) => (
                <li
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-100 bg-stone-50 px-3 py-2"
                >
                  <span className="font-medium text-ink-900">
                    {entry.fromStatus ? `${entry.fromStatus} → ${entry.toStatus}` : entry.toStatus}
                    {entry.reason ? ` — ${entry.reason}` : ""}
                  </span>
                  <span className="text-ink-500">{new Date(entry.createdAt).toLocaleString()}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
