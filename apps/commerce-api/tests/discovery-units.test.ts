import { describe, expect, it } from "vitest";
import { isDishSafeFromAllergens, mergeMandatoryAllergens } from "../src/utils/allergens.js";
import {
  getStrictestDiet,
  isDishCompatibleWithDiet,
  resolveAllowedVegTypes,
} from "../src/utils/diet.js";
import {
  calculateDeliveryEta,
  CITY_DEFAULT_COORDINATES,
  haversineDistanceKm,
  resolveCityDefaultCoordinates,
} from "../src/utils/eta.js";

describe("ETA calculation engine", () => {
  it("returns zero distance and zero travel time for identical coordinates", () => {
    const coords = CITY_DEFAULT_COORDINATES.Bengaluru;
    expect(haversineDistanceKm(coords, coords)).toBe(0);

    const eta = calculateDeliveryEta({
      restaurantCoords: coords,
      destinationCoords: coords,
      preparationMinutes: 15,
      coordinateSource: "city_default",
    });
    expect(eta.straightLineDistanceKm).toBe(0);
    expect(eta.roadDistanceKm).toBe(0);
    expect(eta.travelMinutes).toBe(0);
    expect(eta.totalEtaMinutes).toBe(15);
  });

  it("computes deterministic Haversine distance, travel time, and total ETA", () => {
    const eta = calculateDeliveryEta({
      restaurantCoords: { latitude: 13.04221, longitude: 77.61355 },
      destinationCoords: CITY_DEFAULT_COORDINATES.Bengaluru,
      preparationMinutes: 18,
      coordinateSource: "city_default",
      travelSpeedKmh: 25,
      roadDistanceMultiplier: 1.3,
    });
    expect(eta.straightLineDistanceKm).toBeGreaterThan(7);
    expect(eta.straightLineDistanceKm).toBeLessThan(9);
    expect(eta.roadDistanceKm).toBeGreaterThan(eta.straightLineDistanceKm);
    expect(eta.travelMinutes).toBeGreaterThan(0);
    expect(eta.totalEtaMinutes).toBe(eta.preparationMinutes + eta.travelMinutes);
  });

  it("resolves city default coordinates case-insensitively and rejects unsupported cities", () => {
    expect(resolveCityDefaultCoordinates("  bengaluru ")).toEqual(
      CITY_DEFAULT_COORDINATES.Bengaluru,
    );
    expect(() => resolveCityDefaultCoordinates("Atlantis")).toThrow();
  });

  it("rejects invalid coordinates and invalid speed configuration", () => {
    expect(() =>
      haversineDistanceKm({ latitude: 95, longitude: 77 }, CITY_DEFAULT_COORDINATES.Bengaluru),
    ).toThrow();
    expect(() =>
      calculateDeliveryEta({
        restaurantCoords: CITY_DEFAULT_COORDINATES.Bengaluru,
        destinationCoords: CITY_DEFAULT_COORDINATES.Bengaluru,
        preparationMinutes: 10,
        coordinateSource: "city_default",
        travelSpeedKmh: 0,
      }),
    ).toThrow();
    expect(() =>
      calculateDeliveryEta({
        restaurantCoords: CITY_DEFAULT_COORDINATES.Bengaluru,
        destinationCoords: CITY_DEFAULT_COORDINATES.Bengaluru,
        preparationMinutes: 10,
        coordinateSource: "city_default",
        roadDistanceMultiplier: 0.5,
      }),
    ).toThrow();
  });
});

describe("Allergen & diet safety helpers", () => {
  it("merges user and request allergens monotonically without weakening", () => {
    expect(mergeMandatoryAllergens(["peanut", "dairy"], [])).toEqual(["dairy", "peanut"]);
    expect(mergeMandatoryAllergens(["Peanut"], ["Tree Nut", "dairy"])).toEqual([
      "dairy",
      "peanut",
      "tree_nut",
    ]);
  });

  it("uses exact normalized allergen matching (no substring false positives)", () => {
    expect(isDishSafeFromAllergens(["peanut", "gluten"], ["peanut", "dairy"])).toBe(false);
    expect(isDishSafeFromAllergens(["soy", "gluten"], ["peanut", "dairy"])).toBe(true);
    expect(isDishSafeFromAllergens(["tree_nut"], ["nut"])).toBe(true);
    expect(isDishSafeFromAllergens(["  TREE NUT "], ["tree_nut"])).toBe(false);
    expect(isDishSafeFromAllergens([], ["peanut"])).toBe(true);
  });

  it("never allows client-supplied diet to weaken user diet", () => {
    expect(getStrictestDiet("jain", "nonveg")).toBe("jain");
    expect(getStrictestDiet("veg", "eggetarian")).toBe("veg");
    expect(getStrictestDiet("nonveg", "jain")).toBe("jain");
    expect(getStrictestDiet("eggetarian", "veg")).toBe("veg");
    expect(resolveAllowedVegTypes("jain", "nonveg")).toBeNull();
    expect(resolveAllowedVegTypes("veg", "egg")).toBeNull();
    expect(resolveAllowedVegTypes("jain", "veg")).toEqual({ vegTypes: ["veg"], jainOnly: true });
    expect(isDishCompatibleWithDiet("jain", { vegType: "veg", jainFriendly: false })).toBe(false);
  });
});
