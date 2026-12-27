import { Clock, Flame, Leaf, Plus, Star, Utensils } from "lucide-react";
import type {
  AgentDishRef,
  AgentRestaurantRef,
  DishSummary,
  RestaurantSummary,
} from "@twiggy/shared-types";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";

type RestaurantCardData = RestaurantSummary | AgentRestaurantRef;
type DishCardData = DishSummary | AgentDishRef;

export function formatInr(amount: number): string {
  return `₹${amount.toFixed(2)}`;
}

export function RestaurantCard({
  restaurant,
  onSelect,
}: {
  restaurant: RestaurantCardData;
  onSelect?: (sourceId: string) => void;
}) {
  const etaMinutes = "eta" in restaurant ? restaurant.eta?.totalEtaMinutes : restaurant.etaMinutes;
  const priceBand = "priceBand" in restaurant ? restaurant.priceBand : undefined;
  const description = "description" in restaurant ? restaurant.description : undefined;

  return (
    <article className="flex flex-col justify-between rounded-2xl border border-stone-200 bg-white p-4 shadow-xs transition-shadow hover:shadow-sm">
      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-ink-900">{restaurant.name}</h3>
            <p className="mt-0.5 text-xs text-ink-500">
              {restaurant.cuisine} · {restaurant.city}
            </p>
          </div>
          <Badge tone={restaurant.isOpen ? "success" : "danger"} className="shrink-0">
            {restaurant.isOpen ? "Open" : "Closed"}
          </Badge>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-3 text-xs text-ink-700">
          <span className="inline-flex items-center gap-1 font-medium">
            <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" aria-hidden="true" />
            {restaurant.rating.toFixed(1)}
          </span>
          {etaMinutes !== undefined && (
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5 text-ink-500" aria-hidden="true" />~{etaMinutes} min
            </span>
          )}
          {priceBand !== undefined && (
            <span className="font-medium text-ink-500">{"₹".repeat(priceBand)}</span>
          )}
        </div>

        {description && (
          <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-ink-500">{description}</p>
        )}
      </div>

      {onSelect && (
        <div className="mt-3 pt-2 border-t border-stone-100">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onSelect(restaurant.sourceId)}
            className="w-full"
          >
            <Utensils className="h-3.5 w-3.5" aria-hidden="true" />
            View menu
          </Button>
        </div>
      )}
    </article>
  );
}

export function DishCard({
  dish,
  onAdd,
  adding = false,
}: {
  dish: DishCardData;
  onAdd?: (sourceId: string) => void;
  adding?: boolean;
}) {
  const restaurantName = "restaurantName" in dish ? dish.restaurantName : undefined;
  const isClosed = "restaurantIsOpen" in dish ? !dish.restaurantIsOpen : false;
  const vegTone = dish.vegType === "veg" ? "veg" : dish.vegType === "egg" ? "egg" : "nonveg";

  return (
    <article className="flex flex-col justify-between rounded-2xl border border-stone-200 bg-white p-4 shadow-xs transition-shadow hover:shadow-sm">
      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold leading-snug text-ink-900">{dish.name}</h3>
            {restaurantName && <p className="mt-0.5 text-xs text-ink-500">{restaurantName}</p>}
          </div>
          <span className="shrink-0 text-sm font-bold text-ink-900">{formatInr(dish.price)}</span>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <Badge tone={vegTone}>{dish.vegType}</Badge>
          {dish.jainFriendly && (
            <Badge tone="jain">
              <Leaf className="h-3 w-3" aria-hidden="true" />
              Jain
            </Badge>
          )}
          <Badge tone="neutral">
            <Flame className="h-3 w-3 text-brand-500" aria-hidden="true" />
            Spice {dish.spiceLevel}/5
          </Badge>
          {isClosed && <Badge tone="danger">Closed</Badge>}
        </div>

        {dish.allergens.length > 0 && (
          <p className="mt-2 text-[11px] text-amber-800">
            Contains: {dish.allergens.map((a) => a.replace("_", " ")).join(", ")}
          </p>
        )}
      </div>

      {onAdd && (
        <div className="mt-3 pt-2 border-t border-stone-100">
          <Button
            size="sm"
            loading={adding}
            disabled={isClosed || adding}
            onClick={() => onAdd(dish.sourceId)}
            className="w-full"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {isClosed ? "Restaurant closed" : "Add to cart"}
          </Button>
        </div>
      )}
    </article>
  );
}
