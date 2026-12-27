import type { PrismaClient } from "@prisma/client";
import type {
  DietType,
  DishDetail,
  DishSummary,
  PaginationMeta,
  RestaurantDetail,
  RestaurantSummary,
  UserProfile,
} from "@twiggy/shared-types";
import type {
  ListRestaurantsQuery,
  RestaurantMenuQuery,
  SearchDishesQuery,
  SearchRestaurantsQuery,
} from "@twiggy/validation";
import { NotFoundError } from "../../common/app-error.js";
import { UserRepository } from "../../repositories/user.repository.js";
import { assertKnownAllergens, mergeMandatoryAllergens } from "../../utils/allergens.js";
import { getStrictestDiet } from "../../utils/diet.js";
import { calculateDeliveryEta, resolveCityDefaultCoordinates } from "../../utils/eta.js";
import { buildDishWhereClause, DiscoveryRepository } from "./discovery.repository.js";

export interface PaginatedResult<T> {
  items: T[];
  pagination: PaginationMeta;
}

function buildPagination(page: number, limit: number, total: number): PaginationMeta {
  return {
    page,
    limit,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / limit),
  };
}

function resolveEffectiveMaxPrice(
  userDefaultBudget: number | null | undefined,
  queryMaxPrice: number | undefined,
  queryBudget: number | undefined,
): number | undefined {
  const candidates = [userDefaultBudget, queryMaxPrice, queryBudget].filter(
    (v): v is number => v !== undefined && v !== null && Number.isFinite(v),
  );
  if (candidates.length === 0) {
    return undefined;
  }
  return Math.min(...candidates);
}

export class DiscoveryService {
  private readonly discoveryRepository: DiscoveryRepository;
  private readonly userRepository: UserRepository;

  constructor(private readonly prisma: PrismaClient) {
    this.discoveryRepository = new DiscoveryRepository(prisma);
    this.userRepository = new UserRepository(prisma);
  }

  private async loadOptionalUser(userId: string | undefined): Promise<UserProfile | null> {
    if (!userId) {
      return null;
    }
    const profile = await this.userRepository.findProfileById(userId);
    if (!profile) {
      throw new NotFoundError("Authenticated user profile not found");
    }
    return profile;
  }

  async listRestaurants(
    query: ListRestaurantsQuery,
    userId?: string,
  ): Promise<PaginatedResult<RestaurantSummary>> {
    const user = await this.loadOptionalUser(userId);
    const city = query.city ?? user?.city;

    const rows = await this.discoveryRepository.findRestaurants({
      city,
      cuisine: query.cuisine,
      keyword: query.keyword,
      minRating: query.minRating,
      maxPriceBand: query.maxPriceBand,
      isOpen: query.isOpen,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
    });

    const statsByRest = await this.discoveryRepository.aggregateDishStatsByRestaurant(
      rows.map((r) => r.id),
    );

    const enriched: RestaurantSummary[] = rows.map((row) => {
      const stats = statsByRest.get(row.id);
      const avgPrepMinutes = stats?.avgPrepMinutes ?? 20;
      const destinationCoords = resolveCityDefaultCoordinates(row.city);
      const eta = calculateDeliveryEta({
        restaurantCoords: { latitude: row.latitude, longitude: row.longitude },
        destinationCoords,
        preparationMinutes: avgPrepMinutes,
        coordinateSource: "city_default",
      });
      return {
        ...row,
        avgPrepMinutes,
        eta,
      };
    });

    if (query.sortBy === "eta") {
      enriched.sort((a, b) => {
        if (a.isOpen !== b.isOpen) {
          return a.isOpen ? -1 : 1;
        }
        const diff = a.eta.totalEtaMinutes - b.eta.totalEtaMinutes;
        if (diff !== 0) {
          return query.sortOrder === "asc" ? diff : -diff;
        }
        return a.sourceId.localeCompare(b.sourceId);
      });
    }

    const total = enriched.length;
    const start = (query.page - 1) * query.limit;
    const items = enriched.slice(start, start + query.limit);

    return {
      items,
      pagination: buildPagination(query.page, query.limit, total),
    };
  }

  async searchRestaurants(
    query: SearchRestaurantsQuery,
    userId?: string,
  ): Promise<PaginatedResult<RestaurantSummary>> {
    const user = await this.loadOptionalUser(userId);
    const city = query.city ?? user?.city;

    const requestedAllergens = await assertKnownAllergens(this.prisma, query.allergens);
    const effectiveAllergens = mergeMandatoryAllergens(user?.allergens, requestedAllergens);
    const effectiveDiet: DietType | undefined = getStrictestDiet(user?.diet, query.diet);
    const effectiveMaxPrice = resolveEffectiveMaxPrice(
      user?.defaultBudget,
      query.maxPrice,
      query.budget,
    );

    const hasDishConstraint =
      effectiveDiet !== undefined ||
      effectiveAllergens.length > 0 ||
      query.minPrice !== undefined ||
      effectiveMaxPrice !== undefined ||
      query.minSpice !== undefined ||
      query.maxSpice !== undefined;

    const dishWhere = hasDishConstraint
      ? buildDishWhereClause({
          diet: effectiveDiet,
          prohibitedAllergens: effectiveAllergens,
          minPrice: query.minPrice,
          maxPrice: effectiveMaxPrice,
          minSpice: query.minSpice,
          maxSpice: query.maxSpice,
        })
      : undefined;

    if (dishWhere === null) {
      return {
        items: [],
        pagination: buildPagination(query.page, query.limit, 0),
      };
    }

    const rows = await this.discoveryRepository.findRestaurants({
      city,
      cuisine: query.cuisine,
      keyword: query.keyword,
      minRating: query.minRating,
      maxRating: query.maxRating,
      maxRatingExclusive: query.maxRatingExclusive,
      maxPriceBand: query.maxPriceBand,
      isOpen: query.openOnly ? true : undefined,
      dishFilterWhere: hasDishConstraint ? dishWhere : undefined,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
    });

    const statsByRest = await this.discoveryRepository.aggregateDishStatsByRestaurant(
      rows.map((r) => r.id),
      hasDishConstraint ? dishWhere : undefined,
    );

    let enriched: RestaurantSummary[] = rows.map((row) => {
      const stats = statsByRest.get(row.id);
      const avgPrepMinutes = stats?.avgPrepMinutes ?? 20;
      const destinationCoords = resolveCityDefaultCoordinates(row.city);
      const eta = calculateDeliveryEta({
        restaurantCoords: { latitude: row.latitude, longitude: row.longitude },
        destinationCoords,
        preparationMinutes: avgPrepMinutes,
        coordinateSource: "city_default",
      });
      return {
        ...row,
        avgPrepMinutes,
        eta,
        ...(hasDishConstraint
          ? {
              matchingDishCount: stats?.dishCount ?? 0,
              minMatchingDishPrice: stats?.minPrice ?? null,
            }
          : {}),
      };
    });

    if (query.maxEta !== undefined) {
      enriched = enriched.filter((r) => r.eta.totalEtaMinutes <= query.maxEta!);
    }

    if (query.sortBy === "eta") {
      enriched.sort((a, b) => {
        if (a.isOpen !== b.isOpen) {
          return a.isOpen ? -1 : 1;
        }
        const diff = a.eta.totalEtaMinutes - b.eta.totalEtaMinutes;
        if (diff !== 0) {
          return query.sortOrder === "asc" ? diff : -diff;
        }
        return a.sourceId.localeCompare(b.sourceId);
      });
    }

    const total = enriched.length;
    const start = (query.page - 1) * query.limit;
    const items = enriched.slice(start, start + query.limit);

    return {
      items,
      pagination: buildPagination(query.page, query.limit, total),
    };
  }

  async getRestaurantDetail(restaurantId: string): Promise<RestaurantDetail> {
    const row = await this.discoveryRepository.findRestaurantById(restaurantId);
    if (!row) {
      throw new NotFoundError(`Restaurant not found: ${restaurantId}`);
    }
    const statsByRest = await this.discoveryRepository.aggregateDishStatsByRestaurant([row.id]);
    const stats = statsByRest.get(row.id);
    const avgPrepMinutes = stats?.avgPrepMinutes ?? 20;
    const destinationCoords = resolveCityDefaultCoordinates(row.city);
    const eta = calculateDeliveryEta({
      restaurantCoords: { latitude: row.latitude, longitude: row.longitude },
      destinationCoords,
      preparationMinutes: avgPrepMinutes,
      coordinateSource: "city_default",
    });

    return {
      ...row,
      dishCount: stats?.dishCount ?? 0,
      avgPrepMinutes,
      eta,
    };
  }

  async getRestaurantMenu(
    restaurantId: string,
    query: RestaurantMenuQuery,
    userId?: string,
  ): Promise<PaginatedResult<DishSummary>> {
    const restaurant = await this.discoveryRepository.findRestaurantById(restaurantId);
    if (!restaurant) {
      throw new NotFoundError(`Restaurant not found: ${restaurantId}`);
    }

    const user = await this.loadOptionalUser(userId);
    const requestedAllergens = await assertKnownAllergens(this.prisma, query.allergens);
    const effectiveAllergens = mergeMandatoryAllergens(user?.allergens, requestedAllergens);
    const effectiveDiet = getStrictestDiet(user?.diet, query.diet);
    const effectiveMaxPrice = resolveEffectiveMaxPrice(
      user?.defaultBudget,
      query.maxPrice,
      query.budget,
    );

    const where = buildDishWhereClause({
      restaurantDbId: restaurant.id,
      keyword: query.keyword,
      diet: effectiveDiet,
      vegType: query.vegType,
      jainOnly: query.jainOnly,
      prohibitedAllergens: effectiveAllergens,
      minPrice: query.minPrice,
      maxPrice: effectiveMaxPrice,
      spiceLevel: query.spiceLevel,
      minSpice: query.minSpice,
      maxSpice: query.maxSpice,
    });

    if (where === null) {
      return {
        items: [],
        pagination: buildPagination(query.page, query.limit, 0),
      };
    }

    const { items, total } = await this.discoveryRepository.findDishesPaginated({
      where,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      page: query.page,
      limit: query.limit,
    });

    return {
      items,
      pagination: buildPagination(query.page, query.limit, total),
    };
  }

  async searchDishes(
    query: SearchDishesQuery,
    userId?: string,
  ): Promise<PaginatedResult<DishSummary>> {
    const user = await this.loadOptionalUser(userId);
    const requestedAllergens = await assertKnownAllergens(this.prisma, query.allergens);
    const effectiveAllergens = mergeMandatoryAllergens(user?.allergens, requestedAllergens);
    const effectiveDiet = getStrictestDiet(user?.diet, query.diet);
    const effectiveMaxPrice = resolveEffectiveMaxPrice(
      user?.defaultBudget,
      query.maxPrice,
      query.budget,
    );
    const city = query.city ?? (query.restaurantId ? undefined : user?.city);

    let restaurantDbId: string | undefined;
    if (query.restaurantId) {
      const rest = await this.discoveryRepository.findRestaurantById(query.restaurantId);
      if (!rest) {
        return {
          items: [],
          pagination: buildPagination(query.page, query.limit, 0),
        };
      }
      restaurantDbId = rest.id;
    }

    const where = buildDishWhereClause({
      restaurantDbId,
      city,
      openOnly: query.openOnly,
      keyword: query.keyword,
      diet: effectiveDiet,
      vegType: query.vegType,
      jainOnly: query.jainOnly,
      prohibitedAllergens: effectiveAllergens,
      minPrice: query.minPrice,
      maxPrice: effectiveMaxPrice,
      spiceLevel: query.spiceLevel,
      minSpice: query.minSpice,
      maxSpice: query.maxSpice,
    });

    if (where === null) {
      return {
        items: [],
        pagination: buildPagination(query.page, query.limit, 0),
      };
    }

    const { items, total } = await this.discoveryRepository.findDishesPaginated({
      where,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      page: query.page,
      limit: query.limit,
    });

    return {
      items,
      pagination: buildPagination(query.page, query.limit, total),
    };
  }

  async getDishDetail(dishId: string): Promise<DishDetail> {
    const dish = await this.discoveryRepository.findDishById(dishId);
    if (!dish) {
      throw new NotFoundError(`Dish not found: ${dishId}`);
    }
    const destinationCoords = resolveCityDefaultCoordinates(dish.restaurant.city);
    const eta = calculateDeliveryEta({
      restaurantCoords: {
        latitude: dish.restaurant.latitude,
        longitude: dish.restaurant.longitude,
      },
      destinationCoords,
      preparationMinutes: dish.prepMinutes,
      coordinateSource: "city_default",
    });

    return {
      ...dish,
      eta,
    };
  }
}
