import { Prisma, type PrismaClient } from "@prisma/client";
import type { DietType, DishDetail, DishSummary, DishVegType } from "@twiggy/shared-types";
import { mapPrismaError } from "../../repositories/catalog.repository.js";
import { buildPrismaAllergenExclusionWhere } from "../../utils/allergens.js";
import { resolveAllowedVegTypes } from "../../utils/diet.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function buildEntityLookupWhere(
  identifier: string,
): { sourceId: string } | { OR: Array<{ sourceId: string } | { id: string }> } {
  if (UUID_REGEX.test(identifier)) {
    return { OR: [{ sourceId: identifier }, { id: identifier }] };
  }
  return { sourceId: identifier };
}

export interface RestaurantRowData {
  id: string;
  sourceId: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  latitude: number;
  longitude: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

export interface RestaurantDishStats {
  dishCount: number;
  avgPrepMinutes: number;
  minPrice: number | null;
}

export interface DishFilterCriteria {
  restaurantDbId?: string;
  city?: string;
  openOnly?: boolean;
  keyword?: string;
  diet?: DietType;
  vegType?: DishVegType;
  jainOnly?: boolean;
  prohibitedAllergens: string[];
  minPrice?: number;
  maxPrice?: number;
  spiceLevel?: number;
  minSpice?: number;
  maxSpice?: number;
}

export function buildDishWhereClause(criteria: DishFilterCriteria): Prisma.DishWhereInput | null {
  const allowed = resolveAllowedVegTypes(criteria.diet, criteria.vegType);
  if (allowed === null) {
    return null;
  }

  const andClauses: Prisma.DishWhereInput[] = [];

  if (criteria.restaurantDbId) {
    andClauses.push({ restaurantId: criteria.restaurantDbId });
  }

  if (criteria.city || criteria.openOnly) {
    andClauses.push({
      restaurant: {
        ...(criteria.city ? { city: { equals: criteria.city, mode: "insensitive" } } : {}),
        ...(criteria.openOnly ? { isOpen: true } : {}),
      },
    });
  }

  if (criteria.keyword) {
    andClauses.push({
      OR: [
        { name: { contains: criteria.keyword, mode: "insensitive" } },
        { restaurant: { name: { contains: criteria.keyword, mode: "insensitive" } } },
        { restaurant: { cuisine: { contains: criteria.keyword, mode: "insensitive" } } },
      ],
    });
  }

  if (allowed.vegTypes && allowed.vegTypes.length > 0) {
    andClauses.push({ vegType: { in: allowed.vegTypes } });
  }

  if (allowed.jainOnly || criteria.jainOnly) {
    andClauses.push({ jainFriendly: true, vegType: "veg" });
  }

  const allergenWhere = buildPrismaAllergenExclusionWhere(criteria.prohibitedAllergens);
  if (Object.keys(allergenWhere).length > 0) {
    andClauses.push(allergenWhere);
  }

  if (criteria.minPrice !== undefined || criteria.maxPrice !== undefined) {
    andClauses.push({
      price: {
        ...(criteria.minPrice !== undefined
          ? { gte: new Prisma.Decimal(criteria.minPrice.toFixed(2)) }
          : {}),
        ...(criteria.maxPrice !== undefined
          ? { lte: new Prisma.Decimal(criteria.maxPrice.toFixed(2)) }
          : {}),
      },
    });
  }

  if (criteria.spiceLevel !== undefined) {
    andClauses.push({ spiceLevel: criteria.spiceLevel });
  } else if (criteria.minSpice !== undefined || criteria.maxSpice !== undefined) {
    andClauses.push({
      spiceLevel: {
        ...(criteria.minSpice !== undefined ? { gte: criteria.minSpice } : {}),
        ...(criteria.maxSpice !== undefined ? { lte: criteria.maxSpice } : {}),
      },
    });
  }

  return andClauses.length > 0 ? { AND: andClauses } : {};
}

const restaurantSelect = {
  id: true,
  sourceId: true,
  name: true,
  city: true,
  cuisine: true,
  description: true,
  latitude: true,
  longitude: true,
  rating: true,
  openHours: true,
  isOpen: true,
  priceBand: true,
} satisfies Prisma.RestaurantSelect;

function mapRestaurantRow(
  row: Prisma.RestaurantGetPayload<{ select: typeof restaurantSelect }>,
): RestaurantRowData {
  return {
    id: row.id,
    sourceId: row.sourceId,
    name: row.name,
    city: row.city,
    cuisine: row.cuisine,
    description: row.description,
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    rating: Number(row.rating),
    openHours: row.openHours,
    isOpen: row.isOpen,
    priceBand: row.priceBand,
  };
}

const dishWithRestaurantSelect = {
  id: true,
  sourceId: true,
  restaurantId: true,
  name: true,
  vegType: true,
  jainFriendly: true,
  spiceLevel: true,
  price: true,
  prepMinutes: true,
  rating: true,
  restaurant: {
    select: {
      id: true,
      sourceId: true,
      name: true,
      city: true,
      cuisine: true,
      rating: true,
      priceBand: true,
      openHours: true,
      isOpen: true,
      latitude: true,
      longitude: true,
    },
  },
  allergens: {
    select: {
      allergen: {
        select: { name: true },
      },
    },
    orderBy: {
      allergen: { name: "asc" },
    },
  },
} satisfies Prisma.DishSelect;

type DishWithRestaurantRow = Prisma.DishGetPayload<{ select: typeof dishWithRestaurantSelect }>;

function mapDishSummary(row: DishWithRestaurantRow): DishSummary {
  return {
    id: row.id,
    sourceId: row.sourceId,
    restaurantId: row.restaurantId,
    restaurantSourceId: row.restaurant.sourceId,
    restaurantName: row.restaurant.name,
    restaurantCity: row.restaurant.city,
    restaurantIsOpen: row.restaurant.isOpen,
    name: row.name,
    vegType: row.vegType,
    jainFriendly: row.jainFriendly,
    spiceLevel: row.spiceLevel,
    price: Number(row.price),
    prepMinutes: row.prepMinutes,
    rating: Number(row.rating),
    allergens: row.allergens.map((link) => link.allergen.name),
  };
}

function mapDishDetail(row: DishWithRestaurantRow): DishDetail {
  return {
    ...mapDishSummary(row),
    restaurant: {
      id: row.restaurant.id,
      sourceId: row.restaurant.sourceId,
      name: row.restaurant.name,
      city: row.restaurant.city,
      cuisine: row.restaurant.cuisine,
      rating: Number(row.restaurant.rating),
      priceBand: row.restaurant.priceBand,
      openHours: row.restaurant.openHours,
      isOpen: row.restaurant.isOpen,
      latitude: Number(row.restaurant.latitude),
      longitude: Number(row.restaurant.longitude),
    },
  };
}

export class DiscoveryRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findRestaurants(params: {
    city?: string;
    cuisine?: string;
    keyword?: string;
    minRating?: number;
    maxRating?: number;
    maxRatingExclusive?: boolean;
    maxPriceBand?: number;
    isOpen?: boolean;
    dishFilterWhere?: Prisma.DishWhereInput;
    sortBy: "rating" | "priceBand" | "name" | "eta";
    sortOrder: "asc" | "desc";
  }): Promise<RestaurantRowData[]> {
    try {
      const andClauses: Prisma.RestaurantWhereInput[] = [];
      if (params.city) {
        andClauses.push({ city: { equals: params.city, mode: "insensitive" } });
      }
      if (params.cuisine) {
        andClauses.push({ cuisine: { equals: params.cuisine, mode: "insensitive" } });
      }
      if (params.keyword) {
        andClauses.push({
          OR: [
            { name: { contains: params.keyword, mode: "insensitive" } },
            { description: { contains: params.keyword, mode: "insensitive" } },
            { cuisine: { contains: params.keyword, mode: "insensitive" } },
          ],
        });
      }
      if (params.minRating !== undefined) {
        andClauses.push({ rating: { gte: new Prisma.Decimal(params.minRating.toFixed(1)) } });
      }
      if (params.maxRating !== undefined) {
        const decimalMax = new Prisma.Decimal(params.maxRating.toFixed(1));
        andClauses.push({
          rating: params.maxRatingExclusive ? { lt: decimalMax } : { lte: decimalMax },
        });
      }
      if (params.maxPriceBand !== undefined) {
        andClauses.push({ priceBand: { lte: params.maxPriceBand } });
      }
      if (params.isOpen !== undefined) {
        andClauses.push({ isOpen: params.isOpen });
      }
      if (params.dishFilterWhere) {
        andClauses.push({ dishes: { some: params.dishFilterWhere } });
      }

      const orderBy: Prisma.RestaurantOrderByWithRelationInput[] = [{ isOpen: "desc" }];
      if (params.sortBy === "rating") {
        orderBy.push({ rating: params.sortOrder });
      } else if (params.sortBy === "priceBand") {
        orderBy.push({ priceBand: params.sortOrder });
      } else if (params.sortBy === "name") {
        orderBy.push({ name: params.sortOrder });
      }
      orderBy.push({ sourceId: "asc" });

      const rows = await this.prisma.restaurant.findMany({
        where: andClauses.length > 0 ? { AND: andClauses } : {},
        select: restaurantSelect,
        orderBy,
      });

      return rows.map(mapRestaurantRow);
    } catch (error) {
      throw mapPrismaError(error, "searching restaurants");
    }
  }

  async findRestaurantById(identifier: string): Promise<RestaurantRowData | null> {
    try {
      const row = await this.prisma.restaurant.findFirst({
        where: buildEntityLookupWhere(identifier),
        select: restaurantSelect,
      });
      return row ? mapRestaurantRow(row) : null;
    } catch (error) {
      throw mapPrismaError(error, "loading restaurant detail");
    }
  }

  /**
   * Computes dish count, average preparation minutes, and minimum price per restaurant
   * using a single PostgreSQL GROUP BY query (no N+1 queries).
   */
  async aggregateDishStatsByRestaurant(
    restaurantDbIds: string[],
    dishWhere?: Prisma.DishWhereInput,
  ): Promise<Map<string, RestaurantDishStats>> {
    if (restaurantDbIds.length === 0) {
      return new Map();
    }
    try {
      const where: Prisma.DishWhereInput = dishWhere
        ? { AND: [{ restaurantId: { in: restaurantDbIds } }, dishWhere] }
        : { restaurantId: { in: restaurantDbIds } };

      const groups = await this.prisma.dish.groupBy({
        by: ["restaurantId"],
        where,
        _count: { _all: true },
        _avg: { prepMinutes: true },
        _min: { price: true },
      });

      const stats = new Map<string, RestaurantDishStats>();
      for (const group of groups) {
        stats.set(group.restaurantId, {
          dishCount: group._count._all,
          avgPrepMinutes: Math.round(group._avg.prepMinutes ?? 20),
          minPrice: group._min.price !== null ? Number(group._min.price) : null,
        });
      }
      return stats;
    } catch (error) {
      throw mapPrismaError(error, "aggregating restaurant dish stats");
    }
  }

  async findDishesPaginated(params: {
    where: Prisma.DishWhereInput;
    sortBy: "price" | "rating" | "prepMinutes" | "spiceLevel" | "name";
    sortOrder: "asc" | "desc";
    page: number;
    limit: number;
  }): Promise<{ items: DishSummary[]; total: number }> {
    try {
      const orderBy: Prisma.DishOrderByWithRelationInput[] = [
        { [params.sortBy]: params.sortOrder },
        { sourceId: "asc" },
      ];
      const skip = (params.page - 1) * params.limit;

      const [rows, total] = await Promise.all([
        this.prisma.dish.findMany({
          where: params.where,
          select: dishWithRestaurantSelect,
          orderBy,
          skip,
          take: params.limit,
        }),
        this.prisma.dish.count({ where: params.where }),
      ]);

      return {
        items: rows.map(mapDishSummary),
        total,
      };
    } catch (error) {
      throw mapPrismaError(error, "querying dishes");
    }
  }

  async findDishById(identifier: string): Promise<DishDetail | null> {
    try {
      const row = await this.prisma.dish.findFirst({
        where: buildEntityLookupWhere(identifier),
        select: dishWithRestaurantSelect,
      });
      return row ? mapDishDetail(row) : null;
    } catch (error) {
      throw mapPrismaError(error, "loading dish detail");
    }
  }
}
