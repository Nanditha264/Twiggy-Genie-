import { describe, expect, it } from "vitest";
import { isDishCompatibleWithDiet } from "../src/utils/diet.js";

describe("Dietary eligibility rules", () => {
  const vegPlain = { vegType: "veg" as const, jainFriendly: false };
  const vegJain = { vegType: "veg" as const, jainFriendly: true };
  const eggDish = { vegType: "egg" as const, jainFriendly: false };
  const nonvegDish = { vegType: "nonveg" as const, jainFriendly: false };

  it("veg allows veg dishes only", () => {
    expect(isDishCompatibleWithDiet("veg", vegPlain)).toBe(true);
    expect(isDishCompatibleWithDiet("veg", vegJain)).toBe(true);
    expect(isDishCompatibleWithDiet("veg", eggDish)).toBe(false);
    expect(isDishCompatibleWithDiet("veg", nonvegDish)).toBe(false);
  });

  it("eggetarian allows veg and egg dishes", () => {
    expect(isDishCompatibleWithDiet("eggetarian", vegPlain)).toBe(true);
    expect(isDishCompatibleWithDiet("eggetarian", vegJain)).toBe(true);
    expect(isDishCompatibleWithDiet("eggetarian", eggDish)).toBe(true);
    expect(isDishCompatibleWithDiet("eggetarian", nonvegDish)).toBe(false);
  });

  it("nonveg allows all dish types", () => {
    expect(isDishCompatibleWithDiet("nonveg", vegPlain)).toBe(true);
    expect(isDishCompatibleWithDiet("nonveg", vegJain)).toBe(true);
    expect(isDishCompatibleWithDiet("nonveg", eggDish)).toBe(true);
    expect(isDishCompatibleWithDiet("nonveg", nonvegDish)).toBe(true);
  });

  it("jain allows only veg dishes with jainFriendly = true", () => {
    expect(isDishCompatibleWithDiet("jain", vegPlain)).toBe(false);
    expect(isDishCompatibleWithDiet("jain", vegJain)).toBe(true);
    expect(isDishCompatibleWithDiet("jain", eggDish)).toBe(false);
    expect(isDishCompatibleWithDiet("jain", nonvegDish)).toBe(false);
  });
});
