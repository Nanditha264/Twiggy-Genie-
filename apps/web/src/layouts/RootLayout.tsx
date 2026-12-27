import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Compass,
  LogOut,
  Menu,
  Package,
  ShoppingBag,
  Sparkles,
  User,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { useAuth } from "../contexts/AuthContext";
import { useCart } from "../contexts/CartContext";
import { Button } from "../components/ui/Button";

export function RootLayout() {
  const { isAuthenticated, user, logout } = useAuth();
  const { cart } = useCart();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0 });
  }, [pathname]);

  const itemCount = cart?.totalQuantity ?? 0;

  const handleLogout = async () => {
    await logout();
    setMobileMenuOpen(false);
    navigate("/login");
  };

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
      isActive ? "bg-brand-50 text-brand-700" : "text-ink-700 hover:bg-stone-100 hover:text-ink-900"
    }`;

  return (
    <div className="flex min-h-screen flex-col bg-surface text-ink-900">
      <header className="sticky top-0 z-40 border-b border-stone-200/80 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link
            to={isAuthenticated ? "/chat" : "/"}
            className="flex items-center gap-2.5 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none rounded-lg"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 text-white shadow-xs">
              <UtensilsCrossed className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="flex flex-col leading-tight">
              <span className="font-display text-lg font-bold tracking-tight text-ink-900">
                Twiggy Genie
              </span>
              <span className="text-[11px] font-medium text-ink-500">AI Food Ordering</span>
            </span>
          </Link>

          <nav className="hidden items-center gap-1 md:flex" aria-label="Main navigation">
            {isAuthenticated ? (
              <>
                <NavLink to="/chat" className={navLinkClass}>
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  Genie Chat
                </NavLink>
                <NavLink to="/discover" className={navLinkClass}>
                  <Compass className="h-4 w-4" aria-hidden="true" />
                  Discover
                </NavLink>
                <NavLink to="/orders" className={navLinkClass}>
                  <Package className="h-4 w-4" aria-hidden="true" />
                  Orders
                </NavLink>
                <NavLink to="/profile" className={navLinkClass}>
                  <User className="h-4 w-4" aria-hidden="true" />
                  {user?.name.split(" ")[0] ?? "Profile"}
                </NavLink>
                <NavLink
                  to="/cart"
                  className={({ isActive }) =>
                    `ml-1 inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-sm font-semibold transition-colors ${
                      isActive
                        ? "border-brand-600 bg-brand-600 text-white"
                        : "border-stone-200 bg-white text-ink-900 hover:border-brand-300 hover:bg-brand-50"
                    }`
                  }
                >
                  <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                  <span>Cart</span>
                  {itemCount > 0 && (
                    <span className="ml-0.5 inline-flex min-w-5 items-center justify-center rounded-full bg-brand-600 px-1.5 text-xs font-bold text-white">
                      {itemCount}
                    </span>
                  )}
                </NavLink>
                <Button variant="ghost" size="sm" onClick={handleLogout} aria-label="Log out">
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  <span className="sr-only lg:not-sr-only">Log out</span>
                </Button>
              </>
            ) : (
              <>
                <NavLink to="/login" className={navLinkClass}>
                  Log in
                </NavLink>
                <Link
                  to="/register"
                  className="ml-1 inline-flex items-center rounded-xl bg-brand-600 px-4 py-2 text-sm font-medium text-white shadow-xs transition-colors hover:bg-brand-700"
                >
                  Get started
                </Link>
              </>
            )}
          </nav>

          <div className="flex items-center gap-2 md:hidden">
            {isAuthenticated && (
              <Link
                to="/cart"
                className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-sm font-semibold text-ink-900"
                aria-label={`Cart with ${itemCount} items`}
              >
                <ShoppingBag className="h-4 w-4 text-brand-600" aria-hidden="true" />
                <span>{itemCount}</span>
              </Link>
            )}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-stone-200 bg-white text-ink-700"
              aria-label="Toggle navigation menu"
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <nav
            className="border-t border-stone-200 bg-white px-4 py-3 md:hidden"
            aria-label="Mobile navigation"
          >
            <div className="flex flex-col gap-1">
              {isAuthenticated ? (
                <>
                  <NavLink
                    to="/chat"
                    className={navLinkClass}
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    <Sparkles className="h-4 w-4" /> Genie Chat
                  </NavLink>
                  <NavLink
                    to="/discover"
                    className={navLinkClass}
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    <Compass className="h-4 w-4" /> Discover
                  </NavLink>
                  <NavLink
                    to="/cart"
                    className={navLinkClass}
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    <ShoppingBag className="h-4 w-4" /> Cart ({itemCount})
                  </NavLink>
                  <NavLink
                    to="/orders"
                    className={navLinkClass}
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    <Package className="h-4 w-4" /> Orders
                  </NavLink>
                  <NavLink
                    to="/profile"
                    className={navLinkClass}
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    <User className="h-4 w-4" /> Profile & Preferences
                  </NavLink>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="mt-1 inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-left text-sm font-medium text-red-700 hover:bg-red-50"
                  >
                    <LogOut className="h-4 w-4" /> Log out
                  </button>
                </>
              ) : (
                <>
                  <NavLink
                    to="/login"
                    className={navLinkClass}
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    Log in
                  </NavLink>
                  <NavLink
                    to="/register"
                    className={navLinkClass}
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    Create account
                  </NavLink>
                </>
              )}
            </div>
          </nav>
        )}
      </header>

      <main className="flex-1">
        <Outlet />
      </main>

      <footer className="border-t border-stone-200/80 bg-white py-5">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-2 px-4 text-xs text-ink-500 sm:flex-row sm:px-6 lg:px-8">
          <p>Twiggy Genie — Deterministic Commerce API &amp; AI-Assisted Food Ordering.</p>
          <p>Diet, allergen, pricing, and order confirmations are verified server-side.</p>
        </div>
      </footer>
    </div>
  );
}
