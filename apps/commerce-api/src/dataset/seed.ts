import { Prisma, type PrismaClient } from "@prisma/client";
import { pathToFileURL } from "node:url";
import { disconnectDatabase, getPrismaClient } from "../config/database.js";
import { logger } from "../utils/logger.js";
import { DEFAULT_DATASET_DIR, loadAndValidateDataset } from "./loader.js";

export interface EntitySeedReport {
  inserted: number;
  updated: number;
  rejected: number;
}

export interface SeedExecutionReport {
  datasetDir: string;
  restaurants: EntitySeedReport;
  allergens: EntitySeedReport;
  dishes: EntitySeedReport;
  dishAllergenLinks: number;
}

const DISH_BATCH_SIZE = 100;

function formatRejectionSummary(
  label: string,
  rejected: Array<{ index: number; sourceId?: string; reason: string }>,
): string {
  const preview = rejected
    .slice(0, 5)
    .map((r) => `[index=${r.index}${r.sourceId ? `, id=${r.sourceId}` : ""}] ${r.reason}`)
    .join(" | ");
  return `${label} validation failed with ${rejected.length} rejected record(s): ${preview}`;
}

/**
 * Idempotently imports canonical `restaurants.json` and `dishes.json` into PostgreSQL.
 *
 * Guarantees:
 * - Preserves original dataset IDs (`sourceId`) and untrusted `description` text verbatim.
 * - Imports restaurants before dishes inside a transaction-safe flow.
 * - Uses deterministic `upsert` operations — never resets or deletes unrelated records.
 * - Rejects invalid/duplicate/orphan dataset records before mutating the database.
 */
export async function seedCatalog(
  prisma: PrismaClient,
  options: { datasetDir?: string; allowPartial?: boolean } = {},
): Promise<SeedExecutionReport> {
  const datasetDir = options.datasetDir ?? DEFAULT_DATASET_DIR;
  const dataset = await loadAndValidateDataset(datasetDir);

  if (!options.allowPartial) {
    if (dataset.restaurants.rejected.length > 0) {
      throw new Error(formatRejectionSummary("Restaurant", dataset.restaurants.rejected));
    }
    if (dataset.dishes.rejected.length > 0) {
      throw new Error(formatRejectionSummary("Dish", dataset.dishes.rejected));
    }
  }

  const report: SeedExecutionReport = {
    datasetDir,
    restaurants: {
      inserted: 0,
      updated: 0,
      rejected: dataset.restaurants.rejected.length,
    },
    allergens: {
      inserted: 0,
      updated: 0,
      rejected: 0,
    },
    dishes: {
      inserted: 0,
      updated: 0,
      rejected: dataset.dishes.rejected.length,
    },
    dishAllergenLinks: 0,
  };

  // Phase A: Restaurants and allergens in a single atomic transaction.
  const { restaurantIdBySourceId, allergenIdByName } = await prisma.$transaction(
    async (tx) => {
      const existingRestaurants = await tx.restaurant.findMany({
        select: { id: true, sourceId: true },
      });
      const existingRestaurantSourceIds = new Set(existingRestaurants.map((r) => r.sourceId));
      const restMap = new Map<string, string>();

      for (const r of dataset.restaurants.valid) {
        const saved = await tx.restaurant.upsert({
          where: { sourceId: r.id },
          create: {
            sourceId: r.id,
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            description: r.description,
            latitude: new Prisma.Decimal(r.lat.toFixed(6)),
            longitude: new Prisma.Decimal(r.lng.toFixed(6)),
            rating: new Prisma.Decimal(r.rating.toFixed(1)),
            openHours: r.open_hours,
            isOpen: r.is_open,
            priceBand: r.price_band,
          },
          update: {
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            description: r.description,
            latitude: new Prisma.Decimal(r.lat.toFixed(6)),
            longitude: new Prisma.Decimal(r.lng.toFixed(6)),
            rating: new Prisma.Decimal(r.rating.toFixed(1)),
            openHours: r.open_hours,
            isOpen: r.is_open,
            priceBand: r.price_band,
          },
          select: { id: true, sourceId: true },
        });
        restMap.set(saved.sourceId, saved.id);
        if (existingRestaurantSourceIds.has(r.id)) {
          report.restaurants.updated += 1;
        } else {
          report.restaurants.inserted += 1;
        }
      }

      const existingAllergens = await tx.allergen.findMany({
        select: { id: true, name: true },
      });
      const existingAllergenNames = new Set(existingAllergens.map((a) => a.name));
      const algMap = new Map<string, string>();

      for (const name of dataset.allergens) {
        const saved = await tx.allergen.upsert({
          where: { name },
          create: { name },
          update: {},
          select: { id: true, name: true },
        });
        algMap.set(saved.name, saved.id);
        if (existingAllergenNames.has(name)) {
          report.allergens.updated += 1;
        } else {
          report.allergens.inserted += 1;
        }
      }

      return { restaurantIdBySourceId: restMap, allergenIdByName: algMap };
    },
    { timeout: 60_000 },
  );

  // Phase B: Dishes and dish-allergen links in deterministic transactional batches.
  const existingDishes = await prisma.dish.findMany({
    select: { sourceId: true },
  });
  const existingDishSourceIds = new Set(existingDishes.map((d) => d.sourceId));

  for (let offset = 0; offset < dataset.dishes.valid.length; offset += DISH_BATCH_SIZE) {
    const batch = dataset.dishes.valid.slice(offset, offset + DISH_BATCH_SIZE);
    await prisma.$transaction(
      async (tx) => {
        for (const d of batch) {
          const restaurantId = restaurantIdBySourceId.get(d.restaurant_id);
          if (!restaurantId) {
            throw new Error(
              `Cannot seed dish ${d.id}: resolved restaurant missing for sourceId=${d.restaurant_id}`,
            );
          }

          const savedDish = await tx.dish.upsert({
            where: { sourceId: d.id },
            create: {
              sourceId: d.id,
              restaurantId,
              name: d.name,
              vegType: d.veg_type,
              jainFriendly: d.jain_friendly,
              spiceLevel: d.spice_level,
              price: new Prisma.Decimal(d.price.toFixed(2)),
              prepMinutes: d.prep_minutes,
              rating: new Prisma.Decimal(d.rating.toFixed(1)),
            },
            update: {
              restaurantId,
              name: d.name,
              vegType: d.veg_type,
              jainFriendly: d.jain_friendly,
              spiceLevel: d.spice_level,
              price: new Prisma.Decimal(d.price.toFixed(2)),
              prepMinutes: d.prep_minutes,
              rating: new Prisma.Decimal(d.rating.toFixed(1)),
            },
            select: { id: true },
          });

          if (existingDishSourceIds.has(d.id)) {
            report.dishes.updated += 1;
          } else {
            report.dishes.inserted += 1;
          }

          const targetAllergenIds = d.allergens.map((name) => {
            const allergenId = allergenIdByName.get(name);
            if (!allergenId) {
              throw new Error(`Cannot seed dish ${d.id}: missing allergen record for ${name}`);
            }
            return allergenId;
          });

          // Synchronize links idempotently for this dish only.
          await tx.dishAllergen.deleteMany({
            where: {
              dishId: savedDish.id,
              ...(targetAllergenIds.length > 0 ? { allergenId: { notIn: targetAllergenIds } } : {}),
            },
          });

          if (targetAllergenIds.length > 0) {
            await tx.dishAllergen.createMany({
              data: targetAllergenIds.map((allergenId) => ({
                dishId: savedDish.id,
                allergenId,
              })),
              skipDuplicates: true,
            });
            report.dishAllergenLinks += targetAllergenIds.length;
          }
        }
      },
      { timeout: 60_000 },
    );
  }

  return report;
}

async function runCli(): Promise<void> {
  const prisma = getPrismaClient();
  try {
    logger.info("Starting idempotent catalog seed");
    const report = await seedCatalog(prisma);
    logger.info("Catalog seed completed", { report });
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await disconnectDatabase();
  }
}

const isDirectExecution =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  runCli().catch((error) => {
    logger.error("Catalog seed failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    process.exit(1);
  });
}
