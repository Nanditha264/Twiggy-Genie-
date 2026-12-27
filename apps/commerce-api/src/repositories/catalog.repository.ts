import { Prisma, type PrismaClient } from "@prisma/client";
import { AppError, NotFoundError } from "../common/app-error.js";

/**
 * Translates known Prisma errors into safe application errors
 * so raw database internals are never leaked to callers.
 */
export function mapPrismaError(error: unknown, context = "database operation"): AppError {
  if (error instanceof AppError) {
    return error;
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    switch (error.code) {
      case "P2002":
        return new AppError(409, "CONFLICT", `Duplicate record detected during ${context}`);
      case "P2003":
        return new AppError(
          400,
          "INVALID_REFERENCE",
          `Referenced record does not exist for ${context}`,
        );
      case "P2025":
        return new NotFoundError(`Record not found for ${context}`);
      default:
        return new AppError(500, "DATABASE_ERROR", `Database error during ${context}`);
    }
  }

  if (error instanceof Prisma.PrismaClientValidationError) {
    return new AppError(400, "DATABASE_VALIDATION_ERROR", `Invalid query during ${context}`);
  }

  return new AppError(500, "DATABASE_ERROR", `Unexpected database error during ${context}`);
}

export interface RestaurantRecord {
  id: string;
  sourceId: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  latitude: string;
  longitude: string;
  rating: string;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

export interface DishRecord {
  id: string;
  sourceId: string;
  restaurantId: string;
  restaurantSourceId: string;
  name: string;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  spiceLevel: number;
  price: string;
  prepMinutes: number;
  rating: string;
  allergens: string[];
}

/**
 * Phase 2 database access layer for catalog entities (restaurants and dishes).
 * Strictly separated from HTTP handlers; discovery endpoints belong to Phase 4.
 */
export class CatalogRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async countEntities(): Promise<{ restaurants: number; dishes: number; allergens: number }> {
    try {
      const [restaurants, dishes, allergens] = await Promise.all([
        this.prisma.restaurant.count(),
        this.prisma.dish.count(),
        this.prisma.allergen.count(),
      ]);
      return { restaurants, dishes, allergens };
    } catch (error) {
      throw mapPrismaError(error, "counting catalog entities");
    }
  }

  async findRestaurantBySourceId(sourceId: string): Promise<RestaurantRecord | null> {
    try {
      const row = await this.prisma.restaurant.findUnique({ where: { sourceId } });
      if (!row) {
        return null;
      }
      return {
        id: row.id,
        sourceId: row.sourceId,
        name: row.name,
        city: row.city,
        cuisine: row.cuisine,
        description: row.description,
        latitude: row.latitude.toString(),
        longitude: row.longitude.toString(),
        rating: row.rating.toString(),
        openHours: row.openHours,
        isOpen: row.isOpen,
        priceBand: row.priceBand,
      };
    } catch (error) {
      throw mapPrismaError(error, "loading restaurant by sourceId");
    }
  }

  async findDishBySourceId(sourceId: string): Promise<DishRecord | null> {
    try {
      const row = await this.prisma.dish.findUnique({
        where: { sourceId },
        include: {
          restaurant: { select: { sourceId: true } },
          allergens: {
            include: { allergen: { select: { name: true } } },
            orderBy: { allergen: { name: "asc" } },
          },
        },
      });
      if (!row) {
        return null;
      }
      return {
        id: row.id,
        sourceId: row.sourceId,
        restaurantId: row.restaurantId,
        restaurantSourceId: row.restaurant.sourceId,
        name: row.name,
        vegType: row.vegType,
        jainFriendly: row.jainFriendly,
        spiceLevel: row.spiceLevel,
        price: row.price.toString(),
        prepMinutes: row.prepMinutes,
        rating: row.rating.toString(),
        allergens: row.allergens.map((link) => link.allergen.name),
      };
    } catch (error) {
      throw mapPrismaError(error, "loading dish by sourceId");
    }
  }

  async findDishesByRestaurantSourceId(restaurantSourceId: string): Promise<DishRecord[]> {
    try {
      const restaurant = await this.prisma.restaurant.findUnique({
        where: { sourceId: restaurantSourceId },
        include: {
          dishes: {
            orderBy: { sourceId: "asc" },
            include: {
              allergens: {
                include: { allergen: { select: { name: true } } },
                orderBy: { allergen: { name: "asc" } },
              },
            },
          },
        },
      });
      if (!restaurant) {
        return [];
      }
      return restaurant.dishes.map((row) => ({
        id: row.id,
        sourceId: row.sourceId,
        restaurantId: row.restaurantId,
        restaurantSourceId: restaurant.sourceId,
        name: row.name,
        vegType: row.vegType,
        jainFriendly: row.jainFriendly,
        spiceLevel: row.spiceLevel,
        price: row.price.toString(),
        prepMinutes: row.prepMinutes,
        rating: row.rating.toString(),
        allergens: row.allergens.map((link) => link.allergen.name),
      }));
    } catch (error) {
      throw mapPrismaError(error, "loading dishes by restaurant sourceId");
    }
  }
}
