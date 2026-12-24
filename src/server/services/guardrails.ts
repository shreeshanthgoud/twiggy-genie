import { ALLERGENS, DIETS, VEG_TYPES, type Allergen } from "../db/schema";
import { normalizeAllergenValues } from "./allergens";
import { ServiceError } from "./errors";

export type GuardrailViolationCode =
  | "DIET_VIOLATION"
  | "ALLERGEN_VIOLATION"
  | "DISH_DATA_INVALID"
  | "PROFILE_DATA_INVALID";

export type GuardrailViolation = {
  code: GuardrailViolationCode;
  message: string;
  allergen?: string;
};

export type ProfileGuardrailInput = {
  diet: string;
  allergens: readonly string[];
};

export type DishGuardrailInput = {
  id?: string;
  name?: string;
  vegType: string;
  jainFriendly: boolean;
  allergens: readonly string[];
};

export type GuardrailResult = {
  allowed: boolean;
  violations: GuardrailViolation[];
  effectiveAllergens: string[];
};

const dietSet = new Set<string>(DIETS);
const allergenSet = new Set<string>(ALLERGENS);
const vegTypeSet = new Set<string>(VEG_TYPES);

function validateProfile(profile: ProfileGuardrailInput | null | undefined): {
  problems: string[];
  allergens: Allergen[];
} {
  const problems: string[] = [];
  let allergens: Allergen[] = [];
  if (!profile || typeof profile !== "object") {
    problems.push("Profile is missing");
    return { problems, allergens };
  }
  if (typeof profile.diet !== "string" || !dietSet.has(profile.diet)) {
    problems.push(`Unknown diet: ${String(profile.diet)}`);
  }
  if (!Array.isArray(profile.allergens)) {
    problems.push("Profile allergens must be an array");
  } else {
    const normalized = normalizeAllergenValues(profile.allergens);
    allergens = normalized.allergens;
    if (normalized.unknown.length > 0) {
      problems.push(`Unknown profile allergen: ${normalized.unknown.join(", ")}`);
    }
  }
  return { problems, allergens };
}

function validateDish(dish: DishGuardrailInput | null | undefined): string[] {
  const problems: string[] = [];
  if (!dish || typeof dish !== "object") {
    problems.push("Dish data is missing");
    return problems;
  }
  if (typeof dish.vegType !== "string" || !vegTypeSet.has(dish.vegType)) {
    problems.push(`Unknown veg_type: ${String(dish.vegType)}`);
  }
  if (typeof dish.jainFriendly !== "boolean") {
    problems.push("Jain flag must be a boolean");
  }
  if (!Array.isArray(dish.allergens)) {
    problems.push("Dish allergens must be an array");
  } else {
    for (const allergen of dish.allergens) {
      if (typeof allergen !== "string" || !allergenSet.has(allergen)) {
        problems.push(`Unknown dish allergen: ${String(allergen)}`);
      }
    }
  }
  if (problems.length > 0) return problems;

  if (dish.jainFriendly && dish.vegType !== "veg") {
    problems.push(`Jain-friendly flag conflicts with veg_type ${dish.vegType}`);
  }
  if (dish.vegType === "veg" && dish.allergens.includes("egg")) {
    problems.push("Veg dish declares egg allergen");
  }
  if (dish.vegType === "egg" && !dish.allergens.includes("egg")) {
    problems.push("Egg dish does not declare egg allergen");
  }
  return problems;
}

export function effectiveAllergens(dish: DishGuardrailInput): string[] {
  const result = new Set<string>(dish.allergens);
  if (dish.vegType === "egg") result.add("egg");
  return Array.from(result);
}

export function checkDishForProfile(
  dish: DishGuardrailInput,
  profile: ProfileGuardrailInput,
): GuardrailResult {
  const violations: GuardrailViolation[] = [];
  const dishProblems = validateDish(dish);
  const profileValidation = validateProfile(profile);
  const profileProblems = profileValidation.problems;
  const profileAllergens = profileValidation.allergens;

  if (dishProblems.length > 0) {
    violations.push({
      code: "DISH_DATA_INVALID",
      message: `Dish blocked due to unclear metadata: ${dishProblems.join("; ")}`,
    });
  }
  if (profileProblems.length > 0) {
    violations.push({
      code: "PROFILE_DATA_INVALID",
      message: `Ordering blocked due to invalid profile: ${profileProblems.join("; ")}`,
    });
  }

  const effective = Array.isArray(dish.allergens)
    ? effectiveAllergens({
        vegType: dish.vegType,
        jainFriendly: dish.jainFriendly,
        allergens: dish.allergens,
      })
    : [];

  if (dishProblems.length > 0 || profileProblems.length > 0) {
    return { allowed: false, violations, effectiveAllergens: effective };
  }

  const diet = profile.diet;
  let dietAllowed = false;
  switch (diet) {
    case "veg":
      dietAllowed = dish.vegType === "veg";
      break;
    case "jain":
      dietAllowed = dish.vegType === "veg" && dish.jainFriendly === true;
      break;
    case "eggetarian":
      dietAllowed = dish.vegType === "veg" || dish.vegType === "egg";
      break;
    case "nonveg":
      dietAllowed = true;
      break;
  }
  if (!dietAllowed) {
    violations.push({
      code: "DIET_VIOLATION",
      message:
        diet === "jain"
          ? "Dish is not vegetarian and Jain-friendly"
          : `Dish (${dish.vegType}) is not compatible with ${diet} diet`,
    });
  }

  for (const allergen of effective) {
    if (profileAllergens.includes(allergen as Allergen)) {
      violations.push({
        code: "ALLERGEN_VIOLATION",
        allergen,
        message: `Dish contains allergen: ${allergen}`,
      });
    }
  }

  return {
    allowed: violations.length === 0,
    violations,
    effectiveAllergens: effective,
  };
}

export function guardrailError(violations: GuardrailViolation[]): ServiceError {
  const dataInvalid = violations.find((v) => v.code === "DISH_DATA_INVALID");
  const profileInvalid = violations.find((v) => v.code === "PROFILE_DATA_INVALID");
  const allergen = violations.find((v) => v.code === "ALLERGEN_VIOLATION");
  const diet = violations.find((v) => v.code === "DIET_VIOLATION");

  if (dataInvalid) {
    return new ServiceError("DISH_NOT_ALLOWED", dataInvalid.message, 422, violations);
  }
  if (profileInvalid) {
    return new ServiceError("PROFILE_INVALID", profileInvalid.message, 422, violations);
  }
  if (allergen) {
    return new ServiceError("ALLERGEN_VIOLATION", allergen.message, 422, violations);
  }
  if (diet) {
    return new ServiceError("DIET_VIOLATION", diet.message, 422, violations);
  }
  return new ServiceError("DISH_NOT_ALLOWED", "Dish is not allowed for this user", 422, violations);
}
