import { eq, inArray } from "drizzle-orm";
import { db } from "../db/client";
import { dishAllergens, dishes, restaurants } from "../db/schema";

export type RestaurantRecord = typeof restaurants.$inferSelect;
export type DishRecord = typeof dishes.$inferSelect;

export type DishWithAllergens = DishRecord & {
  allergens: string[];
};

export async function getAllRestaurants(): Promise<RestaurantRecord[]> {
  return db.select().from(restaurants).orderBy(restaurants.id);
}

export async function getRestaurantById(
  restaurantId: string,
): Promise<RestaurantRecord | null> {
  const [row] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);
  return row ?? null;
}

async function attachAllergens(dishRows: DishRecord[]): Promise<DishWithAllergens[]> {
  if (dishRows.length === 0) return [];
  const ids = dishRows.map((d) => d.id);
  const allergenRows = await db
    .select()
    .from(dishAllergens)
    .where(inArray(dishAllergens.dishId, ids));
  const byDish = new Map<string, string[]>();
  for (const row of allergenRows) {
    const list = byDish.get(row.dishId) ?? [];
    list.push(row.allergen);
    byDish.set(row.dishId, list);
  }
  return dishRows.map((dish) => ({
    ...dish,
    allergens: (byDish.get(dish.id) ?? []).slice().sort(),
  }));
}

export async function getAllDishesWithAllergens(): Promise<DishWithAllergens[]> {
  const dishRows = await db.select().from(dishes).orderBy(dishes.id);
  return attachAllergens(dishRows);
}

export async function getDishesForRestaurant(
  restaurantId: string,
): Promise<DishWithAllergens[]> {
  const dishRows = await db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, restaurantId))
    .orderBy(dishes.id);
  return attachAllergens(dishRows);
}

export async function getDishById(dishId: string): Promise<DishWithAllergens | null> {
  const [row] = await db.select().from(dishes).where(eq(dishes.id, dishId)).limit(1);
  if (!row) return null;
  const [withAllergens] = await attachAllergens([row]);
  return withAllergens ?? null;
}

export async function getDishesByIds(dishIds: string[]): Promise<DishWithAllergens[]> {
  if (dishIds.length === 0) return [];
  const rows = await db
    .select()
    .from(dishes)
    .where(inArray(dishes.id, dishIds))
    .orderBy(dishes.id);
  return attachAllergens(rows);
}

export async function setRestaurantOpenState(
  restaurantId: string,
  isOpen: boolean,
): Promise<void> {
  await db.update(restaurants).set({ isOpen }).where(eq(restaurants.id, restaurantId));
}
