import { and, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/client";
import {
  ALLERGENS,
  ORDER_STATUSES,
  VEG_TYPES,
  cartItems,
  carts,
  confirmations,
  dishAllergens,
  dishes,
  orderEvents,
  orderItems,
  orders,
  restaurants,
  type Allergen,
  type VegType,
} from "../db/schema";
import { ServiceError } from "./errors";
import {
  computeEtaMinutes,
  haversineKm,
  travelMinutes,
} from "./geo";
import {
  checkDishForProfile,
  guardrailError,
  type GuardrailViolation,
} from "./guardrails";
import { resolveLocation } from "./location";
import { getProfile, type UserProfile } from "./profileService";
import {
  parseInput,
  placeOrderInputSchema,
  uuidSchema,
  type PlaceOrderInput,
} from "./schemas";

const HIGH_VALUE_THRESHOLD = 2000;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

const snapshotItemSchema = z.object({
  dishId: z.string().regex(/^D\d{4}$/),
  name: z.string().min(1),
  vegType: z.enum(VEG_TYPES),
  jainFriendly: z.boolean(),
  allergens: z.array(z.enum(ALLERGENS)),
  quantity: z.number().int().positive(),
  unitPrice: z.number().int().nonnegative(),
  lineTotal: z.number().int().nonnegative(),
  prepMinutes: z.number().int().positive(),
});

const snapshotSchema = z.array(snapshotItemSchema).min(1);

export type OrderItemSnapshot = z.infer<typeof snapshotItemSchema>;

export type OrderRestaurantSummary = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  isOpen: boolean;
  rating: number;
  lat: number;
  lng: number;
};

export type PreviewOrderResult = {
  confirmationId: string;
  expiresAt: Date;
  cartId: string;
  cartVersion: number;
  total: number;
  etaMinutes: number;
  requiresAbove2000Confirmation: boolean;
  restaurant: OrderRestaurantSummary;
  items: OrderItemSnapshot[];
};

export type OrderItemView = {
  dishId: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  allergens: string[];
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  prepMinutes: number;
};

export type OrderEventView = {
  status: OrderStatus;
  occurredAt: Date;
  note: string | null;
};

export type OrderView = {
  id: string;
  userId: string;
  restaurant: OrderRestaurantSummary;
  status: OrderStatus;
  total: number;
  etaMinutes: number;
  addressText: string | null;
  lat: number | null;
  lng: number | null;
  highValueAck: boolean;
  placedAt: Date;
  cancelledAt: Date | null;
  updatedAt: Date;
  items: OrderItemView[];
  events: OrderEventView[];
};

export type SimulatorDurations = {
  accepted: number;
  preparing: number;
  outForDelivery: number;
  delivered: number;
};

function readPositiveNumberEnv(key: string, fallback: number): number {
  const raw = process.env[key];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

export function getSimulatorDurations(): SimulatorDurations {
  return {
    accepted: readPositiveNumberEnv("SIM_ACCEPTED_SECONDS", 10),
    preparing: readPositiveNumberEnv("SIM_PREPARING_SECONDS", 20),
    outForDelivery: readPositiveNumberEnv("SIM_OUT_FOR_DELIVERY_SECONDS", 30),
    delivered: readPositiveNumberEnv("SIM_DELIVERED_SECONDS", 40),
  };
}

function getConfirmationTtlMinutes(): number {
  const raw = Number.parseFloat(process.env.CONFIRMATION_TTL_MINUTES ?? "");
  return Number.isFinite(raw) && raw > 0 ? raw : 10;
}

async function requireProfileForOrder(userId: string): Promise<UserProfile> {
  const profile = await getProfile(userId);
  if (!profile) {
    throw new ServiceError(
      "PROFILE_REQUIRED",
      "User profile is required to place orders",
      400,
    );
  }
  return profile;
}

function toRestaurantSummary(restaurant: {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  isOpen: boolean;
  rating: number;
  lat: number;
  lng: number;
}): OrderRestaurantSummary {
  return {
    id: restaurant.id,
    name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    isOpen: restaurant.isOpen,
    rating: restaurant.rating,
    lat: restaurant.lat,
    lng: restaurant.lng,
  };
}

export async function previewOrder(userId: string): Promise<PreviewOrderResult> {
  const profile = await requireProfileForOrder(userId);

  const [cart] = await db
    .select()
    .from(carts)
    .where(and(eq(carts.userId, userId), eq(carts.status, "ACTIVE")))
    .limit(1);
  if (!cart) {
    throw new ServiceError("CART_EMPTY", "Cart is empty", 400);
  }
  if (!cart.restaurantId) {
    throw new ServiceError("CART_EMPTY", "Cart is empty", 400);
  }

  const itemRows = await db
    .select()
    .from(cartItems)
    .where(eq(cartItems.cartId, cart.id))
    .orderBy(cartItems.addedAt, cartItems.dishId);
  if (itemRows.length === 0) {
    throw new ServiceError("CART_EMPTY", "Cart is empty", 400);
  }

  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, cart.restaurantId))
    .limit(1);
  if (!restaurant) {
    throw new ServiceError("NOT_FOUND", `Restaurant ${cart.restaurantId} not found`, 404);
  }
  if (!restaurant.isOpen) {
    throw new ServiceError(
      "RESTAURANT_CLOSED",
      `Restaurant ${restaurant.id} is currently closed and cannot accept orders`,
      409,
    );
  }

  const dishIds = itemRows.map((item) => item.dishId);
  const dishRows = await db
    .select()
    .from(dishes)
    .where(inArray(dishes.id, dishIds));
  const allergenRows = await db
    .select()
    .from(dishAllergens)
    .where(inArray(dishAllergens.dishId, dishIds));

  const allergensByDish = new Map<string, Allergen[]>();
  for (const row of allergenRows) {
    const list = allergensByDish.get(row.dishId) ?? [];
    list.push(row.allergen);
    allergensByDish.set(row.dishId, list);
  }
  const dishesById = new Map(dishRows.map((dish) => [dish.id, dish]));

  const violations: GuardrailViolation[] = [];
  const snapshot: OrderItemSnapshot[] = [];
  let total = 0;
  let maxPrepMinutes = 0;

  for (const item of itemRows) {
    const dish = dishesById.get(item.dishId);
    if (!dish) {
      throw new ServiceError("NOT_FOUND", `Dish ${item.dishId} not found`, 404);
    }
    const allergens = (allergensByDish.get(dish.id) ?? []).slice().sort();
    const guard = checkDishForProfile(
      {
        id: dish.id,
        name: dish.name,
        vegType: dish.vegType,
        jainFriendly: dish.jainFriendly,
        allergens,
      },
      profile,
    );
    if (!guard.allowed) violations.push(...guard.violations);

    const lineTotal = item.unitPrice * item.quantity;
    total += lineTotal;
    maxPrepMinutes = Math.max(maxPrepMinutes, dish.prepMinutes);
    snapshot.push({
      dishId: dish.id,
      name: dish.name,
      vegType: dish.vegType,
      jainFriendly: dish.jainFriendly,
      allergens,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      lineTotal,
      prepMinutes: dish.prepMinutes,
    });
  }

  if (violations.length > 0) {
    throw guardrailError(violations);
  }

  const location = resolveLocation(profile, restaurant.city, {
    lat: restaurant.lat,
    lng: restaurant.lng,
  });
  let travel = 0;
  if (location) {
    travel = travelMinutes(
      haversineKm(location.coords, { lat: restaurant.lat, lng: restaurant.lng }),
    );
  }
  const etaMinutes = computeEtaMinutes(maxPrepMinutes, travel);

  const now = new Date();
  const expiresAt = new Date(now.getTime() + getConfirmationTtlMinutes() * 60 * 1000);
  const highValue = total > HIGH_VALUE_THRESHOLD;

  const [confirmation] = await db
    .insert(confirmations)
    .values({
      userId,
      cartId: cart.id,
      cartVersion: cart.version,
      restaurantId: restaurant.id,
      total,
      etaMinutes,
      highValue,
      itemsSnapshot: snapshot,
      expiresAt,
    })
    .returning({ id: confirmations.id });

  if (!confirmation) {
    throw new ServiceError("BAD_REQUEST", "Unable to create order confirmation", 500);
  }

  return {
    confirmationId: confirmation.id,
    expiresAt,
    cartId: cart.id,
    cartVersion: cart.version,
    total,
    etaMinutes,
    requiresAbove2000Confirmation: highValue,
    restaurant: toRestaurantSummary(restaurant),
    items: snapshot,
  };
}

function cartMatchesSnapshot(
  rows: Array<{ dishId: string; quantity: number; unitPrice: number }>,
  snapshot: OrderItemSnapshot[],
): boolean {
  const sortedRows = [...rows].sort((a, b) => a.dishId.localeCompare(b.dishId));
  const sortedSnapshot = [...snapshot].sort((a, b) => a.dishId.localeCompare(b.dishId));
  if (sortedRows.length !== sortedSnapshot.length) return false;
  return sortedRows.every((row, index) => {
    const snap = sortedSnapshot[index];
    return (
      row.dishId === snap.dishId &&
      row.quantity === snap.quantity &&
      row.unitPrice === snap.unitPrice &&
      snap.lineTotal === snap.unitPrice * snap.quantity
    );
  });
}

export async function placeOrder(
  userId: string,
  input: PlaceOrderInput,
): Promise<OrderView> {
  const parsed = parseInput(placeOrderInputSchema, input);
  const profile = await requireProfileForOrder(userId);
  const now = new Date();

  const orderId = await db.transaction(async (tx) => {
    const [confirmation] = await tx
      .select()
      .from(confirmations)
      .where(
        and(
          eq(confirmations.id, parsed.confirmationId),
          eq(confirmations.userId, userId),
        ),
      )
      .limit(1);

    if (!confirmation) {
      throw new ServiceError(
        "CONFIRMATION_INVALID",
        "Confirmation is invalid for this user",
        404,
      );
    }
    if (confirmation.usedAt) {
      throw new ServiceError(
        "CONFIRMATION_USED",
        "Confirmation has already been used",
        409,
      );
    }
    if (confirmation.expiresAt.getTime() <= now.getTime()) {
      throw new ServiceError("CONFIRMATION_EXPIRED", "Confirmation has expired", 410);
    }
    if (confirmation.highValue && !parsed.confirmAbove2000) {
      throw new ServiceError(
        "HIGH_VALUE_CONFIRMATION_REQUIRED",
        `Order total ₹${confirmation.total} exceeds ₹${HIGH_VALUE_THRESHOLD}; a separate explicit confirmation is required`,
        409,
        { total: confirmation.total, threshold: HIGH_VALUE_THRESHOLD },
      );
    }

    const snapshotResult = snapshotSchema.safeParse(confirmation.itemsSnapshot);
    if (!snapshotResult.success) {
      throw new ServiceError(
        "CONFIRMATION_STALE",
        "Confirmation snapshot is invalid",
        409,
      );
    }
    const snapshot = snapshotResult.data;

    const [cart] = await tx
      .select()
      .from(carts)
      .where(and(eq(carts.userId, userId), eq(carts.status, "ACTIVE")))
      .limit(1);

    if (
      !cart ||
      cart.id !== confirmation.cartId ||
      cart.version !== confirmation.cartVersion ||
      cart.restaurantId !== confirmation.restaurantId
    ) {
      throw new ServiceError(
        "CONFIRMATION_STALE",
        "Cart has changed since the order was previewed",
        409,
      );
    }

    const itemRows = await tx
      .select()
      .from(cartItems)
      .where(eq(cartItems.cartId, cart.id));
    if (itemRows.length === 0 || !cartMatchesSnapshot(itemRows, snapshot)) {
      throw new ServiceError(
        "CONFIRMATION_STALE",
        "Cart has changed since the order was previewed",
        409,
      );
    }

    const cartTotal = itemRows.reduce(
      (sum, item) => sum + item.unitPrice * item.quantity,
      0,
    );
    if (cartTotal !== confirmation.total) {
      throw new ServiceError(
        "CONFIRMATION_STALE",
        "Cart total has changed since the order was previewed",
        409,
      );
    }

    const [restaurant] = await tx
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, confirmation.restaurantId))
      .limit(1);
    if (!restaurant) {
      throw new ServiceError(
        "NOT_FOUND",
        `Restaurant ${confirmation.restaurantId} not found`,
        404,
      );
    }
    if (!restaurant.isOpen) {
      throw new ServiceError(
        "RESTAURANT_CLOSED",
        `Restaurant ${restaurant.id} is currently closed and cannot accept orders`,
        409,
      );
    }

    const dishIds = itemRows.map((item) => item.dishId);
    const dishRows = await tx
      .select()
      .from(dishes)
      .where(inArray(dishes.id, dishIds));
    const allergenRows = await tx
      .select()
      .from(dishAllergens)
      .where(inArray(dishAllergens.dishId, dishIds));
    const allergensByDish = new Map<string, Allergen[]>();
    for (const row of allergenRows) {
      const list = allergensByDish.get(row.dishId) ?? [];
      list.push(row.allergen);
      allergensByDish.set(row.dishId, list);
    }
    const dishesById = new Map(dishRows.map((dish) => [dish.id, dish]));

    const violations: GuardrailViolation[] = [];
    for (const item of itemRows) {
      const dish = dishesById.get(item.dishId);
      if (!dish) {
        throw new ServiceError("NOT_FOUND", `Dish ${item.dishId} not found`, 404);
      }
      const guard = checkDishForProfile(
        {
          id: dish.id,
          name: dish.name,
          vegType: dish.vegType,
          jainFriendly: dish.jainFriendly,
          allergens: (allergensByDish.get(dish.id) ?? []).slice().sort(),
        },
        profile,
      );
      if (!guard.allowed) violations.push(...guard.violations);
    }
    if (violations.length > 0) {
      throw guardrailError(violations);
    }

    const claimed = await tx
      .update(confirmations)
      .set({ usedAt: now })
      .where(
        and(
          eq(confirmations.id, confirmation.id),
          eq(confirmations.userId, userId),
          isNull(confirmations.usedAt),
          gt(confirmations.expiresAt, now),
        ),
      )
      .returning({ id: confirmations.id });
    if (claimed.length !== 1) {
      throw new ServiceError(
        "CONFIRMATION_USED",
        "Confirmation is no longer valid",
        409,
      );
    }

    const location = resolveLocation(profile, restaurant.city, {
      lat: restaurant.lat,
      lng: restaurant.lng,
    });

    const [order] = await tx
      .insert(orders)
      .values({
        userId,
        restaurantId: confirmation.restaurantId,
        status: "PLACED",
        total: confirmation.total,
        etaMinutes: confirmation.etaMinutes,
        addressText: profile.addressText,
        lat: location ? location.coords.lat : restaurant.lat,
        lng: location ? location.coords.lng : restaurant.lng,
        highValueAck: confirmation.highValue ? parsed.confirmAbove2000 === true : false,
        placedAt: now,
        updatedAt: now,
      })
      .returning({ id: orders.id });
    if (!order) {
      throw new ServiceError("BAD_REQUEST", "Unable to create order", 500);
    }

    await tx.insert(orderItems).values(
      snapshot.map((item) => ({
        orderId: order.id,
        dishId: item.dishId,
        nameSnapshot: item.name,
        vegTypeSnapshot: item.vegType as VegType,
        jainFriendlySnapshot: item.jainFriendly,
        allergensSnapshot: item.allergens,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        prepMinutes: item.prepMinutes,
        lineTotal: item.lineTotal,
      })),
    );

    await tx.insert(orderEvents).values({
      orderId: order.id,
      status: "PLACED",
      occurredAt: now,
    });

    await tx
      .update(carts)
      .set({
        status: "CONVERTED",
        version: cart.version + 1,
        updatedAt: now,
      })
      .where(eq(carts.id, cart.id));

    return order.id;
  });

  return loadOrderView(orderId, userId);
}

async function findOrderRow(orderId: string, userId: string) {
  const [row] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
    .limit(1);
  return row ?? null;
}

async function loadOrderView(orderId: string, userId: string): Promise<OrderView> {
  const order = await findOrderRow(orderId, userId);
  if (!order) {
    throw new ServiceError("NOT_FOUND", `Order ${orderId} not found`, 404);
  }
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, order.restaurantId))
    .limit(1);
  if (!restaurant) {
    throw new ServiceError("NOT_FOUND", `Restaurant ${order.restaurantId} not found`, 404);
  }

  const itemRows = await db
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId))
    .orderBy(orderItems.dishId);
  const eventRows = await db
    .select()
    .from(orderEvents)
    .where(eq(orderEvents.orderId, orderId))
    .orderBy(orderEvents.occurredAt, orderEvents.id);

  return {
    id: order.id,
    userId: order.userId,
    restaurant: toRestaurantSummary(restaurant),
    status: order.status,
    total: order.total,
    etaMinutes: order.etaMinutes,
    addressText: order.addressText,
    lat: order.lat,
    lng: order.lng,
    highValueAck: order.highValueAck,
    placedAt: order.placedAt,
    cancelledAt: order.cancelledAt,
    updatedAt: order.updatedAt,
    items: itemRows.map((item) => ({
      dishId: item.dishId,
      name: item.nameSnapshot,
      vegType: item.vegTypeSnapshot,
      jainFriendly: item.jainFriendlySnapshot,
      allergens: item.allergensSnapshot,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      lineTotal: item.lineTotal,
      prepMinutes: item.prepMinutes,
    })),
    events: eventRows.map((event) => ({
      status: event.status,
      occurredAt: event.occurredAt,
      note: event.note,
    })),
  };
}

const LIFECYCLE: OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

async function advanceOrderSimulation(order: {
  id: string;
  status: OrderStatus;
  placedAt: Date;
}): Promise<void> {
  if (order.status === "CANCELLED") return;
  const durations = getSimulatorDurations();
  const now = new Date();
  const elapsedSeconds = (now.getTime() - order.placedAt.getTime()) / 1000;
  const currentIndex = LIFECYCLE.indexOf(order.status);

  const stages: Array<{ status: OrderStatus; atSeconds: number }> = [
    { status: "ACCEPTED", atSeconds: durations.accepted },
    { status: "PREPARING", atSeconds: durations.preparing },
    { status: "OUT_FOR_DELIVERY", atSeconds: durations.outForDelivery },
    { status: "DELIVERED", atSeconds: durations.delivered },
  ];

  let target: OrderStatus = order.status;
  let targetIndex = currentIndex;
  const transitions: Array<{ status: OrderStatus; occurredAt: Date }> = [];

  for (let i = 0; i < stages.length; i += 1) {
    const stage = stages[i];
    const stageIndex = i + 1;
    if (elapsedSeconds >= stage.atSeconds && stageIndex > targetIndex) {
      target = stage.status;
      targetIndex = stageIndex;
      transitions.push({
        status: stage.status,
        occurredAt: new Date(order.placedAt.getTime() + stage.atSeconds * 1000),
      });
    }
  }

  if (target === order.status || transitions.length === 0) return;

  await db.transaction(async (tx) => {
    const updated = await tx
      .update(orders)
      .set({ status: target, updatedAt: now })
      .where(and(eq(orders.id, order.id), eq(orders.status, order.status)))
      .returning({ id: orders.id });
    if (updated.length > 0) {
      await tx.insert(orderEvents).values(
        transitions.map((transition) => ({
          orderId: order.id,
          status: transition.status,
          occurredAt: transition.occurredAt,
        })),
      );
    }
  });
}

export async function trackOrder(
  userId: string,
  rawOrderId: string,
): Promise<OrderView> {
  const orderId = parseInput(uuidSchema, rawOrderId);
  const order = await findOrderRow(orderId, userId);
  if (!order) {
    throw new ServiceError("NOT_FOUND", `Order ${orderId} not found`, 404);
  }
  await advanceOrderSimulation(order);
  return loadOrderView(orderId, userId);
}

export type PendingConfirmation = {
  id: string;
  cartId: string;
  cartVersion: number;
  restaurantId: string;
  total: number;
  etaMinutes: number;
  highValue: boolean;
  expiresAt: Date;
};

export async function getPendingConfirmation(
  userId: string,
): Promise<PendingConfirmation | null> {
  const [cart] = await db
    .select()
    .from(carts)
    .where(and(eq(carts.userId, userId), eq(carts.status, "ACTIVE")))
    .limit(1);
  if (!cart) return null;

  const now = new Date();
  const [confirmation] = await db
    .select()
    .from(confirmations)
    .where(
      and(
        eq(confirmations.userId, userId),
        eq(confirmations.cartId, cart.id),
        isNull(confirmations.usedAt),
        gt(confirmations.expiresAt, now),
      ),
    )
    .orderBy(desc(confirmations.createdAt))
    .limit(1);
  if (!confirmation) return null;

  return {
    id: confirmation.id,
    cartId: confirmation.cartId,
    cartVersion: confirmation.cartVersion,
    restaurantId: confirmation.restaurantId,
    total: confirmation.total,
    etaMinutes: confirmation.etaMinutes,
    highValue: confirmation.highValue,
    expiresAt: confirmation.expiresAt,
  };
}

export async function getLatestOrderId(userId: string): Promise<string | null> {
  const [order] = await db
    .select({ id: orders.id })
    .from(orders)
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.placedAt))
    .limit(1);
  return order?.id ?? null;
}

export async function cancelOrder(
  userId: string,
  rawOrderId: string,
): Promise<OrderView> {
  const orderId = parseInput(uuidSchema, rawOrderId);
  const order = await findOrderRow(orderId, userId);
  if (!order) {
    throw new ServiceError("NOT_FOUND", `Order ${orderId} not found`, 404);
  }
  await advanceOrderSimulation(order);

  const refreshed = await findOrderRow(orderId, userId);
  if (!refreshed) {
    throw new ServiceError("NOT_FOUND", `Order ${orderId} not found`, 404);
  }

  const cancellable: OrderStatus[] = ["PLACED", "ACCEPTED", "PREPARING"];
  if (!cancellable.includes(refreshed.status)) {
    throw new ServiceError(
      "ORDER_NOT_CANCELLABLE",
      `Order cannot be cancelled in status ${refreshed.status}`,
      409,
    );
  }

  const now = new Date();
  await db.transaction(async (tx) => {
    const updated = await tx
      .update(orders)
      .set({ status: "CANCELLED", cancelledAt: now, updatedAt: now })
      .where(
        and(
          eq(orders.id, orderId),
          eq(orders.userId, userId),
          inArray(orders.status, cancellable),
        ),
      )
      .returning({ id: orders.id });
    if (updated.length !== 1) {
      throw new ServiceError(
        "ORDER_NOT_CANCELLABLE",
        "Order can no longer be cancelled",
        409,
      );
    }
    await tx.insert(orderEvents).values({
      orderId,
      status: "CANCELLED",
      occurredAt: now,
    });
  });

  return loadOrderView(orderId, userId);
}
