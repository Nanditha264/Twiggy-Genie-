import type { PrismaClient } from "@prisma/client";
import { pathToFileURL } from "node:url";
import { disconnectDatabase, getPrismaClient } from "../config/database.js";
import { logger } from "../utils/logger.js";

export interface IntegrityReport {
  restaurants: {
    total: number;
    uniqueSourceIds: number;
    byCity: Array<{ city: string; total: number; open: number; closed: number }>;
    byStatus: { open: number; closed: number };
    byPriceBand: Array<{ priceBand: number; count: number }>;
    missingRequiredFields: number;
  };
  dishes: {
    total: number;
    uniqueSourceIds: number;
    perRestaurantMin: number;
    perRestaurantMax: number;
    restaurantsWithUnexpectedDishCount: Array<{ sourceId: string; count: number }>;
    byVegType: Array<{ vegType: string; count: number }>;
    jainFriendlyCount: number;
    bySpiceLevel: Array<{ spiceLevel: number; count: number }>;
    byRestaurantPriceBand: Array<{ priceBand: number; dishCount: number }>;
    allergenDistribution: Array<{ allergen: string; dishCount: number }>;
    dishesWithoutAllergens: number;
    missingRequiredFields: number;
  };
  relationships: {
    orphanDishes: number;
    duplicateRestaurantSourceIds: number;
    duplicateDishSourceIds: number;
    biDirectionalRelationVerified: boolean;
  };
}

export async function verifyCatalogIntegrity(prisma: PrismaClient): Promise<IntegrityReport> {
  const [
    totalRestaurants,
    uniqueRestaurantIdsRows,
    byCityRows,
    priceBandRows,
    missingRestRows,
    totalDishes,
    uniqueDishIdsRows,
    dishCountPerRestRows,
    byVegTypeRows,
    jainCount,
    bySpiceRows,
    dishByPriceBandRows,
    allergenRows,
    dishesWithoutAllergensRows,
    missingDishRows,
    orphanDishRows,
    dupRestRows,
    dupDishRows,
    sampleRestWithDishes,
    sampleDishWithRest,
  ] = await Promise.all([
    prisma.restaurant.count(),
    prisma.$queryRaw<
      Array<{ count: bigint }>
    >`SELECT COUNT(DISTINCT source_id) AS count FROM restaurants`,
    prisma.$queryRaw<Array<{ city: string; total: bigint; open: bigint; closed: bigint }>>`
      SELECT
        city,
        COUNT(*) AS total,
        COUNT(*) FILTER (WHERE is_open = true) AS open,
        COUNT(*) FILTER (WHERE is_open = false) AS closed
      FROM restaurants
      GROUP BY city
      ORDER BY city ASC
    `,
    prisma.$queryRaw<Array<{ price_band: number; count: bigint }>>`
      SELECT price_band, COUNT(*) AS count
      FROM restaurants
      GROUP BY price_band
      ORDER BY price_band ASC
    `,
    prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*) AS count FROM restaurants
      WHERE source_id = '' OR name = '' OR city = '' OR cuisine = '' OR description = '' OR open_hours = ''
    `,
    prisma.dish.count(),
    prisma.$queryRaw<
      Array<{ count: bigint }>
    >`SELECT COUNT(DISTINCT source_id) AS count FROM dishes`,
    prisma.$queryRaw<Array<{ source_id: string; count: bigint }>>`
      SELECT r.source_id, COUNT(d.id) AS count
      FROM restaurants r
      LEFT JOIN dishes d ON d.restaurant_id = r.id
      GROUP BY r.source_id
      ORDER BY r.source_id ASC
    `,
    prisma.$queryRaw<Array<{ veg_type: string; count: bigint }>>`
      SELECT veg_type::text AS veg_type, COUNT(*) AS count
      FROM dishes
      GROUP BY veg_type
      ORDER BY veg_type ASC
    `,
    prisma.dish.count({ where: { jainFriendly: true } }),
    prisma.$queryRaw<Array<{ spice_level: number; count: bigint }>>`
      SELECT spice_level, COUNT(*) AS count
      FROM dishes
      GROUP BY spice_level
      ORDER BY spice_level ASC
    `,
    prisma.$queryRaw<Array<{ price_band: number; dish_count: bigint }>>`
      SELECT r.price_band, COUNT(d.id) AS dish_count
      FROM dishes d
      INNER JOIN restaurants r ON r.id = d.restaurant_id
      GROUP BY r.price_band
      ORDER BY r.price_band ASC
    `,
    prisma.$queryRaw<Array<{ allergen: string; dish_count: bigint }>>`
      SELECT a.name AS allergen, COUNT(da.dish_id) AS dish_count
      FROM allergens a
      LEFT JOIN dish_allergens da ON da.allergen_id = a.id
      GROUP BY a.name
      ORDER BY a.name ASC
    `,
    prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*) AS count
      FROM dishes d
      WHERE NOT EXISTS (SELECT 1 FROM dish_allergens da WHERE da.dish_id = d.id)
    `,
    prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*) AS count FROM dishes
      WHERE source_id = '' OR name = ''
    `,
    prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*) AS count
      FROM dishes d
      LEFT JOIN restaurants r ON r.id = d.restaurant_id
      WHERE r.id IS NULL
    `,
    prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*) AS count FROM (
        SELECT source_id FROM restaurants GROUP BY source_id HAVING COUNT(*) > 1
      ) dup
    `,
    prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*) AS count FROM (
        SELECT source_id FROM dishes GROUP BY source_id HAVING COUNT(*) > 1
      ) dup
    `,
    prisma.restaurant.findFirst({
      include: { dishes: { take: 1, select: { sourceId: true } } },
      orderBy: { sourceId: "asc" },
    }),
    prisma.dish.findFirst({
      include: { restaurant: { select: { sourceId: true } } },
      orderBy: { sourceId: "asc" },
    }),
  ]);

  const counts = dishCountPerRestRows.map((row) => Number(row.count));
  const perRestaurantMin = counts.length > 0 ? Math.min(...counts) : 0;
  const perRestaurantMax = counts.length > 0 ? Math.max(...counts) : 0;
  const restaurantsWithUnexpectedDishCount = dishCountPerRestRows
    .filter((row) => Number(row.count) !== 25)
    .map((row) => ({ sourceId: row.source_id, count: Number(row.count) }));

  const openTotal = byCityRows.reduce((acc, row) => acc + Number(row.open), 0);
  const closedTotal = byCityRows.reduce((acc, row) => acc + Number(row.closed), 0);

  return {
    restaurants: {
      total: totalRestaurants,
      uniqueSourceIds: Number(uniqueRestaurantIdsRows[0]?.count ?? 0),
      byCity: byCityRows.map((row) => ({
        city: row.city,
        total: Number(row.total),
        open: Number(row.open),
        closed: Number(row.closed),
      })),
      byStatus: { open: openTotal, closed: closedTotal },
      byPriceBand: priceBandRows.map((row) => ({
        priceBand: row.price_band,
        count: Number(row.count),
      })),
      missingRequiredFields: Number(missingRestRows[0]?.count ?? 0),
    },
    dishes: {
      total: totalDishes,
      uniqueSourceIds: Number(uniqueDishIdsRows[0]?.count ?? 0),
      perRestaurantMin,
      perRestaurantMax,
      restaurantsWithUnexpectedDishCount,
      byVegType: byVegTypeRows.map((row) => ({
        vegType: row.veg_type,
        count: Number(row.count),
      })),
      jainFriendlyCount: jainCount,
      bySpiceLevel: bySpiceRows.map((row) => ({
        spiceLevel: row.spice_level,
        count: Number(row.count),
      })),
      byRestaurantPriceBand: dishByPriceBandRows.map((row) => ({
        priceBand: row.price_band,
        dishCount: Number(row.dish_count),
      })),
      allergenDistribution: allergenRows.map((row) => ({
        allergen: row.allergen,
        dishCount: Number(row.dish_count),
      })),
      dishesWithoutAllergens: Number(dishesWithoutAllergensRows[0]?.count ?? 0),
      missingRequiredFields: Number(missingDishRows[0]?.count ?? 0),
    },
    relationships: {
      orphanDishes: Number(orphanDishRows[0]?.count ?? 0),
      duplicateRestaurantSourceIds: Number(dupRestRows[0]?.count ?? 0),
      duplicateDishSourceIds: Number(dupDishRows[0]?.count ?? 0),
      biDirectionalRelationVerified: Boolean(
        sampleRestWithDishes &&
        sampleRestWithDishes.dishes.length > 0 &&
        sampleDishWithRest &&
        sampleDishWithRest.restaurant.sourceId === sampleRestWithDishes.sourceId,
      ),
    },
  };
}

async function runCli(): Promise<void> {
  const prisma = getPrismaClient();
  try {
    const report = await verifyCatalogIntegrity(prisma);
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await disconnectDatabase();
  }
}

const isDirectExecution =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  runCli().catch((error) => {
    logger.error("Catalog integrity verification failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    process.exit(1);
  });
}
