import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { count, sql } from "drizzle-orm";
import { z } from "zod";
import { closeDb, db } from "./client";
import {
  ALLERGENS,
  VEG_TYPES,
  authTokens,
  cartItems,
  carts,
  confirmations,
  dishAllergens,
  dishes,
  orderEvents,
  orderItems,
  orders,
  profiles,
  restaurants,
  userAllergens,
  users,
} from "./schema";

const datasetDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../twiggy_genie_v1",
);

const allergenSchema = z.enum(ALLERGENS);

const restaurantSchema = z.object({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating: z.number().min(0).max(5),
  open_hours: z.string().min(1),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

const dishSchema = z.object({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(allergenSchema),
  price: z.number().int().min(0),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
});

type SeedRestaurant = z.infer<typeof restaurantSchema>;
type SeedDish = z.infer<typeof dishSchema>;

function loadDataset() {
  const rawRestaurants: unknown = JSON.parse(
    readFileSync(path.join(datasetDir, "restaurants.json"), "utf8"),
  );
  const rawDishes: unknown = JSON.parse(
    readFileSync(path.join(datasetDir, "dishes.json"), "utf8"),
  );

  const parsedRestaurants = z.array(restaurantSchema).parse(rawRestaurants);
  const parsedDishes = z.array(dishSchema).parse(rawDishes);

  assertUniqueIds(parsedRestaurants.map((r) => r.id), "restaurant");
  assertUniqueIds(parsedDishes.map((d) => d.id), "dish");

  const restaurantIds = new Set(parsedRestaurants.map((r) => r.id));
  for (const dish of parsedDishes) {
    if (!restaurantIds.has(dish.restaurant_id)) {
      throw new Error(`Dish ${dish.id} references unknown restaurant ${dish.restaurant_id}`);
    }
  }

  if (parsedRestaurants.length !== 120) {
    throw new Error(`Expected 120 restaurants, got ${parsedRestaurants.length}`);
  }
  if (parsedDishes.length !== 3000) {
    throw new Error(`Expected 3000 dishes, got ${parsedDishes.length}`);
  }

  return { restaurantsData: parsedRestaurants, dishesData: parsedDishes };
}

function assertUniqueIds(ids: string[], label: string) {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) throw new Error(`Duplicate ${label} id: ${id}`);
    seen.add(id);
  }
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export async function seedDatabase(options: { quiet?: boolean } = {}): Promise<Record<string, number>> {
  const { restaurantsData, dishesData } = loadDataset();

  await db.transaction(async (tx) => {
    for (const batch of chunk(restaurantsData, 500)) {
      await tx
        .insert(restaurants)
        .values(
          batch.map((r: SeedRestaurant) => ({
            id: r.id,
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            description: r.description,
            lat: r.lat,
            lng: r.lng,
            rating: r.rating,
            openHours: r.open_hours,
            isOpen: r.is_open,
            priceBand: r.price_band,
          })),
        )
        .onConflictDoUpdate({
          target: restaurants.id,
          set: {
            name: sqlExcluded("name"),
            city: sqlExcluded("city"),
            cuisine: sqlExcluded("cuisine"),
            description: sqlExcluded("description"),
            lat: sqlExcluded("lat"),
            lng: sqlExcluded("lng"),
            rating: sqlExcluded("rating"),
            openHours: sqlExcluded("open_hours"),
            isOpen: sqlExcluded("is_open"),
            priceBand: sqlExcluded("price_band"),
          },
        });
    }

    for (const batch of chunk(dishesData, 500)) {
      await tx
        .insert(dishes)
        .values(
          batch.map((d: SeedDish) => ({
            id: d.id,
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type,
            jainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            price: d.price,
            prepMinutes: d.prep_minutes,
            rating: d.rating,
          })),
        )
        .onConflictDoUpdate({
          target: dishes.id,
          set: {
            restaurantId: sqlExcluded("restaurant_id"),
            name: sqlExcluded("name"),
            vegType: sqlExcluded("veg_type"),
            jainFriendly: sqlExcluded("jain_friendly"),
            spiceLevel: sqlExcluded("spice_level"),
            price: sqlExcluded("price"),
            prepMinutes: sqlExcluded("prep_minutes"),
            rating: sqlExcluded("rating"),
          },
        });
    }

    const allergenRows = dishesData.flatMap((d: SeedDish) =>
      Array.from(new Set(d.allergens)).map((allergen) => ({
        dishId: d.id,
        allergen,
      })),
    );

    await tx.delete(dishAllergens);
    for (const batch of chunk(allergenRows, 500)) {
      await tx.insert(dishAllergens).values(batch).onConflictDoNothing();
    }
  });

  const expectedAllergenRows = dishesData.reduce(
    (total, d) => total + new Set(d.allergens).size,
    0,
  );

  const tables = [
    ["users", users],
    ["profiles", profiles],
    ["user_allergens", userAllergens],
    ["auth_tokens", authTokens],
    ["restaurants", restaurants],
    ["dishes", dishes],
    ["dish_allergens", dishAllergens],
    ["carts", carts],
    ["cart_items", cartItems],
    ["confirmations", confirmations],
    ["orders", orders],
    ["order_items", orderItems],
    ["order_events", orderEvents],
  ] as const;

  const counts: Record<string, number> = {};
  for (const [name, table] of tables) {
    const [row] = await db.select({ value: count() }).from(table);
    counts[name] = row?.value ?? 0;
  }

  if (!options.quiet) {
    console.log("Seed complete. Row counts:");
    for (const [name, value] of Object.entries(counts)) {
      console.log(`  ${name.padEnd(16)} ${String(value).padStart(6)}`);
    }
  }

  if (counts.restaurants !== 120) {
    throw new Error(`Expected 120 restaurants after seed, got ${counts.restaurants}`);
  }
  if (counts.dishes !== 3000) {
    throw new Error(`Expected 3000 dishes after seed, got ${counts.dishes}`);
  }
  if (counts.dish_allergens !== expectedAllergenRows) {
    throw new Error(
      `Expected ${expectedAllergenRows} dish_allergens after seed, got ${counts.dish_allergens}`,
    );
  }

  return counts;
}

function sqlExcluded(column: string) {
  return sql.raw(`excluded.${column}`);
}

const isMainModule =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]).toLowerCase() ===
    path.resolve(fileURLToPath(import.meta.url)).toLowerCase();

if (isMainModule) {
  seedDatabase()
    .catch((error) => {
      console.error("Seed failed:", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await closeDb();
    });
}
