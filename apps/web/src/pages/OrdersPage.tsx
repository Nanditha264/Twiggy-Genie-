import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, Package, RefreshCw, Sparkles } from "lucide-react";
import type { OrderStatus, OrderView } from "@twiggy/shared-types";
import { parseErrorMessage } from "../lib/api-client";
import { ordersApi } from "../services/api";
import { formatInr } from "../components/discovery/RecommendationCards";
import { Alert } from "../components/ui/Alert";
import { Badge } from "../components/ui/Badge";
import { Button, buttonClasses } from "../components/ui/Button";

export const ORDER_STATUS_META: Record<
  OrderStatus,
  { label: string; tone: "neutral" | "brand" | "success" | "warn" | "danger" }
> = {
  PLACED: { label: "Placed", tone: "brand" },
  ACCEPTED: { label: "Accepted", tone: "brand" },
  PREPARING: { label: "Preparing", tone: "warn" },
  OUT_FOR_DELIVERY: { label: "Out for delivery", tone: "warn" },
  DELIVERED: { label: "Delivered", tone: "success" },
  REJECTED: { label: "Rejected", tone: "danger" },
  CANCELLED: { label: "Cancelled", tone: "danger" },
};

export function OrdersPage() {
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOrders = useCallback(async (targetPage: number) => {
    setLoading(true);
    setError(null);
    try {
      const res = await ordersApi.list(targetPage, 20);
      setOrders(res.data);
      setPage(res.pagination.page);
      setTotalPages(Math.max(1, res.pagination.totalPages));
    } catch (err) {
      setError(parseErrorMessage(err, "Unable to load your orders."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOrders(page);
  }, [loadOrders, page]);

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-ink-900">Orders</h1>
          <p className="mt-1 text-sm text-ink-500">
            View order history and track real-time backend order statuses.
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          loading={loading}
          onClick={() => void loadOrders(page)}
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Refresh
        </Button>
      </div>

      {error && (
        <Alert tone="error" className="mb-5">
          {error}
        </Alert>
      )}

      {loading && orders.length === 0 ? (
        <div className="rounded-3xl border border-stone-200 bg-white p-10 text-center text-sm text-ink-500">
          Loading order history...
        </div>
      ) : orders.length === 0 && !error ? (
        <div className="rounded-3xl border border-stone-200 bg-white px-6 py-16 text-center shadow-xs">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">
            <Package className="h-6 w-6" aria-hidden="true" />
          </span>
          <h2 className="mt-4 text-lg font-semibold text-ink-900">No orders yet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-ink-500">
            Once you confirm and place an order, it will appear here with full lifecycle tracking.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link to="/chat" className={buttonClasses()}>
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              Order with Genie
            </Link>
            <Link to="/discover" className={buttonClasses({ variant: "secondary" })}>
              Browse restaurants
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {orders.map((order) => {
            const meta = ORDER_STATUS_META[order.status];
            const itemCount = order.items.reduce((sum, i) => sum + i.quantity, 0);
            return (
              <Link
                key={order.id}
                to={`/orders/${order.id}`}
                className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs transition-all hover:border-brand-300 hover:shadow-sm"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold text-ink-900">
                      {order.restaurant.name}
                    </h2>
                    <Badge tone={meta.tone}>{meta.label}</Badge>
                  </div>
                  <p className="mt-1 text-xs text-ink-500">
                    Order {order.orderNumber} · {order.restaurant.city} · {itemCount} item
                    {itemCount === 1 ? "" : "s"} ·{" "}
                    {new Date(order.timestamps.placedAt).toLocaleString()}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-base font-bold text-ink-900">{formatInr(order.total)}</span>
                  <ChevronRight className="h-4 w-4 text-ink-500" aria-hidden="true" />
                </div>
              </Link>
            );
          })}

          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-3 pt-4">
              <Button
                variant="secondary"
                size="sm"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </Button>
              <span className="text-xs font-medium text-ink-700">
                Page {page} of {totalPages}
              </span>
              <Button
                variant="secondary"
                size="sm"
                disabled={page >= totalPages || loading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
