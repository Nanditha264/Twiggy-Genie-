import { Link } from "react-router-dom";
import { Minus, Plus, ShoppingBag, Trash2 } from "lucide-react";
import { useCart } from "../../contexts/CartContext";
import { formatInr } from "../discovery/RecommendationCards";
import { Alert } from "../ui/Alert";
import { buttonClasses } from "../ui/Button";

export function CartPanel({ compact = false }: { compact?: boolean }) {
  const { cart, isLoading, isMutating, error, updateQuantity, removeItem, clearCart } = useCart();

  if (isLoading && !cart) {
    return (
      <div className="rounded-2xl border border-stone-200 bg-white p-5 text-sm text-ink-500">
        Loading your cart...
      </div>
    );
  }

  const items = cart?.items ?? [];
  const isEmpty = items.length === 0;

  return (
    <aside
      aria-label="Active cart"
      className="flex flex-col rounded-2xl border border-stone-200 bg-white p-4 shadow-xs"
    >
      <div className="flex items-center justify-between border-b border-stone-100 pb-3">
        <div className="flex items-center gap-2">
          <ShoppingBag className="h-4 w-4 text-brand-600" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-ink-900">Your Cart</h2>
        </div>
        {!isEmpty && (
          <button
            type="button"
            disabled={isMutating}
            onClick={() => void clearCart()}
            className="cursor-pointer text-xs font-medium text-ink-500 hover:text-red-600 disabled:opacity-50"
          >
            Clear
          </button>
        )}
      </div>

      {error && (
        <Alert tone="error" className="mt-3 text-xs">
          {error}
        </Alert>
      )}

      {isEmpty ? (
        <div className="py-8 text-center">
          <p className="text-sm font-medium text-ink-700">Your cart is empty</p>
          <p className="mt-1 text-xs text-ink-500">
            Ask Genie for recommendations or browse Discover to add dishes.
          </p>
        </div>
      ) : (
        <>
          {cart?.restaurant && (
            <p className="mt-3 text-xs font-medium text-ink-500">
              From <span className="text-ink-900">{cart.restaurant.name}</span>
              {!cart.restaurant.isOpen && (
                <span className="ml-1.5 font-semibold text-red-600">(Closed)</span>
              )}
            </p>
          )}

          <ul
            className={`mt-3 divide-y divide-stone-100 ${compact ? "max-h-72 overflow-y-auto" : ""}`}
          >
            {items.map((item) => (
              <li key={item.id} className="flex items-start justify-between gap-2 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink-900">{item.dishName}</p>
                  <p className="text-xs text-ink-500">
                    {formatInr(item.unitPrice)} each
                    {item.priceChanged && (
                      <span className="ml-1.5 font-medium text-amber-700">(price updated)</span>
                    )}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span className="text-xs font-semibold text-ink-900">
                    {formatInr(item.itemSubtotal)}
                  </span>
                  <div className="flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-1 py-0.5">
                    <button
                      type="button"
                      disabled={isMutating}
                      aria-label={`Decrease quantity of ${item.dishName}`}
                      onClick={() =>
                        void (item.quantity <= 1
                          ? removeItem(item.id)
                          : updateQuantity(item.id, item.quantity - 1))
                      }
                      className="cursor-pointer rounded p-0.5 text-ink-700 hover:bg-stone-200 disabled:opacity-40"
                    >
                      {item.quantity <= 1 ? (
                        <Trash2 className="h-3 w-3 text-red-600" />
                      ) : (
                        <Minus className="h-3 w-3" />
                      )}
                    </button>
                    <span className="min-w-5 text-center text-xs font-semibold text-ink-900">
                      {item.quantity}
                    </span>
                    <button
                      type="button"
                      disabled={isMutating}
                      aria-label={`Increase quantity of ${item.dishName}`}
                      onClick={() => void updateQuantity(item.id, item.quantity + 1)}
                      className="cursor-pointer rounded p-0.5 text-ink-700 hover:bg-stone-200 disabled:opacity-40"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>

          {cart?.warnings && cart.warnings.length > 0 && (
            <div className="mt-2 space-y-1.5">
              {cart.warnings.map((w, idx) => (
                <Alert key={`${w.code}-${idx}`} tone="warn" className="py-1.5 text-xs">
                  {w.message}
                </Alert>
              ))}
            </div>
          )}

          <div className="mt-4 space-y-1.5 border-t border-stone-100 pt-3 text-sm">
            <div className="flex justify-between font-semibold text-ink-900">
              <span>Subtotal</span>
              <span>{formatInr(cart?.subtotal ?? 0)}</span>
            </div>
            <p className="text-[11px] text-ink-500">
              Exact totals and confirmation are verified at checkout preview.
            </p>
          </div>

          <Link to="/cart" className={buttonClasses({ size: "md", className: "mt-3 w-full" })}>
            Review &amp; checkout
          </Link>
        </>
      )}
    </aside>
  );
}
