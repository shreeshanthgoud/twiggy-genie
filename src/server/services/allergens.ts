import { ALLERGENS, type Allergen } from "../db/schema";
import { ServiceError } from "./errors";

const CANONICAL = new Set<string>(ALLERGENS);

const ALIASES: Readonly<Record<string, readonly Allergen[]>> = {
  peanut: ["peanut"],
  peanuts: ["peanut"],
  groundnut: ["peanut"],
  groundnuts: ["peanut"],
  "monkey nut": ["peanut"],
  nut: ["peanut", "tree_nut"],
  nuts: ["peanut", "tree_nut"],
  "tree nut": ["tree_nut"],
  "tree nuts": ["tree_nut"],
  treenut: ["tree_nut"],
  treenuts: ["tree_nut"],
  almond: ["tree_nut"],
  almonds: ["tree_nut"],
  cashew: ["tree_nut"],
  cashews: ["tree_nut"],
  walnut: ["tree_nut"],
  walnuts: ["tree_nut"],
  pistachio: ["tree_nut"],
  pistachios: ["tree_nut"],
  hazelnut: ["tree_nut"],
  hazelnuts: ["tree_nut"],
  milk: ["dairy"],
  milks: ["dairy"],
  dairy: ["dairy"],
  "dairy product": ["dairy"],
  "dairy products": ["dairy"],
  lactose: ["dairy"],
  cheese: ["dairy"],
  butter: ["dairy"],
  egg: ["egg"],
  eggs: ["egg"],
  gluten: ["gluten"],
  wheat: ["gluten"],
  wheats: ["gluten"],
  shellfish: ["shellfish"],
  "shell fish": ["shellfish"],
  crustacean: ["shellfish"],
  crustaceans: ["shellfish"],
  shrimp: ["shellfish"],
  shrimps: ["shellfish"],
  prawn: ["shellfish"],
  prawns: ["shellfish"],
  crab: ["shellfish"],
  crabs: ["shellfish"],
  lobster: ["shellfish"],
  lobsters: ["shellfish"],
  soy: ["soy"],
  soya: ["soy"],
  soybean: ["soy"],
  soybeans: ["soy"],
  "soy bean": ["soy"],
  "soy beans": ["soy"],
  "soy product": ["soy"],
  "soy products": ["soy"],
};

export function normalizeAllergenKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[_\-]+/g, " ")
    .replace(/\s+/g, " ");
}

export function normalizeAllergenValues(values: readonly unknown[]): {
  allergens: Allergen[];
  unknown: string[];
} {
  const found = new Set<Allergen>();
  const unknown: string[] = [];

  for (const raw of values) {
    if (typeof raw !== "string") {
      unknown.push(String(raw));
      continue;
    }
    const key = normalizeAllergenKey(raw);
    if (!key) {
      unknown.push(raw);
      continue;
    }
    if (CANONICAL.has(key)) {
      found.add(key as Allergen);
      continue;
    }
    const aliases = ALIASES[key];
    if (aliases) {
      for (const allergen of aliases) found.add(allergen);
    } else {
      unknown.push(raw);
    }
  }

  return {
    allergens: ALLERGENS.filter((allergen) => found.has(allergen)),
    unknown,
  };
}

export function normalizeAllergensOrThrow(values: readonly string[]): Allergen[] {
  const { allergens, unknown } = normalizeAllergenValues(values);
  if (unknown.length > 0) {
    throw new ServiceError(
      "BAD_REQUEST",
      `Unknown allergen value(s): ${unknown.join(", ")}`,
      400,
      { unknown },
    );
  }
  return allergens;
}
