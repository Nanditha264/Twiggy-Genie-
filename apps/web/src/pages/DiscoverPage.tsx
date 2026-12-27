import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, Search } from "lucide-react";
import type { DishSummary, RestaurantSummary } from "@twiggy/shared-types";
import { useAuth } from "../contexts/AuthContext";
import { useCart } from "../contexts/CartContext";
import { parseErrorMessage } from "../lib/api-client";
import { discoveryApi } from "../services/api";
import { CartPanel } from "../components/cart/CartPanel";
import { DishCard, RestaurantCard } from "../components/discovery/RecommendationCards";
import { Alert } from "../components/ui/Alert";
import { Button } from "../components/ui/Button";

export function DiscoverPage() {
  const { user } = useAuth();
  const { addItem } = useCart();

  const [keyword, setKeyword] = useState("");
  const [restaurants, setRestaurants] = useState<RestaurantSummary[]>([]);
  const [selectedRestId, setSelectedRestId] = useState<string | null>(null);
  const [menu, setMenu] = useState<DishSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadRestaurants = useCallback(
    async (searchText?: string) => {
      setLoading(true);
      setError(null);
      try {
        const res = await discoveryApi.searchRestaurants({
          city: user?.city,
          ...(searchText?.trim() ? { keyword: searchText.trim() } : {}),
          openOnly: false,
          limit: 20,
        });
        setRestaurants(res.data);
      } catch (err) {
        setError(parseErrorMessage(err, "Unable to load restaurants."));
      } finally {
        setLoading(false);
      }
    },
    [user?.city],
  );

  const openMenu = async (sourceId: string) => {
    setSelectedRestId(sourceId);
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await discoveryApi.getMenu(sourceId, { limit: 50 });
      setMenu(res.data);
    } catch (err) {
      setError(parseErrorMessage(err, "Unable to load restaurant menu."));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadRestaurants();
  }, [loadRestaurants]);

  const handleSearch = (e: FormEvent) => {
    e.preventDefault();
    setSelectedRestId(null);
    void loadRestaurants(keyword);
  };

  const handleAdd = async (dishSourceId: string) => {
    setAddingId(dishSourceId);
    setError(null);
    setNotice(null);
    try {
      await addItem(dishSourceId, 1);
      setNotice("Added to cart.");
    } catch (err) {
      setError(parseErrorMessage(err, "Could not add dish to cart."));
    } finally {
      setAddingId(null);
    }
  };

  const selectedRestaurant = restaurants.find((r) => r.sourceId === selectedRestId);

  return (
    <div className="mx-auto grid max-w-7xl gap-6 px-4 py-8 sm:px-6 lg:grid-cols-12 lg:px-8">
      <div className="lg:col-span-8">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-3xl font-bold text-ink-900">
              {selectedRestaurant
                ? selectedRestaurant.name
                : `Discover in ${user?.city ?? "your city"}`}
            </h1>
            <p className="mt-1 text-sm text-ink-500">
              Filtered automatically by your backend-stored dietary and allergen profile.
            </p>
          </div>
          {selectedRestId && (
            <Button variant="secondary" size="sm" onClick={() => setSelectedRestId(null)}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              All restaurants
            </Button>
          )}
        </div>

        {!selectedRestId && (
          <form onSubmit={handleSearch} className="mb-5 flex gap-2">
            <label htmlFor="discover-search" className="sr-only">
              Search restaurants
            </label>
            <input
              id="discover-search"
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="Search by restaurant name or cuisine..."
              className="flex-1 rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 focus:outline-none"
            />
            <Button type="submit" loading={loading}>
              <Search className="h-4 w-4" aria-hidden="true" />
              Search
            </Button>
          </form>
        )}

        {error && (
          <Alert tone="error" className="mb-4">
            {error}
          </Alert>
        )}
        {notice && (
          <Alert tone="success" className="mb-4">
            {notice}
          </Alert>
        )}

        {loading ? (
          <p className="py-12 text-center text-sm text-ink-500">Loading real catalog data...</p>
        ) : selectedRestId ? (
          menu.length === 0 ? (
            <Alert tone="info">
              No dishes at this restaurant match your dietary, allergen, and budget constraints.
            </Alert>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {menu.map((dish) => (
                <DishCard
                  key={dish.sourceId}
                  dish={dish}
                  adding={addingId === dish.sourceId}
                  onAdd={(id) => void handleAdd(id)}
                />
              ))}
            </div>
          )
        ) : restaurants.length === 0 ? (
          <Alert tone="info">No restaurants matched your search criteria.</Alert>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {restaurants.map((rest) => (
              <RestaurantCard
                key={rest.sourceId}
                restaurant={rest}
                onSelect={(id) => void openMenu(id)}
              />
            ))}
          </div>
        )}
      </div>

      <div className="lg:col-span-4">
        <div className="lg:sticky lg:top-22">
          <CartPanel compact />
        </div>
      </div>
    </div>
  );
}
