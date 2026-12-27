import { Prisma, type PrismaClient } from "@prisma/client";
import type { CartRestaurantView } from "@twiggy/shared-types";
import { buildEntityLookupWhere } from "../discovery/discovery.repository.js";
import type { DishEligibilityInput, HydratedCartItemInput } from "./cart.rules.js";

const cartWithDetailsInclude = {
  restaurant: {
    select: {
      id: true,
      sourceId: true,
      name: true,
      city: true,
      isOpen: true,
      openHours: true,
    },
  },
  items: {
    orderBy: { createdAt: "asc" as const },
    select: {
      id: true,
      dishId: true,
      quantity: true,
      unitPriceSnapshot: true,
      dish: {
        select: {
          id: true,
          sourceId: true,
          name: true,
          vegType: true,
          jainFriendly: true,
          spiceLevel: true,
          price: true,
          restaurantId: true,
          restaurant: {
            select: {
              id: true,
              sourceId: true,
              name: true,
              city: true,
              isOpen: true,
              openHours: true,
            },
          },
          allergens: {
            select: {
              allergen: { select: { name: true } },
            },
            orderBy: {
              allergen: { name: "asc" as const },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.CartInclude;

export type HydratedCartRecord = {
  id: string;
  userId: string;
  restaurantId: string | null;
  restaurant: CartRestaurantView | null;
  updatedAt: Date;
  items: Array<
    HydratedCartItemInput & {
      dish: DishEligibilityInput & {
        id: string;
        spiceLevel: number;
        restaurantId: string;
      };
    }
  >;
};

type RawHydratedCart = Prisma.CartGetPayload<{ include: typeof cartWithDetailsInclude }>;

export function mapHydratedCart(raw: RawHydratedCart): HydratedCartRecord {
  return {
    id: raw.id,
    userId: raw.userId,
    restaurantId: raw.restaurantId,
    restaurant: raw.restaurant ? { ...raw.restaurant } : null,
    updatedAt: raw.updatedAt,
    items: raw.items.map((item) => ({
      id: item.id,
      dishId: item.dishId,
      quantity: item.quantity,
      unitPriceSnapshot: item.unitPriceSnapshot,
      dish: {
        id: item.dish.id,
        sourceId: item.dish.sourceId,
        name: item.dish.name,
        vegType: item.dish.vegType,
        jainFriendly: item.dish.jainFriendly,
        spiceLevel: item.dish.spiceLevel,
        price: item.dish.price,
        restaurantId: item.dish.restaurantId,
        allergens: item.dish.allergens.map((link) => link.allergen.name),
        restaurant: {
          sourceId: item.dish.restaurant.sourceId,
          name: item.dish.restaurant.name,
          isOpen: item.dish.restaurant.isOpen,
        },
      },
    })),
  };
}

export interface DishForCartAdd extends DishEligibilityInput {
  id: string;
  restaurantId: string;
}

export class CartRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findActiveCart(
    userId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<HydratedCartRecord | null> {
    const raw = await tx.cart.findFirst({
      where: { userId, status: "ACTIVE" },
      include: cartWithDetailsInclude,
    });
    return raw ? mapHydratedCart(raw) : null;
  }

  async findDishForCart(
    dishIdentifier: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<DishForCartAdd | null> {
    const row = await tx.dish.findFirst({
      where: buildEntityLookupWhere(dishIdentifier),
      select: {
        id: true,
        sourceId: true,
        name: true,
        vegType: true,
        jainFriendly: true,
        price: true,
        restaurantId: true,
        restaurant: {
          select: {
            sourceId: true,
            name: true,
            isOpen: true,
          },
        },
        allergens: {
          select: {
            allergen: { select: { name: true } },
          },
          orderBy: {
            allergen: { name: "asc" },
          },
        },
      },
    });
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      sourceId: row.sourceId,
      name: row.name,
      vegType: row.vegType,
      jainFriendly: row.jainFriendly,
      price: row.price,
      restaurantId: row.restaurantId,
      allergens: row.allergens.map((link) => link.allergen.name),
      restaurant: {
        sourceId: row.restaurant.sourceId,
        name: row.restaurant.name,
        isOpen: row.restaurant.isOpen,
      },
    };
  }

  async getOrCreateActiveCart(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<{ id: string; restaurantId: string | null }> {
    const existing = await tx.cart.findFirst({
      where: { userId, status: "ACTIVE" },
      select: { id: true, restaurantId: true },
    });
    if (existing) {
      return existing;
    }
    return tx.cart.create({
      data: { userId, status: "ACTIVE" },
      select: { id: true, restaurantId: true },
    });
  }

  /**
   * Executes a cart mutation inside a Serializable PostgreSQL transaction
   * with bounded retries on serialization (P2034) and unique-race (P2002) errors.
   */
  async runSerializableTransaction<T>(
    operation: (tx: Prisma.TransactionClient) => Promise<T>,
    maxRetries = 4,
  ): Promise<T> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
      try {
        return await this.prisma.$transaction(operation, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          timeout: 15_000,
        });
      } catch (error) {
        lastError = error;
        const isRetryable =
          error instanceof Prisma.PrismaClientKnownRequestError &&
          (error.code === "P2034" || error.code === "P2002");
        if (!isRetryable || attempt === maxRetries) {
          throw error;
        }
      }
    }
    throw lastError;
  }
}
