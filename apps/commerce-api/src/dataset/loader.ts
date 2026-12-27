import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  validateDishes,
  validateRestaurants,
  type DatasetValidationResult,
  type DishValidationResult,
  type RawRestaurant,
} from "./schemas.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Default path to the extracted canonical raw JSON dataset directory.
 * Located at `<repo-root>/dataset/raw`.
 */
export const DEFAULT_DATASET_DIR = path.resolve(__dirname, "../../../../dataset/raw");

export interface LoadedDataset {
  datasetDir: string;
  restaurants: DatasetValidationResult<RawRestaurant>;
  dishes: DishValidationResult;
  allergens: string[];
}

async function readJsonFile(filePath: string): Promise<unknown> {
  const contents = await fs.readFile(filePath, "utf8");
  try {
    return JSON.parse(contents) as unknown;
  } catch (error) {
    throw new Error(
      `Failed to parse JSON file ${filePath}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export async function loadAndValidateDataset(
  datasetDir: string = DEFAULT_DATASET_DIR,
): Promise<LoadedDataset> {
  const restaurantsPath = path.join(datasetDir, "restaurants.json");
  const dishesPath = path.join(datasetDir, "dishes.json");

  const [rawRestaurants, rawDishes] = await Promise.all([
    readJsonFile(restaurantsPath),
    readJsonFile(dishesPath),
  ]);

  const restaurants = validateRestaurants(rawRestaurants);
  const validRestaurantIds = new Set(restaurants.valid.map((r) => r.id));
  const dishes = validateDishes(rawDishes, validRestaurantIds);

  const allergenSet = new Set<string>();
  for (const dish of dishes.valid) {
    for (const allergen of dish.allergens) {
      allergenSet.add(allergen);
    }
  }

  return {
    datasetDir,
    restaurants,
    dishes,
    allergens: [...allergenSet].sort(),
  };
}
