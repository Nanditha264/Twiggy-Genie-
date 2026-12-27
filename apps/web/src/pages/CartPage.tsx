import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { OrderPreviewResponse } from "@twiggy/shared-types";
import { useCart } from "../contexts/CartContext";
import { parseErrorMessage } from "../lib/api-client";
import { ordersApi } from "../services/api";
import { formatInr } from "../components/discovery/RecommendationCards";
import { Alert } from "../components/ui/Alert";
import { Badge } from "../components/ui/Badge";
import { Button, buttonClasses } from "../components/ui/Button";

export function CartPage() {
  const navigate = useNavigate();
  const {
    cart,
    isLoading,
    isMutating,
    error: cartError,
    refreshCart,
    updateQuantity,
    removeItem,
    clearCart,
  } = useCart();

  const [preview, setPreview] = useState<OrderPreviewResponse | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [highValueAck, setHighValueAck] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const placingRef = useRef(false);

  const items = cart?.items ?? [];
  const isEmpty = items.length === 0;
  const isRestaurantClosed = cart?.restaurant ? !cart.restaurant.isOpen : false;

  // Invalidate any stale checkout preview whenever the cart contents/totals change.
  const invalidatePreview = () => {
    setPreview(null);
    setHighValueAck(false);
    setActionError(null);
  };

  useEffect(() => {
    if (isEmpty && preview) {
      setPreview(null);
      setHighValueAck(false);
    }
  }, [isEmpty, preview]);

  const handleUpdateQty = async (itemId: string, nextQty: number) => {
    invalidatePreview();
    try {
      if (nextQty <= 0) {
        await removeItem(itemId);
      } else {
        await updateQuantity(itemId, nextQty);
      }
    } catch (err) {
      setActionError(parseErrorMessage(err, "Could not update cart item."));
    }
  };

  const handleRemove = async (itemId: string) => {
    invalidatePreview();
    try {
      await removeItem(itemId);
    } catch (err) {
      setActionError(parseErrorMessage(err, "Could not remove cart item."));
    }
  };

  const handleClear = async () => {
    invalidatePreview();
    try {
      await clearCart();
    } catch (err) {
      setActionError(parseErrorMessage(err, "Could not clear cart."));
    }
  };

  const handlePreview = async () => {
    if (previewing || placing || isEmpty) return;
    setPreviewing(true);
    setActionError(null);
    setHighValueAck(false);
    try {
      const result = await ordersApi.preview();
      setPreview(result);
    } catch (err) {
      setPreview(null);
      setActionError(parseErrorMessage(err, "Unable to generate order preview."));
    } finally {
      setPreviewing(false);
    }
  };

  const requiresHighValueAck = Boolean(preview?.orderPreview.requiresAdditionalConfirmation);
  const previewExpired = preview ? new Date(preview.expiresAt).getTime() <= Date.now() : false;

  const handlePlaceOrder = async () => {
    if (!preview || placingRef.current || placing) return;
    if (requiresHighValueAck && !highValueAck) {
      setActionError("Please acknowledge the high-value order total before placing your order.");
      return;
    }
    if (new Date(preview.expiresAt).getTime() <= Date.now()) {
      setPreview(null);
      setHighValueAck(false);
      setActionError("Your order preview has expired. Please generate a fresh preview.");
      return;
    }

    placingRef.current = true;
    setPlacing(true);
    setActionError(null);
    try {
      const order = await ordersApi.place(
        preview.confirmationId,
        requiresHighValueAck ? highValueAck : undefined,
      );
      setPreview(null);
      setHighValueAck(false);
      await refreshCart();
      navigate(`/orders/${order.id}`, { state: { justPlaced: true } });
    } catch (err) {
      setActionError(
        parseErrorMessage(
          err,
          "Could not place order. Your preview may have expired or your cart may have changed.",
        ),
      );
      // Clear preview so the user explicitly re-verifies before retrying.
      setPreview(null);
      setHighValueAck(false);
      await refreshCart();
    } finally {
      placingRef.current = false;
      setPlacing(false);
    }
  };

  if (isLoading && !cart) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="rounded-3xl border border-stone-200 bg-white p-10 text-center text-sm text-ink-500">
          Loading your cart...
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-ink-900">
            Cart &amp; Checkout
          </h1>
          <p className="mt-1 text-sm text-ink-500">
            All prices, diet checks, allergen checks, and confirmation tokens are verified by the
            backend.
          </p>
        </div>
        {!isEmpty && (
          <Button variant="ghost" size="sm" disabled={isMutating || placing} onClick={handleClear}>
            <Trash2 className="h-4 w-4 text-red-600" aria-hidden="true" />
            Clear cart
          </Button>
        )}
      </div>

      {(actionError || cartError) && (
        <Alert tone="error" className="mb-5">
          {actionError ?? cartError}
        </Alert>
      )}

      {isEmpty ? (
        <div className="rounded-3xl border border-stone-200 bg-white px-6 py-16 text-center shadow-xs">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">
            <ShoppingBag className="h-6 w-6" aria-hidden="true" />
          </span>
          <h2 className="mt-4 text-lg font-semibold text-ink-900">Your cart is empty</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-ink-500">
            Ask Twiggy Genie to build a meal matching your diet and budget, or explore restaurants
            in Discover.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link to="/chat" className={buttonClasses()}>
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              Ask Twiggy Genie
            </Link>
            <Link to="/discover" className={buttonClasses({ variant: "secondary" })}>
              Browse restaurants
            </Link>
          </div>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          <section className="space-y-4 lg:col-span-7" aria-label="Cart items">
            <div className="rounded-3xl border border-stone-200 bg-white p-5 shadow-xs">
              {cart?.restaurant && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-4">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-ink-500">
                      Restaurant
                    </p>
                    <h2 className="text-lg font-semibold text-ink-900">{cart.restaurant.name}</h2>
                    <p className="text-xs text-ink-500">{cart.restaurant.city}</p>
                  </div>
                  <Badge tone={cart.restaurant.isOpen ? "success" : "danger"}>
                    {cart.restaurant.isOpen ? "Open" : "Closed"}
                  </Badge>
                </div>
              )}

              {isRestaurantClosed && (
                <Alert tone="error" className="mt-4">
                  This restaurant is currently closed and cannot accept new orders. Clear your cart
                  or choose another restaurant.
                </Alert>
              )}

              <ul className="mt-2 divide-y divide-stone-100">
                {items.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-4 py-4"
                  >
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-semibold text-ink-900">{item.dishName}</h3>
                      <p className="mt-0.5 text-xs text-ink-500">
                        {formatInr(item.unitPrice)} each
                        {item.priceChanged && (
                          <span className="ml-2 font-medium text-amber-700">
                            Price updated from snapshot
                          </span>
                        )}
                      </p>
                      {item.allergens.length > 0 && (
                        <p className="mt-1 text-[11px] text-amber-800">
                          Contains: {item.allergens.map((a) => a.replace("_", " ")).join(", ")}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-4">
                      <div className="flex items-center gap-1 rounded-xl border border-stone-200 bg-stone-50 p-1">
                        <button
                          type="button"
                          disabled={isMutating || placing}
                          aria-label={`Decrease quantity of ${item.dishName}`}
                          onClick={() => void handleUpdateQty(item.id, item.quantity - 1)}
                          className="cursor-pointer rounded-lg p-1.5 text-ink-700 hover:bg-stone-200 disabled:opacity-40"
                        >
                          {item.quantity <= 1 ? (
                            <Trash2 className="h-3.5 w-3.5 text-red-600" aria-hidden="true" />
                          ) : (
                            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                        <span className="min-w-7 text-center text-sm font-semibold text-ink-900">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          disabled={isMutating || placing}
                          aria-label={`Increase quantity of ${item.dishName}`}
                          onClick={() => void handleUpdateQty(item.id, item.quantity + 1)}
                          className="cursor-pointer rounded-lg p-1.5 text-ink-700 hover:bg-stone-200 disabled:opacity-40"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>

                      <div className="w-24 text-right">
                        <p className="text-sm font-semibold text-ink-900">
                          {formatInr(item.itemSubtotal)}
                        </p>
                        <button
                          type="button"
                          disabled={isMutating || placing}
                          onClick={() => void handleRemove(item.id)}
                          className="cursor-pointer text-xs text-ink-500 hover:text-red-600 disabled:opacity-40"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>

              {cart?.warnings && cart.warnings.length > 0 && (
                <div className="mt-3 space-y-2 border-t border-stone-100 pt-3">
                  {cart.warnings.map((w, idx) => (
                    <Alert key={`${w.code}-${idx}`} tone="warn" className="text-xs">
                      {w.message}
                    </Alert>
                  ))}
                </div>
              )}

              <div className="mt-4 flex items-center justify-between border-t border-stone-100 pt-4 text-sm">
                <span className="font-medium text-ink-700">
                  Cart subtotal ({cart?.totalQuantity ?? 0} item
                  {cart?.totalQuantity === 1 ? "" : "s"})
                </span>
                <span className="text-lg font-bold text-ink-900">
                  {formatInr(cart?.subtotal ?? 0)}
                </span>
              </div>
            </div>
          </section>

          <section className="lg:col-span-5" aria-label="Order preview and confirmation">
            <div className="rounded-3xl border border-stone-200 bg-white p-5 shadow-xs lg:sticky lg:top-22">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-brand-600" aria-hidden="true" />
                <h2 className="text-base font-semibold text-ink-900">Secure Order Preview</h2>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-ink-500">
                Generating a preview locks an exact server-verified price breakdown and single-use
                confirmation token bound to your account and cart.
              </p>

              {!preview ? (
                <div className="mt-5 space-y-3">
                  <div className="rounded-2xl border border-stone-200/80 bg-stone-50 p-4 text-sm">
                    <div className="flex justify-between text-ink-700">
                      <span>Subtotal</span>
                      <span className="font-medium">{formatInr(cart?.subtotal ?? 0)}</span>
                    </div>
                    <p className="mt-2 text-xs text-ink-500">
                      Delivery fee and final total are calculated during preview.
                    </p>
                  </div>
                  <Button
                    size="lg"
                    className="w-full"
                    loading={previewing}
                    disabled={isMutating || isRestaurantClosed}
                    onClick={() => void handlePreview()}
                  >
                    Preview order
                  </Button>
                </div>
              ) : (
                <div className="mt-5 space-y-4">
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3 text-xs text-emerald-900">
                    <p className="flex items-center gap-1.5 font-semibold">
                      <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                      Preview verified by server
                    </p>
                    <p className="mt-1 flex items-center gap-1 text-emerald-800">
                      <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      Expires at {new Date(preview.expiresAt).toLocaleTimeString()}
                      {previewExpired && " (Expired — refresh preview)"}
                    </p>
                  </div>

                  <dl className="space-y-2 text-sm">
                    <div className="flex justify-between text-ink-700">
                      <dt>Subtotal</dt>
                      <dd>{formatInr(preview.orderPreview.subtotal)}</dd>
                    </div>
                    <div className="flex justify-between text-ink-700">
                      <dt>Delivery fee</dt>
                      <dd>{formatInr(preview.orderPreview.deliveryFee)}</dd>
                    </div>
                    <div className="flex justify-between border-t border-stone-200 pt-2 text-base font-bold text-ink-900">
                      <dt>Total ({preview.orderPreview.currency})</dt>
                      <dd>{formatInr(preview.orderPreview.total)}</dd>
                    </div>
                  </dl>

                  {preview.orderPreview.budgetExceeded && (
                    <Alert tone="warn" className="text-xs">
                      This order exceeds your profile budget by{" "}
                      <strong>{formatInr(preview.orderPreview.amountOverBudget)}</strong>.
                    </Alert>
                  )}

                  {requiresHighValueAck && (
                    <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5">
                      <p className="flex items-start gap-2 text-xs font-semibold text-amber-950">
                        <AlertTriangle
                          className="mt-0.5 h-4 w-4 shrink-0 text-amber-700"
                          aria-hidden="true"
                        />
                        High-value order confirmation required (over{" "}
                        {formatInr(preview.orderPreview.highValueThreshold)})
                      </p>
                      <label className="mt-2.5 flex cursor-pointer items-start gap-2 text-xs text-amber-900">
                        <input
                          type="checkbox"
                          checked={highValueAck}
                          onChange={(e) => setHighValueAck(e.target.checked)}
                          className="mt-0.5 h-4 w-4 rounded border-amber-400 text-brand-600 focus:ring-brand-500"
                        />
                        <span>
                          I confirm that I want to place this order for{" "}
                          <strong>{formatInr(preview.orderPreview.total)}</strong>.
                        </span>
                      </label>
                    </div>
                  )}

                  <div className="flex flex-col gap-2">
                    <Button
                      size="lg"
                      className="w-full"
                      loading={placing}
                      disabled={
                        placing || previewExpired || (requiresHighValueAck && !highValueAck)
                      }
                      onClick={() => void handlePlaceOrder()}
                    >
                      Confirm &amp; place order
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      className="w-full"
                      disabled={placing || previewing}
                      onClick={() => void handlePreview()}
                    >
                      Refresh preview
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
