import { and, eq } from "drizzle-orm";
import { db } from "../db/client";
import { cartItems, carts } from "../db/schema";
import {
  getDishById,
  getDishesByIds,
  getRestaurantById,
  type DishWithAllergens,
  type RestaurantRecord,
} from "./catalog";
import { ServiceError } from "./errors";
import { computeEtaMinutes, haversineKm, travelMinutes } from "./geo";
import {
  checkDishForProfile,
  guardrailError,
  type GuardrailViolation,
} from "./guardrails";
import { resolveLocation } from "./location";
import { getProfile, type UserProfile } from "./profileService";
import {
  addToCartInputSchema,
  dishIdSchema,
  parseInput,
  updateCartItemInputSchema,
  type AddToCartInput,
  type UpdateCartItemInput,
} from "./schemas";

const MAX_QUANTITY = 99;

export type CartItemView = {
  dishId: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  allergens: string[];
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  prepMinutes: number;
  etaMinutes: number;
  allowedForUser: boolean;
  violations: GuardrailViolation[];
};

export type CartRestaurantView = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  isOpen: boolean;
  rating: number;
  lat: number;
  lng: number;
};

export type CartView = {
  cartId: string | null;
  userId: string;
  restaurant: CartRestaurantView | null;
  restaurantOpen: boolean | null;
  items: CartItemView[];
  itemCount: number;
  subtotal: number;
  total: number;
  requiresAbove2000Confirmation: boolean;
  guardrailsOk: boolean;
  version: number;
};

async function requireProfileForCart(userId: string): Promise<UserProfile> {
  const profile = await getProfile(userId);
  if (!profile) {
    throw new ServiceError(
      "PROFILE_REQUIRED",
      "User profile is required to validate cart guardrails",
      400,
    );
  }
  return profile;
}

function emptyCartView(
  userId: string,
  cartId: string | null = null,
  version = 0,
): CartView {
  return {
    cartId,
    userId,
    restaurant: null,
    restaurantOpen: null,
    items: [],
    itemCount: 0,
    subtotal: 0,
    total: 0,
    requiresAbove2000Confirmation: false,
    guardrailsOk: true,
    version,
  };
}

async function findActiveCart(userId: string) {
  const [cart] = await db
    .select()
    .from(carts)
    .where(and(eq(carts.userId, userId), eq(carts.status, "ACTIVE")))
    .limit(1);
  return cart ?? null;
}

function assertDishAllowed(
  dish: DishWithAllergens,
  restaurant: RestaurantRecord,
  profile: UserProfile,
): void {
  if (!restaurant.isOpen) {
    throw new ServiceError(
      "RESTAURANT_CLOSED",
      `Restaurant ${restaurant.id} is currently closed and cannot accept orders`,
      409,
    );
  }
  const result = checkDishForProfile(dish, profile);
  if (!result.allowed) {
    throw guardrailError(result.violations);
  }
}

export async function viewCart(userId: string): Promise<CartView> {
  const profile = await requireProfileForCart(userId);
  const cart = await findActiveCart(userId);
  if (!cart) return emptyCartView(userId);

  const itemRows = await db
    .select()
    .from(cartItems)
    .where(eq(cartItems.cartId, cart.id))
    .orderBy(cartItems.addedAt, cartItems.dishId);

  if (itemRows.length === 0) {
    return emptyCartView(userId, cart.id, cart.version);
  }

  const dishRows = await getDishesByIds(itemRows.map((item) => item.dishId));
  const dishesById = new Map(dishRows.map((dish) => [dish.id, dish]));
  const restaurant = cart.restaurantId
    ? await getRestaurantById(cart.restaurantId)
    : null;

  const location = resolveLocation(
    profile,
    restaurant?.city,
    restaurant ? { lat: restaurant.lat, lng: restaurant.lng } : undefined,
  );
  let travel = 0;
  if (location && restaurant) {
    const distanceKm = haversineKm(location.coords, {
      lat: restaurant.lat,
      lng: restaurant.lng,
    });
    travel = distanceKm > 0 ? travelMinutes(distanceKm) : 0;
  }

  const items: CartItemView[] = [];
  let subtotal = 0;
  let itemCount = 0;
  let guardrailsOk = true;

  for (const row of itemRows) {
    const dish = dishesById.get(row.dishId);
    if (!dish) {
      throw new ServiceError("NOT_FOUND", `Dish ${row.dishId} no longer exists`, 404);
    }
    const evaluation = checkDishForProfile(dish, profile);
    if (!evaluation.allowed) guardrailsOk = false;
    const lineTotal = row.unitPrice * row.quantity;
    subtotal += lineTotal;
    itemCount += row.quantity;
    items.push({
      dishId: dish.id,
      name: dish.name,
      vegType: dish.vegType,
      jainFriendly: dish.jainFriendly,
      allergens: dish.allergens,
      quantity: row.quantity,
      unitPrice: row.unitPrice,
      lineTotal,
      prepMinutes: dish.prepMinutes,
      etaMinutes: computeEtaMinutes(dish.prepMinutes, travel),
      allowedForUser: evaluation.allowed,
      violations: evaluation.violations,
    });
  }

  if (restaurant && !restaurant.isOpen) guardrailsOk = false;

  return {
    cartId: cart.id,
    userId,
    restaurant: restaurant
      ? {
          id: restaurant.id,
          name: restaurant.name,
          city: restaurant.city,
          cuisine: restaurant.cuisine,
          isOpen: restaurant.isOpen,
          rating: restaurant.rating,
          lat: restaurant.lat,
          lng: restaurant.lng,
        }
      : null,
    restaurantOpen: restaurant ? restaurant.isOpen : null,
    items,
    itemCount,
    subtotal,
    total: subtotal,
    requiresAbove2000Confirmation: subtotal > 2000,
    guardrailsOk,
    version: cart.version,
  };
}

export async function addToCart(
  userId: string,
  input: AddToCartInput,
): Promise<CartView> {
  const parsed = parseInput(addToCartInputSchema, input);
  const profile = await requireProfileForCart(userId);

  const dish = await getDishById(parsed.dishId);
  if (!dish) {
    throw new ServiceError("NOT_FOUND", `Dish ${parsed.dishId} not found`, 404);
  }
  if (parsed.quantity === 0) {
    return removeCartItem(userId, parsed.dishId);
  }
  const restaurant = await getRestaurantById(dish.restaurantId);
  if (!restaurant) {
    throw new ServiceError(
      "NOT_FOUND",
      `Restaurant ${dish.restaurantId} not found`,
      404,
    );
  }

  assertDishAllowed(dish, restaurant, profile);

  if (parsed.replaceDishId === dish.id) {
    throw new ServiceError(
      "BAD_REQUEST",
      "replaceDishId must differ from dishId",
      400,
    );
  }

  await db.transaction(async (tx) => {
    let cart = (
      await tx
        .select()
        .from(carts)
        .where(and(eq(carts.userId, userId), eq(carts.status, "ACTIVE")))
        .limit(1)
    )[0];

    if (!cart) {
      const inserted = await tx
        .insert(carts)
        .values({ userId, restaurantId: dish.restaurantId })
        .returning();
      cart = inserted[0];
    }
    if (!cart) {
      throw new ServiceError("BAD_REQUEST", "Unable to create cart", 500);
    }

    if (cart.restaurantId && cart.restaurantId !== dish.restaurantId) {
      throw new ServiceError(
        "CART_RESTAURANT_MISMATCH",
        `Cart contains items from restaurant ${cart.restaurantId}; clear the cart before adding items from ${dish.restaurantId}`,
        409,
      );
    }

    let existingItems = await tx
      .select()
      .from(cartItems)
      .where(eq(cartItems.cartId, cart.id));

    if (parsed.replaceDishId) {
      const oldItem = existingItems.find((item) => item.dishId === parsed.replaceDishId);
      if (!oldItem) {
        throw new ServiceError(
          "CART_ITEM_NOT_FOUND",
          `Dish ${parsed.replaceDishId} is not in the cart`,
          404,
        );
      }
      await tx
        .delete(cartItems)
        .where(
          and(
            eq(cartItems.cartId, cart.id),
            eq(cartItems.dishId, parsed.replaceDishId),
          ),
        );
      existingItems = existingItems.filter((item) => item.dishId !== parsed.replaceDishId);
    }

    const existing = existingItems.find((item) => item.dishId === dish.id);
    const nextQuantity = (existing?.quantity ?? 0) + parsed.quantity;
    if (nextQuantity > MAX_QUANTITY) {
      throw new ServiceError(
        "QUANTITY_INVALID",
        `Quantity cannot exceed ${MAX_QUANTITY}`,
        400,
      );
    }

    if (existing) {
      await tx
        .update(cartItems)
        .set({ quantity: nextQuantity, unitPrice: dish.price })
        .where(
          and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dish.id)),
        );
    } else {
      await tx.insert(cartItems).values({
        cartId: cart.id,
        dishId: dish.id,
        quantity: parsed.quantity,
        unitPrice: dish.price,
      });
    }

    await tx
      .update(carts)
      .set({
        restaurantId: dish.restaurantId,
        version: cart.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(carts.id, cart.id));
  });

  return viewCart(userId);
}

export async function updateCartItem(
  userId: string,
  rawDishId: string,
  input: UpdateCartItemInput,
): Promise<CartView> {
  const dishId = parseInput(dishIdSchema, rawDishId);
  const parsed = parseInput(updateCartItemInputSchema, input);
  const profile = await requireProfileForCart(userId);

  const cart = await findActiveCart(userId);
  if (!cart) {
    throw new ServiceError("CART_ITEM_NOT_FOUND", "Cart is empty", 404);
  }
  const [existingItem] = await db
    .select()
    .from(cartItems)
    .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId)))
    .limit(1);
  if (!existingItem) {
    throw new ServiceError("CART_ITEM_NOT_FOUND", `Dish ${dishId} is not in the cart`, 404);
  }

  let dish: DishWithAllergens | null = null;
  if (parsed.quantity > 0) {
    dish = await getDishById(dishId);
    if (!dish) {
      throw new ServiceError("NOT_FOUND", `Dish ${dishId} not found`, 404);
    }
    const restaurant = await getRestaurantById(dish.restaurantId);
    if (!restaurant) {
      throw new ServiceError(
        "NOT_FOUND",
        `Restaurant ${dish.restaurantId} not found`,
        404,
      );
    }
    assertDishAllowed(dish, restaurant, profile);
  }

  await db.transaction(async (tx) => {
    if (parsed.quantity === 0) {
      await tx
        .delete(cartItems)
        .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId)));
      const remaining = await tx
        .select()
        .from(cartItems)
        .where(eq(cartItems.cartId, cart.id));
      await tx
        .update(carts)
        .set({
          restaurantId: remaining.length === 0 ? null : cart.restaurantId,
          version: cart.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(carts.id, cart.id));
    } else if (dish) {
      await tx
        .update(cartItems)
        .set({ quantity: parsed.quantity, unitPrice: dish.price })
        .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId)));
      await tx
        .update(carts)
        .set({ version: cart.version + 1, updatedAt: new Date() })
        .where(eq(carts.id, cart.id));
    }
  });

  return viewCart(userId);
}

export async function removeCartItem(
  userId: string,
  dishId: string,
): Promise<CartView> {
  return updateCartItem(userId, dishId, { quantity: 0 });
}

export async function clearCart(userId: string): Promise<CartView> {
  await requireProfileForCart(userId);
  await db
    .delete(carts)
    .where(and(eq(carts.userId, userId), eq(carts.status, "ACTIVE")));
  return emptyCartView(userId);
}
