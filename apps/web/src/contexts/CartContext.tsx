import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { CartView } from "@twiggy/shared-types";
import { parseErrorMessage } from "../lib/api-client";
import { cartApi } from "../services/api";
import { useAuth } from "./AuthContext";

interface CartContextValue {
  cart: CartView | null;
  isLoading: boolean;
  isMutating: boolean;
  error: string | null;
  refreshCart: () => Promise<CartView | null>;
  addItem: (dishId: string, quantity?: number) => Promise<CartView>;
  updateQuantity: (itemId: string, quantity: number) => Promise<CartView>;
  removeItem: (itemId: string) => Promise<CartView>;
  clearCart: () => Promise<CartView>;
  clearError: () => void;
}

const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useAuth();
  const [cart, setCart] = useState<CartView | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isMutating, setIsMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshCart = useCallback(async () => {
    if (!isAuthenticated) {
      setCart(null);
      return null;
    }
    setIsLoading(true);
    try {
      const next = await cartApi.get();
      setCart(next);
      setError(null);
      return next;
    } catch (err) {
      setError(parseErrorMessage(err, "Unable to load cart."));
      return null;
    } finally {
      setIsLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (isAuthenticated) {
      void refreshCart();
    } else {
      setCart(null);
      setError(null);
    }
  }, [isAuthenticated, refreshCart]);

  const addItem = useCallback(async (dishId: string, quantity = 1) => {
    setIsMutating(true);
    setError(null);
    try {
      const next = await cartApi.addItem(dishId, quantity);
      setCart(next);
      return next;
    } catch (err) {
      const msg = parseErrorMessage(err, "Could not add dish to cart.");
      setError(msg);
      throw err;
    } finally {
      setIsMutating(false);
    }
  }, []);

  const updateQuantity = useCallback(async (itemId: string, quantity: number) => {
    setIsMutating(true);
    setError(null);
    try {
      const next = await cartApi.updateQuantity(itemId, quantity);
      setCart(next);
      return next;
    } catch (err) {
      const msg = parseErrorMessage(err, "Could not update quantity.");
      setError(msg);
      throw err;
    } finally {
      setIsMutating(false);
    }
  }, []);

  const removeItem = useCallback(async (itemId: string) => {
    setIsMutating(true);
    setError(null);
    try {
      const next = await cartApi.removeItem(itemId);
      setCart(next);
      return next;
    } catch (err) {
      const msg = parseErrorMessage(err, "Could not remove item.");
      setError(msg);
      throw err;
    } finally {
      setIsMutating(false);
    }
  }, []);

  const clearCart = useCallback(async () => {
    setIsMutating(true);
    setError(null);
    try {
      const next = await cartApi.clear();
      setCart(next);
      return next;
    } catch (err) {
      const msg = parseErrorMessage(err, "Could not clear cart.");
      setError(msg);
      throw err;
    } finally {
      setIsMutating(false);
    }
  }, []);

  const value = useMemo<CartContextValue>(
    () => ({
      cart,
      isLoading,
      isMutating,
      error,
      refreshCart,
      addItem,
      updateQuantity,
      removeItem,
      clearCart,
      clearError: () => setError(null),
    }),
    [
      cart,
      isLoading,
      isMutating,
      error,
      refreshCart,
      addItem,
      updateQuantity,
      removeItem,
      clearCart,
    ],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) {
    throw new Error("useCart must be used within CartProvider");
  }
  return ctx;
}
