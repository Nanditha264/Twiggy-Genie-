import { Prisma, type PrismaClient } from "@prisma/client";
import type { DietType, UserProfile } from "@twiggy/shared-types";
import { ConflictError, NotFoundError, ValidationError } from "../common/app-error.js";
import { mapPrismaError } from "./catalog.repository.js";

const userProfileSelect = {
  id: true,
  name: true,
  email: true,
  city: true,
  diet: true,
  defaultBudget: true,
  createdAt: true,
  updatedAt: true,
  allergens: {
    select: {
      allergen: {
        select: {
          name: true,
        },
      },
    },
    orderBy: {
      allergen: {
        name: "asc",
      },
    },
  },
} satisfies Prisma.UserSelect;

type UserProfileRow = Prisma.UserGetPayload<{ select: typeof userProfileSelect }>;

function toUserProfile(row: UserProfileRow): UserProfile {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    city: row.city,
    diet: row.diet,
    allergens: row.allergens.map((entry) => entry.allergen.name),
    defaultBudget: row.defaultBudget !== null ? Number(row.defaultBudget) : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export interface CreateUserInput {
  name: string;
  email: string;
  passwordHash: string;
  city: string;
  diet: DietType;
  allergens: string[];
  defaultBudget?: number | null;
  isEvaluationUser?: boolean;
}

export interface UpdateUserProfileInput {
  name?: string;
  city?: string;
  diet?: DietType;
  defaultBudget?: number | null;
  allergens?: string[];
}

export interface UserAuthCredentialsRecord {
  id: string;
  passwordHash: string;
  profile: UserProfile;
}

/**
 * Resolves normalized allergen names against existing Phase 2 `allergens` master records.
 * Rejects unknown allergen identifiers without creating duplicate master rows.
 */
async function resolveAllergenIds(
  tx: Prisma.TransactionClient,
  names: string[],
): Promise<string[]> {
  const uniqueNames = [...new Set(names)];
  if (uniqueNames.length === 0) {
    return [];
  }

  const found = await tx.allergen.findMany({
    where: { name: { in: uniqueNames } },
    select: { id: true, name: true },
  });

  const foundNames = new Set(found.map((a) => a.name));
  const unknown = uniqueNames.filter((name) => !foundNames.has(name));
  if (unknown.length > 0) {
    throw new ValidationError(`Unknown allergen(s): ${unknown.join(", ")}`, {
      unknownAllergens: unknown,
    });
  }

  return found.map((a) => a.id);
}

export class UserRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findByEmailForAuth(email: string): Promise<UserAuthCredentialsRecord | null> {
    try {
      const row = await this.prisma.user.findUnique({
        where: { email },
        select: {
          ...userProfileSelect,
          passwordHash: true,
        },
      });
      if (!row) {
        return null;
      }
      const { passwordHash, ...profileRow } = row;
      return {
        id: row.id,
        passwordHash,
        profile: toUserProfile(profileRow),
      };
    } catch (error) {
      throw mapPrismaError(error, "loading user by email");
    }
  }

  async findProfileById(userId: string): Promise<UserProfile | null> {
    try {
      const row = await this.prisma.user.findUnique({
        where: { id: userId },
        select: userProfileSelect,
      });
      return row ? toUserProfile(row) : null;
    } catch (error) {
      throw mapPrismaError(error, "loading user profile");
    }
  }

  async createUser(input: CreateUserInput): Promise<UserProfile> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const allergenIds = await resolveAllergenIds(tx, input.allergens);
        const created = await tx.user.create({
          data: {
            name: input.name,
            email: input.email,
            passwordHash: input.passwordHash,
            city: input.city,
            diet: input.diet,
            defaultBudget:
              input.defaultBudget !== undefined && input.defaultBudget !== null
                ? new Prisma.Decimal(input.defaultBudget.toFixed(2))
                : null,
            isEvaluationUser: input.isEvaluationUser ?? false,
            ...(allergenIds.length > 0
              ? {
                  allergens: {
                    create: allergenIds.map((allergenId) => ({ allergenId })),
                  },
                }
              : {}),
          },
          select: userProfileSelect,
        });
        return toUserProfile(created);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ConflictError("An account with this email already exists");
      }
      throw mapPrismaError(error, "creating user");
    }
  }

  async updateProfile(userId: string, input: UpdateUserProfileInput): Promise<UserProfile> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.user.findUnique({
          where: { id: userId },
          select: { id: true },
        });
        if (!existing) {
          throw new NotFoundError("User not found");
        }

        if (input.allergens !== undefined) {
          const allergenIds = await resolveAllergenIds(tx, input.allergens);
          await tx.userAllergen.deleteMany({
            where: {
              userId,
              ...(allergenIds.length > 0 ? { allergenId: { notIn: allergenIds } } : {}),
            },
          });
          if (allergenIds.length > 0) {
            await tx.userAllergen.createMany({
              data: allergenIds.map((allergenId) => ({ userId, allergenId })),
              skipDuplicates: true,
            });
          }
        }

        const updated = await tx.user.update({
          where: { id: userId },
          data: {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.city !== undefined ? { city: input.city } : {}),
            ...(input.diet !== undefined ? { diet: input.diet } : {}),
            ...(input.defaultBudget !== undefined
              ? {
                  defaultBudget:
                    input.defaultBudget !== null
                      ? new Prisma.Decimal(input.defaultBudget.toFixed(2))
                      : null,
                }
              : {}),
          },
          select: userProfileSelect,
        });

        return toUserProfile(updated);
      });
    } catch (error) {
      throw mapPrismaError(error, "updating user profile");
    }
  }

  async addAllergens(userId: string, allergens: string[]): Promise<UserProfile> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.user.findUnique({
          where: { id: userId },
          select: { id: true },
        });
        if (!existing) {
          throw new NotFoundError("User not found");
        }

        const allergenIds = await resolveAllergenIds(tx, allergens);
        if (allergenIds.length > 0) {
          await tx.userAllergen.createMany({
            data: allergenIds.map((allergenId) => ({ userId, allergenId })),
            skipDuplicates: true,
          });
        }

        const updated = await tx.user.findUniqueOrThrow({
          where: { id: userId },
          select: userProfileSelect,
        });
        return toUserProfile(updated);
      });
    } catch (error) {
      throw mapPrismaError(error, "adding user allergens");
    }
  }

  async removeAllergen(userId: string, allergenName: string): Promise<UserProfile> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.user.findUnique({
          where: { id: userId },
          select: { id: true },
        });
        if (!existing) {
          throw new NotFoundError("User not found");
        }

        const [allergenId] = await resolveAllergenIds(tx, [allergenName]);
        if (allergenId) {
          await tx.userAllergen.deleteMany({
            where: { userId, allergenId },
          });
        }

        const updated = await tx.user.findUniqueOrThrow({
          where: { id: userId },
          select: userProfileSelect,
        });
        return toUserProfile(updated);
      });
    } catch (error) {
      throw mapPrismaError(error, "removing user allergen");
    }
  }
}
