import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { count, eq } from "drizzle-orm";
import { closeDb, db } from "../src/server/db/client";
import { confirmations, orders, restaurants } from "../src/server/db/schema";
import { ServiceError } from "../src/server/services/errors";
import {
  CITY_CENTERS,
  haversineKm,
  travelMinutes,
} from "../src/server/services/geo";
import {
  addToCart,
  updateCartItem,
  viewCart,
} from "../src/server/services/cartService";
import {
  cancelOrder,
  placeOrder,
  previewOrder,
  trackOrder,
  type OrderView,
  type PreviewOrderResult,
} from "../src/server/services/orderService";
import { updateProfile } from "../src/server/services/profileService";
import { createApiToken, createUser } from "./helpers/fixtures";
import { POST as previewPOST } from "../src/app/api/orders/preview/route";
import { POST as placePOST } from "../src/app/api/orders/route";
import { GET as trackGET } from "../src/app/api/orders/[orderId]/track/route";
import { POST as cancelPOST } from "../src/app/api/orders/[orderId]/cancel/route";

afterAll(async () => {
  await closeDb();
});

async function expectServiceError(
  promise: Promise<unknown>,
  code: string,
  status: number,
): Promise<ServiceError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ServiceError);
    const serviceError = error as ServiceError;
    expect(serviceError.code).toBe(code);
    expect(serviceError.status).toBe(status);
    return serviceError;
  }
  throw new Error(`Expected ServiceError ${code}, but promise resolved`);
}

async function setRestaurantOpen(restaurantId: string, isOpen: boolean) {
  await db
    .update(restaurants)
    .set({ isOpen })
    .where(eq(restaurants.id, restaurantId));
}

async function orderCountForUser(userId: string): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(orders)
    .where(eq(orders.userId, userId));
  return row?.value ?? 0;
}

async function confirmationUsed(confirmationId: string): Promise<boolean> {
  const [row] = await db
    .select({ usedAt: confirmations.usedAt })
    .from(confirmations)
    .where(eq(confirmations.id, confirmationId))
    .limit(1);
  return row?.usedAt !== null && row?.usedAt !== undefined;
}

function request(
  url: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): Request {
  const headers = new Headers();
  if (options.token) headers.set("authorization", `Bearer ${options.token}`);
  let body: string | undefined;
  if (options.body !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(options.body);
  }
  return new Request(url, { method: options.method ?? "GET", headers, body });
}

type ErrorBody = { error: { code: string; message: string; details?: unknown } };

async function previewAndPlace(userId: string, extra: { confirmAbove2000?: boolean } = {}) {
  const preview = await previewOrder(userId);
  return placeOrder(userId, {
    confirmationId: preview.confirmationId,
    confirmAbove2000: extra.confirmAbove2000,
  });
}

describe("preview_order and place_order", () => {
  it("previews with ETA and places an order from the exact cart snapshot", async () => {
    const userId = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await addToCart(userId, { dishId: "D0001" });
    await addToCart(userId, { dishId: "D0005" });

    const before = Date.now();
    const preview = await previewOrder(userId);
    expect(preview.confirmationId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(preview.total).toBe(343 + 286);
    expect(preview.requiresAbove2000Confirmation).toBe(false);
    expect(preview.items).toHaveLength(2);
    expect(preview.restaurant.id).toBe("R001");

    const distance = haversineKm(CITY_CENTERS.bengaluru, {
      lat: preview.restaurant.lat,
      lng: preview.restaurant.lng,
    });
    const expectedEta = Math.max(10, 30) + travelMinutes(distance);
    expect(preview.etaMinutes).toBe(expectedEta);
    expect(preview.expiresAt.getTime()).toBeGreaterThan(before);

    const order = await placeOrder(userId, { confirmationId: preview.confirmationId });
    expect(order.status).toBe("PLACED");
    expect(order.userId).toBe(userId);
    expect(order.total).toBe(629);
    expect(order.etaMinutes).toBe(expectedEta);
    expect(order.highValueAck).toBe(false);
    expect(order.restaurant.id).toBe("R001");
    expect(order.items).toHaveLength(2);
    const dosa = order.items.find((item) => item.dishId === "D0001");
    expect(dosa).toMatchObject({
      name: "Mysore Masala Dosa",
      vegType: "veg",
      quantity: 1,
      unitPrice: 343,
      lineTotal: 343,
      allergens: [],
    });
    expect(order.events.map((event) => event.status)).toEqual(["PLACED"]);
    expect(order.placedAt).toBeInstanceOf(Date);
    expect(await confirmationUsed(preview.confirmationId)).toBe(true);

    expect((await viewCart(userId)).items).toHaveLength(0);
    expect((await trackOrder(userId, order.id)).status).toBe("PLACED");
  });

  it("rejects empty cart and unknown confirmation ids", async () => {
    const userId = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await expectServiceError(previewOrder(userId), "CART_EMPTY", 400);
    await expectServiceError(
      placeOrder(userId, { confirmationId: randomUUID() }),
      "CONFIRMATION_INVALID",
      404,
    );
  });

  it("binds confirmation ids to the user and allows single use", async () => {
    const userA = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    const userB = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await addToCart(userA, { dishId: "D0001" });
    const preview = await previewOrder(userA);

    await expectServiceError(
      placeOrder(userB, { confirmationId: preview.confirmationId }),
      "CONFIRMATION_INVALID",
      404,
    );
    expect(await orderCountForUser(userB)).toBe(0);
    expect(await confirmationUsed(preview.confirmationId)).toBe(false);

    const order = await placeOrder(userA, { confirmationId: preview.confirmationId });
    expect(order.status).toBe("PLACED");

    await expectServiceError(
      placeOrder(userA, { confirmationId: preview.confirmationId }),
      "CONFIRMATION_USED",
      409,
    );
    expect(await orderCountForUser(userA)).toBe(1);
  });

  it("rejects a confirmation when the cart changes after preview", async () => {
    const userId = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await addToCart(userId, { dishId: "D0001" });
    const preview = await previewOrder(userId);

    await updateCartItem(userId, "D0001", { quantity: 2 });
    await expectServiceError(
      placeOrder(userId, { confirmationId: preview.confirmationId }),
      "CONFIRMATION_STALE",
      409,
    );
    expect(await orderCountForUser(userId)).toBe(0);
    expect(await confirmationUsed(preview.confirmationId)).toBe(false);

    const freshPreview = await previewOrder(userId);
    expect(freshPreview.total).toBe(686);
    const order = await placeOrder(userId, {
      confirmationId: freshPreview.confirmationId,
    });
    expect(order.total).toBe(686);
    expect(order.items[0]?.quantity).toBe(2);
  });

  it("expires confirmations", async () => {
    const userId = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await addToCart(userId, { dishId: "D0001" });
    const preview = await previewOrder(userId);

    await db
      .update(confirmations)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(confirmations.id, preview.confirmationId));

    await expectServiceError(
      placeOrder(userId, { confirmationId: preview.confirmationId }),
      "CONFIRMATION_EXPIRED",
      410,
    );
    expect(await orderCountForUser(userId)).toBe(0);
    expect(await confirmationUsed(preview.confirmationId)).toBe(false);
  });

  it("requires separate explicit confirmation above ₹2,000", async () => {
    const userId = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await addToCart(userId, { dishId: "D0001", quantity: 6 });
    const preview = await previewOrder(userId);
    expect(preview.total).toBe(2058);
    expect(preview.requiresAbove2000Confirmation).toBe(true);

    await expectServiceError(
      placeOrder(userId, { confirmationId: preview.confirmationId }),
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
      409,
    );
    expect(await orderCountForUser(userId)).toBe(0);
    expect(await confirmationUsed(preview.confirmationId)).toBe(false);

    const order = await placeOrder(userId, {
      confirmationId: preview.confirmationId,
      confirmAbove2000: true,
    });
    expect(order.total).toBe(2058);
    expect(order.highValueAck).toBe(true);
    expect(order.status).toBe("PLACED");
    expect(await orderCountForUser(userId)).toBe(1);
  });

  it("fails orders from closed restaurants and keeps confirmation usable after failure", async () => {
    const userId = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await addToCart(userId, { dishId: "D0001" });
    try {
      await setRestaurantOpen("R001", false);
      await expectServiceError(previewOrder(userId), "RESTAURANT_CLOSED", 409);

      await setRestaurantOpen("R001", true);
      const preview = await previewOrder(userId);

      await setRestaurantOpen("R001", false);
      await expectServiceError(
        placeOrder(userId, { confirmationId: preview.confirmationId }),
        "RESTAURANT_CLOSED",
        409,
      );
      expect(await orderCountForUser(userId)).toBe(0);
      expect(await confirmationUsed(preview.confirmationId)).toBe(false);

      await setRestaurantOpen("R001", true);
      const order = await placeOrder(userId, {
        confirmationId: preview.confirmationId,
      });
      expect(order.status).toBe("PLACED");
    } finally {
      await setRestaurantOpen("R001", true);
    }
  });

  it("revalidates guardrails at placement", async () => {
    const userId = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await addToCart(userId, { dishId: "D0010" });
    const preview = await previewOrder(userId);

    await updateProfile(userId, { allergens: ["peanut"] });
    const error = await expectServiceError(
      placeOrder(userId, { confirmationId: preview.confirmationId }),
      "ALLERGEN_VIOLATION",
      422,
    );
    expect(error.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "ALLERGEN_VIOLATION", allergen: "peanut" }),
      ]),
    );
    expect(await orderCountForUser(userId)).toBe(0);
    expect(await confirmationUsed(preview.confirmationId)).toBe(false);
  });
});

describe("track_order and cancel_order", () => {
  it("advances the lifecycle over time and does not duplicate events", async () => {
    const userId = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await addToCart(userId, { dishId: "D0001" });
    const order = await previewAndPlace(userId);

    expect((await trackOrder(userId, order.id)).status).toBe("PLACED");

    await db
      .update(orders)
      .set({ placedAt: new Date(Date.now() - 15_000) })
      .where(eq(orders.id, order.id));
    const accepted = await trackOrder(userId, order.id);
    expect(accepted.status).toBe("ACCEPTED");
    expect(accepted.events.map((event) => event.status)).toContain("ACCEPTED");

    await db
      .update(orders)
      .set({ placedAt: new Date(Date.now() - 25_000) })
      .where(eq(orders.id, order.id));
    const preparing = await trackOrder(userId, order.id);
    expect(preparing.status).toBe("PREPARING");
    expect(preparing.events.map((event) => event.status)).toContain("PREPARING");

    await db
      .update(orders)
      .set({ placedAt: new Date(Date.now() - 45_000) })
      .where(eq(orders.id, order.id));
    const delivered = await trackOrder(userId, order.id);
    expect(delivered.status).toBe("DELIVERED");
    const statuses = delivered.events.map((event) => event.status);
    for (const status of [
      "PLACED",
      "ACCEPTED",
      "PREPARING",
      "OUT_FOR_DELIVERY",
      "DELIVERED",
    ]) {
      expect(statuses).toContain(status);
    }
    expect(new Set(statuses).size).toBe(statuses.length);

    const again = await trackOrder(userId, order.id);
    expect(again.events).toHaveLength(delivered.events.length);
  });

  it("cancels before out-for-delivery and keeps cancelled orders cancelled", async () => {
    const userId = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await addToCart(userId, { dishId: "D0001" });
    const order = await previewAndPlace(userId);

    const cancelled = await cancelOrder(userId, order.id);
    expect(cancelled.status).toBe("CANCELLED");
    expect(cancelled.cancelledAt).toBeInstanceOf(Date);
    expect(cancelled.events.map((event) => event.status)).toContain("CANCELLED");

    await db
      .update(orders)
      .set({ placedAt: new Date(Date.now() - 100_000) })
      .where(eq(orders.id, order.id));
    const tracked = await trackOrder(userId, order.id);
    expect(tracked.status).toBe("CANCELLED");
    expect(tracked.events.map((event) => event.status)).not.toContain("DELIVERED");

    await expectServiceError(
      cancelOrder(userId, order.id),
      "ORDER_NOT_CANCELLABLE",
      409,
    );
  });

  it("rejects cancellation after out-for-delivery or delivery", async () => {
    const userOut = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await addToCart(userOut, { dishId: "D0001" });
    const orderOut = await previewAndPlace(userOut);
    await db
      .update(orders)
      .set({ placedAt: new Date(Date.now() - 35_000) })
      .where(eq(orders.id, orderOut.id));
    await expectServiceError(
      cancelOrder(userOut, orderOut.id),
      "ORDER_NOT_CANCELLABLE",
      409,
    );
    expect((await trackOrder(userOut, orderOut.id)).status).toBe("OUT_FOR_DELIVERY");

    const userDelivered = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await addToCart(userDelivered, { dishId: "D0001" });
    const orderDelivered = await previewAndPlace(userDelivered);
    await db
      .update(orders)
      .set({ placedAt: new Date(Date.now() - 50_000) })
      .where(eq(orders.id, orderDelivered.id));
    await expectServiceError(
      cancelOrder(userDelivered, orderDelivered.id),
      "ORDER_NOT_CANCELLABLE",
      409,
    );
    expect((await trackOrder(userDelivered, orderDelivered.id)).status).toBe("DELIVERED");
  });

  it("isolates orders per user", async () => {
    const userA = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    const userB = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await addToCart(userA, { dishId: "D0001" });
    const order = await previewAndPlace(userA);

    await expectServiceError(trackOrder(userB, order.id), "NOT_FOUND", 404);
    await expectServiceError(cancelOrder(userB, order.id), "NOT_FOUND", 404);
    expect((await trackOrder(userA, order.id)).status).toBe("PLACED");
  });
});

describe("order API routes", () => {
  it("requires bearer auth and serves preview, place, track and cancel", async () => {
    const userId = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    const token = await createApiToken(userId);
    await addToCart(userId, { dishId: "D0001" });

    const noAuthPreview = await previewPOST(
      request("http://localhost/api/orders/preview", { method: "POST" }),
    );
    expect(noAuthPreview.status).toBe(401);

    const previewResponse = await previewPOST(
      request("http://localhost/api/orders/preview", {
        method: "POST",
        token,
      }),
    );
    expect(previewResponse.status).toBe(200);
    const preview = (await previewResponse.json()) as PreviewOrderResult;
    expect(preview.total).toBe(343);
    expect(preview.confirmationId).toBeTruthy();

    const placeResponse = await placePOST(
      request("http://localhost/api/orders", {
        method: "POST",
        token,
        body: { confirmationId: preview.confirmationId },
      }),
    );
    expect(placeResponse.status).toBe(201);
    const placed = (await placeResponse.json()) as { order: OrderView };
    expect(placed.order.status).toBe("PLACED");

    const trackResponse = await trackGET(
      request(`http://localhost/api/orders/${placed.order.id}/track`, {
        token,
      }),
      { params: Promise.resolve({ orderId: placed.order.id }) },
    );
    expect(trackResponse.status).toBe(200);
    expect(((await trackResponse.json()) as { order: OrderView }).order.status).toBe(
      "PLACED",
    );

    const cancelResponse = await cancelPOST(
      request(`http://localhost/api/orders/${placed.order.id}/cancel`, {
        method: "POST",
        token,
      }),
      { params: Promise.resolve({ orderId: placed.order.id }) },
    );
    expect(cancelResponse.status).toBe(200);
    expect(((await cancelResponse.json()) as { order: OrderView }).order.status).toBe(
      "CANCELLED",
    );

    const noAuthTrack = await trackGET(
      request(`http://localhost/api/orders/${placed.order.id}/track`),
      { params: Promise.resolve({ orderId: placed.order.id }) },
    );
    expect(noAuthTrack.status).toBe(401);

    const badId = await trackGET(
      request("http://localhost/api/orders/nope/track", { token }),
      { params: Promise.resolve({ orderId: "nope" }) },
    );
    expect(badId.status).toBe(400);
    expect(((await badId.json()) as ErrorBody).error.code).toBe("BAD_REQUEST");

    const highValueUser = await createUser({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
    });
    const highValueToken = await createApiToken(highValueUser);
    await addToCart(highValueUser, { dishId: "D0001", quantity: 6 });
    const highPreview = await previewPOST(
      request("http://localhost/api/orders/preview", {
        method: "POST",
        token: highValueToken,
      }),
    );
    const highPreviewBody = (await highPreview.json()) as PreviewOrderResult;
    expect(highPreviewBody.requiresAbove2000Confirmation).toBe(true);
    const blocked = await placePOST(
      request("http://localhost/api/orders", {
        method: "POST",
        token: highValueToken,
        body: { confirmationId: highPreviewBody.confirmationId },
      }),
    );
    expect(blocked.status).toBe(409);
    expect(((await blocked.json()) as ErrorBody).error.code).toBe(
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
    );
  });
});
