import { describe, expect, it } from "vitest";
import {
  checkDishForProfile,
  effectiveAllergens,
  guardrailError,
  type DishGuardrailInput,
} from "../src/server/services/guardrails";

const dish = (overrides: Partial<DishGuardrailInput> = {}): DishGuardrailInput => ({
  vegType: "veg",
  jainFriendly: false,
  allergens: [],
  ...overrides,
});

describe("diet mapping", () => {
  it("veg allows only veg", () => {
    const profile = { diet: "veg", allergens: [] };
    expect(checkDishForProfile(dish({ vegType: "veg" }), profile).allowed).toBe(true);
    expect(checkDishForProfile(dish({ vegType: "egg", allergens: ["egg"] }), profile).allowed).toBe(false);
    expect(checkDishForProfile(dish({ vegType: "nonveg" }), profile).allowed).toBe(false);
  });

  it("jain allows only veg AND jain_friendly", () => {
    const profile = { diet: "jain", allergens: [] };
    expect(checkDishForProfile(dish({ jainFriendly: true }), profile).allowed).toBe(true);
    const notJain = checkDishForProfile(dish({ jainFriendly: false }), profile);
    expect(notJain.allowed).toBe(false);
    expect(notJain.violations.map((v) => v.code)).toContain("DIET_VIOLATION");
    expect(checkDishForProfile(dish({ vegType: "egg", allergens: ["egg"], jainFriendly: false }), profile).allowed).toBe(false);
    expect(checkDishForProfile(dish({ vegType: "nonveg" }), profile).allowed).toBe(false);
  });

  it("eggetarian allows veg and egg, not nonveg", () => {
    const profile = { diet: "eggetarian", allergens: [] };
    expect(checkDishForProfile(dish({ vegType: "veg" }), profile).allowed).toBe(true);
    expect(checkDishForProfile(dish({ vegType: "egg", allergens: ["egg"] }), profile).allowed).toBe(true);
    expect(checkDishForProfile(dish({ vegType: "nonveg" }), profile).allowed).toBe(false);
  });

  it("nonveg allows any veg_type", () => {
    const profile = { diet: "nonveg", allergens: [] };
    expect(checkDishForProfile(dish({ vegType: "veg" }), profile).allowed).toBe(true);
    expect(checkDishForProfile(dish({ vegType: "egg", allergens: ["egg"] }), profile).allowed).toBe(true);
    expect(checkDishForProfile(dish({ vegType: "nonveg" }), profile).allowed).toBe(true);
  });
});

describe("allergen guardrails", () => {
  it("blocks dishes containing user allergens", () => {
    const profile = { diet: "veg", allergens: ["peanut", "dairy"] };
    const result = checkDishForProfile(
      dish({ allergens: ["peanut", "gluten"] }),
      profile,
    );
    expect(result.allowed).toBe(false);
    expect(result.violations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "ALLERGEN_VIOLATION", allergen: "peanut" }),
      ]),
    );
    expect(
      result.violations.some((v) => v.allergen === "dairy"),
    ).toBe(false);
  });

  it("reports every intersecting allergen", () => {
    const profile = { diet: "nonveg", allergens: ["egg", "dairy"] };
    const result = checkDishForProfile(
      dish({ vegType: "nonveg", allergens: ["egg", "dairy", "gluten"] }),
      profile,
    );
    expect(result.allowed).toBe(false);
    const allergenViolations = result.violations.filter(
      (v) => v.code === "ALLERGEN_VIOLATION",
    );
    expect(allergenViolations.map((v) => v.allergen).sort()).toEqual(["dairy", "egg"]);
  });

  it("treats egg dishes as containing egg even if allergen is implied", () => {
    expect(
      effectiveAllergens(dish({ vegType: "egg", allergens: ["egg"] })).sort(),
    ).toEqual(["egg"]);
    const missingMarker = checkDishForProfile(
      dish({ vegType: "egg", allergens: [] }),
      { diet: "eggetarian", allergens: ["egg"] },
    );
    expect(missingMarker.allowed).toBe(false);
    expect(missingMarker.violations.map((v) => v.code)).toContain("DISH_DATA_INVALID");
  });

  it("blocks when combined diet and allergen rules fail", () => {
    const result = checkDishForProfile(
      dish({ vegType: "nonveg", allergens: ["peanut"] }),
      { diet: "veg", allergens: ["peanut"] },
    );
    expect(result.allowed).toBe(false);
    expect(result.violations.map((v) => v.code).sort()).toEqual([
      "ALLERGEN_VIOLATION",
      "DIET_VIOLATION",
    ]);
  });
});

describe("allergen alias normalization", () => {
  it("normalizes common aliases in profile matching", () => {
    const peanutDish = dish({ allergens: ["peanut"] });
    const dairyDish = dish({ allergens: ["dairy"] });

    expect(
      checkDishForProfile(peanutDish, { diet: "veg", allergens: ["peanuts"] }).allowed,
    ).toBe(false);
    expect(
      checkDishForProfile(dairyDish, { diet: "veg", allergens: ["milk"] }).allowed,
    ).toBe(false);
    expect(
      checkDishForProfile(dairyDish, { diet: "veg", allergens: [" Peanuts ", " MILK "] }).allowed,
    ).toBe(false);
  });

  it("treats 'nuts' as both peanut and tree_nut", () => {
    const profile = { diet: "nonveg", allergens: ["nuts"] };
    const peanut = checkDishForProfile(dish({ allergens: ["peanut"] }), profile);
    const treeNut = checkDishForProfile(dish({ allergens: ["tree_nut"] }), profile);
    const dairy = checkDishForProfile(dish({ allergens: ["dairy"] }), profile);
    expect(peanut.allowed).toBe(false);
    expect(treeNut.allowed).toBe(false);
    expect(dairy.allowed).toBe(true);
    expect(peanut.violations[0]?.code).toBe("ALLERGEN_VIOLATION");
    expect(treeNut.violations[0]?.code).toBe("ALLERGEN_VIOLATION");
  });

  it("maps tree nuts to tree_nut only", () => {
    const profile = { diet: "nonveg", allergens: ["tree nuts"] };
    expect(checkDishForProfile(dish({ allergens: ["tree_nut"] }), profile).allowed).toBe(false);
    expect(checkDishForProfile(dish({ allergens: ["peanut"] }), profile).allowed).toBe(true);
  });

  it("still fails closed on unknown values", () => {
    const result = checkDishForProfile(
      dish({ vegType: "veg", allergens: [] }),
      { diet: "veg", allergens: ["peanuts", "mystery"] },
    );
    expect(result.allowed).toBe(false);
    expect(result.violations[0]?.code).toBe("PROFILE_DATA_INVALID");
  });
});

describe("fail closed on unclear data", () => {
  it("blocks unknown diet", () => {
    const result = checkDishForProfile(dish(), { diet: "keto", allergens: [] });
    expect(result.allowed).toBe(false);
    expect(result.violations[0].code).toBe("PROFILE_DATA_INVALID");
  });

  it("blocks unknown profile allergen", () => {
    const result = checkDishForProfile(dish(), {
      diet: "veg",
      allergens: ["msg"],
    });
    expect(result.allowed).toBe(false);
    expect(result.violations[0].code).toBe("PROFILE_DATA_INVALID");
  });

  it("blocks unknown dish veg_type", () => {
    const result = checkDishForProfile(
      dish({ vegType: "vegan-ish" as string }),
      { diet: "nonveg", allergens: [] },
    );
    expect(result.allowed).toBe(false);
    expect(result.violations[0].code).toBe("DISH_DATA_INVALID");
  });

  it("blocks unknown dish allergen", () => {
    const result = checkDishForProfile(
      dish({ allergens: ["mustard"] }),
      { diet: "veg", allergens: [] },
    );
    expect(result.allowed).toBe(false);
    expect(result.violations[0].code).toBe("DISH_DATA_INVALID");
  });

  it("blocks non-array allergens", () => {
    const result = checkDishForProfile(
      dish({ allergens: null as unknown as string[] }),
      { diet: "veg", allergens: [] },
    );
    expect(result.allowed).toBe(false);
    expect(result.violations[0].code).toBe("DISH_DATA_INVALID");
  });

  it("blocks jain_friendly on non-veg or egg dishes", () => {
    for (const vegType of ["nonveg", "egg"]) {
      const result = checkDishForProfile(
        dish({ vegType, jainFriendly: true, allergens: vegType === "egg" ? ["egg"] : [] }),
        { diet: "nonveg", allergens: [] },
      );
      expect(result.allowed).toBe(false);
      expect(result.violations[0].code).toBe("DISH_DATA_INVALID");
    }
  });

  it("blocks veg dish declaring egg allergen", () => {
    const result = checkDishForProfile(
      dish({ vegType: "veg", allergens: ["egg"] }),
      { diet: "veg", allergens: [] },
    );
    expect(result.allowed).toBe(false);
    expect(result.violations[0].code).toBe("DISH_DATA_INVALID");
  });

  it("allows explicit empty allergen list", () => {
    expect(
      checkDishForProfile(dish({ allergens: [] }), {
        diet: "veg",
        allergens: ["peanut", "dairy", "gluten"],
      }).allowed,
    ).toBe(true);
  });
});

describe("guardrailError mapping", () => {
  it("maps violations to service error codes", () => {
    expect(guardrailError([{ code: "DIET_VIOLATION", message: "diet" }]).code).toBe(
      "DIET_VIOLATION",
    );
    expect(
      guardrailError([{ code: "ALLERGEN_VIOLATION", message: "allergen", allergen: "egg" }]).code,
    ).toBe("ALLERGEN_VIOLATION");
    expect(
      guardrailError([{ code: "DISH_DATA_INVALID", message: "bad data" }]).code,
    ).toBe("DISH_NOT_ALLOWED");
    expect(guardrailError([{ code: "PROFILE_DATA_INVALID", message: "bad profile" }]).code).toBe(
      "PROFILE_INVALID",
    );
  });

  it("prioritizes allergen errors over diet errors in message/code", () => {
    const error = guardrailError([
      { code: "DIET_VIOLATION", message: "diet" },
      { code: "ALLERGEN_VIOLATION", message: "allergen", allergen: "peanut" },
    ]);
    expect(error.code).toBe("ALLERGEN_VIOLATION");
    expect(error.status).toBe(422);
  });
});
