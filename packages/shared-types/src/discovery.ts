import type { DietType, DishVegType, SupportedCity } from "./domain.js";

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ApiPaginatedResponse<T> {
  success: true;
  data: T[];
  pagination: PaginationMeta;
  requestId?: string;
}

export interface DeliveryEtaEstimate {
  preparationMinutes: number;
  travelMinutes: number;
  totalEtaMinutes: number;
  straightLineDistanceKm: number;
  roadDistanceKm: number;
  coordinateSource: "user" | "city_default";
  assumedSpeedKmh: number;
  roadDistanceMultiplier: number;
}

export interface RestaurantSummary {
  id: string;
  sourceId: string;
  name: string;
  city: SupportedCity | string;
  cuisine: string;
  description: string;
  latitude: number;
  longitude: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
  avgPrepMinutes: number;
  eta: DeliveryEtaEstimate;
  matchingDishCount?: number;
  minMatchingDishPrice?: number | null;
}

export type RestaurantDetail = RestaurantSummary & {
  dishCount: number;
};

export interface DishSummary {
  id: string;
  sourceId: string;
  restaurantId: string;
  restaurantSourceId: string;
  restaurantName: string;
  restaurantCity: string;
  restaurantIsOpen: boolean;
  name: string;
  vegType: DishVegType;
  jainFriendly: boolean;
  spiceLevel: number;
  price: number;
  prepMinutes: number;
  rating: number;
  allergens: string[];
}

export interface DishDetail extends DishSummary {
  restaurant: {
    id: string;
    sourceId: string;
    name: string;
    city: string;
    cuisine: string;
    rating: number;
    priceBand: number;
    openHours: string;
    isOpen: boolean;
    latitude: number;
    longitude: number;
  };
  eta?: DeliveryEtaEstimate;
}

export interface AppliedFiltersSummary {
  city: string;
  diet?: DietType;
  allergens: string[];
  maxPrice?: number;
  minPrice?: number;
  maxEta?: number;
  openOnly?: boolean;
}
