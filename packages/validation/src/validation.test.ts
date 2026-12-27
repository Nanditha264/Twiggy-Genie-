import { describe, expect, it } from "vitest";
import {
  allergenNameSchema,
  dietTypeSchema,
  normalizeAllergen,
  paginationQuerySchema,
} from "./common.js";

describe("@twiggy/validation common schemas", () => {
  it("normalizes allergen names consistently", () => {
    expect(normalizeAllergen("  Tree Nut ")).toBe("tree_nut");
    expect(normalizeAllergen("tree-nut")).toBe("tree_nut");
    expect(allergenNameSchema.parse("  PEANUT ")).toBe("peanut");
  });

  it("validates supported diet types", () => {
    expect(dietTypeSchema.parse("veg")).toBe("veg");
    expect(dietTypeSchema.parse("jain")).toBe("jain");
    expect(dietTypeSchema.parse("eggetarian")).toBe("eggetarian");
    expect(dietTypeSchema.parse("nonveg")).toBe("nonveg");
    expect(() => dietTypeSchema.parse("vegan")).toThrow();
  });

  it("applies pagination defaults and bounds", () => {
    expect(paginationQuerySchema.parse({})).toEqual({ page: 1, limit: 20 });
    expect(paginationQuerySchema.parse({ page: "2", limit: "50" })).toEqual({
      page: 2,
      limit: 50,
    });
    expect(() => paginationQuerySchema.parse({ limit: 500 })).toThrow();
  });
});
