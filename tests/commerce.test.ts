import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, db } from "../src/server/db/client";
import { restaurants } from "../src/server/db/schema";
import { ServiceError } from "../src/server/services/errors";
import {
  CITY_CENTERS,
  haversineKm,
  roundKm,
  travelMinutes,
} from "../src/server/services/geo";
import {
  getMenu,
  searchRestaurants,
  type MenuResult,
  type SearchResult,
} from "../src/server/services/restaurantService";
import {
  addToCart,
  clearCart,
  removeCartItem,
  updateCartItem,
  viewCart,
  type CartView,
} from "../src/server/services/cartService";
import { createApiToken, createUser } from "./helpers/fixtures";
import { GET as searchGET } from "../src/app/api/restaurants/route";
import { GET as menuGET } from "../src/app/api/restaurants/[id]/menu/route";
import { GET as cartGET, DELETE as cartDELETE } from "../src/app/api/cart/route";
import { POST as cartItemPOST } from "../src/app/api/cart/items/route";
import { PATCH as cartItemPATCH, DELETE as cartItemDELETE } from "../src/app/api/cart/items/[dishId]/route";

let veggie: string;
let veggieToken: string;
let veggieNoAllergy: string;
let jain: string;
let eggo: string;
let eggoNoAllergy: string;
let nonveg: string;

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

function request(
  url: string,
  options: { method?: string; token?: string; body?: unknown; rawBody?: string } = {},
): Request {
  const headers = new Headers();
  if (options.token) headers.set("authorization", `Bearer ${options.token}`);
  let body: string | undefined;
  if (options.rawBody !== undefined) {
    body = options.rawBody;
  } else if (options.body !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(options.body);
  }
  return new Request(url, { method: options.method ?? "GET", headers, body });
}

type ErrorBody = { error: { code: string; message: string; details?: unknown } };

beforeAll(async () => {
  veggie = await createUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
  veggieToken = await createApiToken(veggie);
  veggieNoAllergy = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
  jain = await createUser({ diet: "jain", allergens: [], city: "Mumbai" });
  eggo = await createUser({ diet: "eggetarian", allergens: ["egg"], city: "Delhi" });
  eggoNoAllergy = await createUser({ diet: "eggetarian", allergens: [], city: "Delhi" });
  nonveg = await createUser({
    diet: "nonveg",
    allergens: ["shellfish"],
    city: "Chennai",
  });
});

afterAll(async () => {
  await closeDb();
});

describe("search filters and ETA", () => {
  it("filters by city and paginates", async () => {
    const page1 = await searchRestaurants({ city: "Bengaluru", limit: 5 }, null);
    expect(page1.total).toBe(20);
    expect(page1.restaurants).toHaveLength(5);
    expect(page1.restaurants.every((r) => r.city === "Bengaluru")).toBe(true);
    expect(page1.restaurants.every((r) => r.matchedDishes.length > 0)).toBe(true);
    expect(
      page1.restaurants
        .flatMap((r) => r.matchedDishes)
        .every((d) => d.allowedForUser && d.violations.length === 0),
    ).toBe(true);

    const page2 = await searchRestaurants(
      { city: "bengaluru", limit: 5, offset: 5 },
      null,
    );
    expect(page2.offset).toBe(5);
    expect(page2.restaurants).toHaveLength(5);
    const ids1 = new Set(page1.restaurants.map((r) => r.id));
    expect(page2.restaurants.every((r) => !ids1.has(r.id))).toBe(true);
  });

  it("filters by cuisine, vegOnly, maxPrice, minRating", async () => {
    const cuisine = await searchRestaurants({ cuisine: "south indian", limit: 50 }, null);
    expect(cuisine.total).toBeGreaterThan(0);
    expect(
      cuisine.restaurants.every((r) => r.cuisine.toLowerCase().includes("south indian")),
    ).toBe(true);

    const vegOnly = await searchRestaurants(
      { city: "Bengaluru", limit: 50, vegOnly: true },
      null,
    );
    expect(vegOnly.total).toBeGreaterThan(0);
    expect(
      vegOnly.restaurants
        .flatMap((r) => r.matchedDishes)
        .every((d) => d.vegType === "veg"),
    ).toBe(true);

    const cheap = await searchRestaurants(
      { city: "Bengaluru", limit: 50, maxPrice: 250 },
      null,
    );
    expect(cheap.total).toBeGreaterThan(0);
    expect(
      cheap.restaurants.flatMap((r) => r.matchedDishes).every((d) => d.price <= 250),
    ).toBe(true);

    const rated = await searchRestaurants(
      { city: "Bengaluru", limit: 50, minRating: 4 },
      null,
    );
    expect(rated.total).toBeGreaterThan(0);
    expect(rated.restaurants.every((r) => r.rating >= 4)).toBe(true);
  });

  it("filters by openNow and includes closed restaurants when not filtered", async () => {
    const all = await searchRestaurants({ city: "Bengaluru", limit: 50 }, null);
    expect(all.restaurants.map((r) => r.id)).toContain("R013");

    const open = await searchRestaurants(
      { city: "Bengaluru", limit: 50, openNow: true },
      null,
    );
    expect(open.restaurants.every((r) => r.isOpen)).toBe(true);
    expect(open.restaurants.map((r) => r.id)).not.toContain("R013");
    expect(open.total).toBeLessThan(all.total);
  });

  it("filters by text query across restaurant and dish names", async () => {
    const result = await searchRestaurants({ city: "Bengaluru", q: "dosa", limit: 50 }, null);
    expect(result.total).toBeGreaterThan(0);
    for (const restaurant of result.restaurants) {
      const restaurantMatches =
        restaurant.name.toLowerCase().includes("dosa") ||
        restaurant.cuisine.toLowerCase().includes("dosa");
      if (!restaurantMatches) {
        expect(
          restaurant.matchedDishes.every((dish) =>
            dish.name.toLowerCase().includes("dosa"),
          ),
        ).toBe(true);
      }
    }
  });

  it("computes ETA as prep_minutes plus distance-based travel time", async () => {
    const result = await searchRestaurants(
      { city: "Bengaluru", limit: 50 },
      await profileFor(veggieNoAllergy),
    );
    const r001 = result.restaurants.find((r) => r.id === "R001");
    expect(r001).toBeDefined();
    if (!r001) return;

    const distance = haversineKm(CITY_CENTERS.bengaluru, {
      lat: r001.lat,
      lng: r001.lng,
    });
    const travel = travelMinutes(distance);
    expect(r001.distanceKm).toBe(roundKm(distance));
    expect(r001.travelMinutes).toBe(travel);
    for (const dish of r001.matchedDishes) {
      expect(dish.etaMinutes).toBe(dish.prepMinutes + travel);
    }
    expect(r001.etaMinutes).toBe(Math.min(...r001.matchedDishes.map((d) => d.etaMinutes)));
  });

  it("filters by maxEtaMinutes", async () => {
    const profile = await profileFor(veggieNoAllergy);
    const all = await searchRestaurants({ city: "Bengaluru", limit: 50 }, profile);
    const minEta = Math.min(...all.restaurants.map((r) => r.etaMinutes));
    const filtered = await searchRestaurants(
      { city: "Bengaluru", limit: 50, maxEtaMinutes: minEta },
      profile,
    );
    expect(filtered.total).toBeGreaterThan(0);
    expect(filtered.restaurants.every((r) => r.etaMinutes <= minEta)).toBe(true);
    expect(
      filtered.restaurants
        .flatMap((r) => r.matchedDishes)
        .every((d) => d.etaMinutes <= minEta),
    ).toBe(true);
  });

  it("applies profile diet and allergen guardrails to search results", async () => {
    const vegResult = await searchRestaurants(
      { city: "Bengaluru", limit: 50 },
      await profileFor(veggie),
    );
    const allVegDishes = vegResult.restaurants.flatMap((r) => r.matchedDishes);
    expect(allVegDishes.length).toBeGreaterThan(0);
    expect(allVegDishes.every((d) => d.vegType === "veg")).toBe(true);
    expect(allVegDishes.every((d) => d.allowedForUser)).toBe(true);
    expect(allVegDishes.every((d) => !d.allergens.includes("peanut"))).toBe(true);

    const r001 = vegResult.restaurants.find((r) => r.id === "R001");
    expect(r001).toBeDefined();
    const r001DishIds = r001?.matchedDishes.map((d) => d.id) ?? [];
    expect(r001DishIds).toContain("D0001");
    expect(r001DishIds).not.toContain("D0002");
    expect(r001DishIds).not.toContain("D0010");

    const jainResult = await searchRestaurants(
      { city: "Mumbai", limit: 50 },
      await profileFor(jain),
    );
    const jainDishes = jainResult.restaurants.flatMap((r) => r.matchedDishes);
    expect(jainDishes.length).toBeGreaterThan(0);
    expect(jainDishes.every((d) => d.vegType === "veg" && d.jainFriendly)).toBe(true);

    const nonvegResult = await searchRestaurants(
      { city: "Chennai", limit: 50 },
      await profileFor(nonveg),
    );
    const nonvegDishes = nonvegResult.restaurants.flatMap((r) => r.matchedDishes);
    expect(nonvegDishes.length).toBeGreaterThan(0);
    expect(nonvegDishes.every((d) => d.allowedForUser)).toBe(true);
    expect(nonvegDishes.every((d) => !d.allergens.includes("shellfish"))).toBe(true);
  });
});

async function profileFor(userId: string) {
  const { getProfile } = await import("../src/server/services/profileService");
  const profile = await getProfile(userId);
  if (!profile) throw new Error(`No profile for ${userId}`);
  return profile;
}

describe("menus", () => {
  it("returns the full menu with unchanged IDs and ETAs", async () => {
    const menu = await getMenu("R001", null);
    expect(menu.restaurant.id).toBe("R001");
    expect(menu.dishes).toHaveLength(25);
    expect(menu.dishes[0]?.id).toBe("D0001");
    expect(menu.dishes.map((d) => d.id)).toContain("D0001");
    expect(menu.dishes.every((d) => d.allowedForUser && d.violations.length === 0)).toBe(true);

    const distance = haversineKm(CITY_CENTERS.bengaluru, {
      lat: menu.restaurant.lat,
      lng: menu.restaurant.lng,
    });
    const travel = travelMinutes(distance);
    expect(menu.restaurant.distanceKm).toBe(roundKm(distance));
    expect(menu.restaurant.travelMinutes).toBe(travel);
    for (const dish of menu.dishes) {
      expect(dish.etaMinutes).toBe(dish.prepMinutes + travel);
    }
    expect(menu.restaurant.etaMinutes).toBe(
      Math.min(...menu.dishes.map((d) => d.etaMinutes)),
    );
  });

  it("annotates dishes with diet and allergen violations for a profile", async () => {
    const menu = await getMenu("R001", await profileFor(veggie));
    const d0001 = menu.dishes.find((d) => d.id === "D0001");
    const d0002 = menu.dishes.find((d) => d.id === "D0002");
    const d0010 = menu.dishes.find((d) => d.id === "D0010");
    const d0005 = menu.dishes.find((d) => d.id === "D0005");
    expect(d0001?.allowedForUser).toBe(true);
    expect(d0002?.allowedForUser).toBe(false);
    expect(d0002?.violations.map((v) => v.code)).toContain("DIET_VIOLATION");
    expect(d0010?.allowedForUser).toBe(false);
    expect(d0010?.violations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "ALLERGEN_VIOLATION", allergen: "peanut" }),
      ]),
    );
    expect(d0005?.allowedForUser).toBe(true);

    const eligible = menu.dishes.filter((d) => d.allowedForUser);
    expect(menu.restaurant.etaMinutes).toBe(
      Math.min(...eligible.map((d) => d.etaMinutes)),
    );
  });

  it("applies Jain rules to menu eligibility", async () => {
    const menu = await getMenu("R001", await profileFor(jain));
    expect(menu.dishes.find((d) => d.id === "D0001")?.allowedForUser).toBe(false);
    expect(menu.dishes.find((d) => d.id === "D0001")?.violations[0]?.code).toBe(
      "DIET_VIOLATION",
    );
    expect(menu.dishes.find((d) => d.id === "D0005")?.allowedForUser).toBe(true);
    expect(menu.dishes.find((d) => d.id === "D0004")?.allowedForUser).toBe(true);
  });

  it("blocks egg dishes for egg-allergic users even when diet allows egg", async () => {
    const menu = await getMenu("R003", await profileFor(eggo));
    const eggDish = menu.dishes.find((d) => d.id === "D0056");
    expect(eggDish).toBeDefined();
    expect(eggDish?.allowedForUser).toBe(false);
    expect(eggDish?.violations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "ALLERGEN_VIOLATION", allergen: "egg" }),
      ]),
    );

    const noAllergyMenu = await getMenu("R003", await profileFor(eggoNoAllergy));
    expect(noAllergyMenu.dishes.find((d) => d.id === "D0056")?.allowedForUser).toBe(true);
  });

  it("returns closed restaurants with isOpen false and rejects unknown IDs", async () => {
    const closedMenu = await getMenu("R013", null);
    expect(closedMenu.restaurant.isOpen).toBe(false);
    expect(closedMenu.dishes).toHaveLength(25);

    await expectServiceError(getMenu("R999", null), "NOT_FOUND", 404);
    await expectServiceError(getMenu("bad-id", null), "BAD_REQUEST", 400);
  });
});

describe("cart service", () => {
  it("adds, accumulates, updates, removes and clears items with totals", async () => {
    const userId = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });

    const added = await addToCart(userId, { dishId: "D0001" });
    expect(added.cartId).not.toBeNull();
    expect(added.restaurant?.id).toBe("R001");
    expect(added.restaurantOpen).toBe(true);
    expect(added.items).toHaveLength(1);
    expect(added.items[0]).toMatchObject({
      dishId: "D0001",
      quantity: 1,
      unitPrice: 343,
      lineTotal: 343,
      allowedForUser: true,
    });
    expect(added.total).toBe(343);
    expect(added.itemCount).toBe(1);
    expect(added.guardrailsOk).toBe(true);
    expect(added.requiresAbove2000Confirmation).toBe(false);

    const accumulated = await addToCart(userId, { dishId: "D0001", quantity: 2 });
    expect(accumulated.items[0]?.quantity).toBe(3);
    expect(accumulated.total).toBe(1029);
    expect(accumulated.version).toBeGreaterThan(added.version);

    const second = await addToCart(userId, { dishId: "D0003" });
    expect(second.items).toHaveLength(2);
    expect(second.total).toBe(1029 + 343);

    const highValue = await updateCartItem(userId, "D0001", { quantity: 5 });
    expect(highValue.items.find((i) => i.dishId === "D0001")?.quantity).toBe(5);
    expect(highValue.total).toBe(5 * 343 + 343);
    expect(highValue.requiresAbove2000Confirmation).toBe(true);

    const removedFirst = await updateCartItem(userId, "D0001", { quantity: 0 });
    expect(removedFirst.items.map((i) => i.dishId)).toEqual(["D0003"]);
    expect(removedFirst.total).toBe(343);
    expect(removedFirst.requiresAbove2000Confirmation).toBe(false);

    const empty = await removeCartItem(userId, "D0003");
    expect(empty.items).toHaveLength(0);
    expect(empty.restaurant).toBeNull();
    expect(empty.total).toBe(0);
    expect(empty.guardrailsOk).toBe(true);

    const otherRestaurant = await addToCart(userId, { dishId: "D0326" });
    expect(otherRestaurant.restaurant?.id).toBe("R014");
    expect(otherRestaurant.total).toBe(273);

    const cleared = await clearCart(userId);
    expect(cleared.items).toHaveLength(0);
    expect((await viewCart(userId)).items).toHaveLength(0);

    await expectServiceError(
      updateCartItem(userId, "D0001", { quantity: 2 }),
      "CART_ITEM_NOT_FOUND",
      404,
    );
    await expectServiceError(
      addToCart(userId, { dishId: "D9999" }),
      "NOT_FOUND",
      404,
    );
    await expectServiceError(
      addToCart(userId, { dishId: "D0001", quantity: 0 }),
      "CART_ITEM_NOT_FOUND",
      404,
    );
    const readded = await addToCart(userId, { dishId: "D0001" });
    expect(readded.itemCount).toBe(1);
    const removedViaAdd = await addToCart(userId, { dishId: "D0001", quantity: 0 });
    expect(removedViaAdd.items).toHaveLength(0);
    expect(removedViaAdd.total).toBe(0);
  });

  it("enforces diet and allergen guardrails in add and update", async () => {
    const vegUser = await createUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
    await expectServiceError(
      addToCart(vegUser, { dishId: "D0002" }),
      "DIET_VIOLATION",
      422,
    );
    const allergenError = await expectServiceError(
      addToCart(vegUser, { dishId: "D0010" }),
      "ALLERGEN_VIOLATION",
      422,
    );
    expect(allergenError.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "ALLERGEN_VIOLATION", allergen: "peanut" }),
      ]),
    );
    expect((await viewCart(vegUser)).items).toHaveLength(0);

    const jainUser = await createUser({ diet: "jain", allergens: [], city: "Mumbai" });
    await expectServiceError(
      addToCart(jainUser, { dishId: "D0001" }),
      "DIET_VIOLATION",
      422,
    );
    const jainCart = await addToCart(jainUser, { dishId: "D0005" });
    expect(jainCart.items[0]?.dishId).toBe("D0005");

    const eggAllergyUser = await createUser({
      diet: "eggetarian",
      allergens: ["egg"],
      city: "Delhi",
    });
    await expectServiceError(
      addToCart(eggAllergyUser, { dishId: "D0056" }),
      "ALLERGEN_VIOLATION",
      422,
    );

    const shellfishUser = await createUser({
      diet: "nonveg",
      allergens: ["shellfish"],
      city: "Chennai",
    });
    await expectServiceError(
      addToCart(shellfishUser, { dishId: "D0353" }),
      "ALLERGEN_VIOLATION",
      422,
    );
    const chickenCart = await addToCart(shellfishUser, { dishId: "D0002" });
    expect(chickenCart.items[0]?.dishId).toBe("D0002");

    const noProfileUser = randomUUID();
    await expectServiceError(viewCart(noProfileUser), "PROFILE_REQUIRED", 400);
    await expectServiceError(
      addToCart(noProfileUser, { dishId: "D0001" }),
      "PROFILE_REQUIRED",
      400,
    );
  });

  it("rejects closed restaurants and rechecks closure on existing carts", async () => {
    const userId = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });

    await expectServiceError(
      addToCart(userId, { dishId: "D0305" }),
      "RESTAURANT_CLOSED",
      409,
    );
    expect((await viewCart(userId)).items).toHaveLength(0);

    await addToCart(userId, { dishId: "D0001" });
    try {
      await db
        .update(restaurants)
        .set({ isOpen: false })
        .where(eq(restaurants.id, "R001"));

      const cart = await viewCart(userId);
      expect(cart.restaurantOpen).toBe(false);
      expect(cart.restaurant?.isOpen).toBe(false);
      expect(cart.guardrailsOk).toBe(false);

      await expectServiceError(
        addToCart(userId, { dishId: "D0006" }),
        "RESTAURANT_CLOSED",
        409,
      );
      await expectServiceError(
        updateCartItem(userId, "D0001", { quantity: 2 }),
        "RESTAURANT_CLOSED",
        409,
      );

      const removed = await updateCartItem(userId, "D0001", { quantity: 0 });
      expect(removed.items).toHaveLength(0);
    } finally {
      await db
        .update(restaurants)
        .set({ isOpen: true })
        .where(eq(restaurants.id, "R001"));
    }
  });

  it("enforces single-restaurant carts, replace semantics and user isolation", async () => {
    const userA = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    const userB = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });

    const cartA = await addToCart(userA, { dishId: "D0001" });
    const cartB = await addToCart(userB, { dishId: "D0326" });
    expect(cartA.restaurant?.id).toBe("R001");
    expect(cartB.restaurant?.id).toBe("R014");

    await expectServiceError(
      addToCart(userA, { dishId: "D0326" }),
      "CART_RESTAURANT_MISMATCH",
      409,
    );
    expect((await viewCart(userA)).items.map((i) => i.dishId)).toEqual(["D0001"]);
    expect((await viewCart(userB)).items.map((i) => i.dishId)).toEqual(["D0326"]);

    const replaced = await addToCart(userA, {
      dishId: "D0005",
      replaceDishId: "D0001",
    });
    expect(replaced.items.map((i) => i.dishId)).toEqual(["D0005"]);

    await expectServiceError(
      addToCart(userA, { dishId: "D0002", replaceDishId: "D0005" }),
      "DIET_VIOLATION",
      422,
    );
    expect((await viewCart(userA)).items.map((i) => i.dishId)).toEqual(["D0005"]);

    await expectServiceError(
      addToCart(userA, { dishId: "D0006", replaceDishId: "D0001" }),
      "CART_ITEM_NOT_FOUND",
      404,
    );
    await expectServiceError(
      addToCart(userA, { dishId: "D0005", replaceDishId: "D0005" }),
      "BAD_REQUEST",
      400,
    );
    await expectServiceError(
      updateCartItem(userA, "D0002", { quantity: 2 }),
      "CART_ITEM_NOT_FOUND",
      404,
    );

    const updated = await updateCartItem(userA, "D0005", { quantity: 2 });
    expect(updated.items[0]?.quantity).toBe(2);
    expect(updated.total).toBe(572);

    const clearedA = await removeCartItem(userA, "D0005");
    expect(clearedA.items).toHaveLength(0);
    const switched = await addToCart(userA, { dishId: "D0326" });
    expect(switched.restaurant?.id).toBe("R014");
  });

  it("computes cart item ETA from user location and restaurant location", async () => {
    const userId = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    const cart = await addToCart(userId, { dishId: "D0001" });
    const r001 = await db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, "R001"))
      .limit(1);
    const restaurant = r001[0];
    expect(restaurant).toBeDefined();
    if (!restaurant) return;
    const distance = haversineKm(CITY_CENTERS.bengaluru, {
      lat: restaurant.lat,
      lng: restaurant.lng,
    });
    const travel = travelMinutes(distance);
    expect(cart.items[0]?.etaMinutes).toBe(10 + travel);
  });
});

describe("API routes", () => {
  it("serves search with filters and profile context", async () => {
    const publicResponse = await searchGET(
      request("http://localhost/api/restaurants?city=Bengaluru&limit=3"),
    );
    expect(publicResponse.status).toBe(200);
    const publicBody = (await publicResponse.json()) as SearchResult;
    expect(publicBody.total).toBe(20);
    expect(publicBody.restaurants).toHaveLength(3);
    expect(publicBody.restaurants.every((r) => r.city === "Bengaluru")).toBe(true);
    expect(
      publicBody.restaurants
        .flatMap((r) => r.matchedDishes)
        .every((d) => d.allowedForUser),
    ).toBe(true);

    const profileResponse = await searchGET(
      request("http://localhost/api/restaurants?city=Bengaluru&limit=50", {
        token: veggieToken,
      }),
    );
    expect(profileResponse.status).toBe(200);
    const profileBody = (await profileResponse.json()) as SearchResult;
    const dishes = profileBody.restaurants.flatMap((r) => r.matchedDishes);
    expect(dishes.every((d) => d.vegType === "veg")).toBe(true);
    expect(dishes.every((d) => !d.allergens.includes("peanut"))).toBe(true);

    expect((await searchGET(request("http://localhost/api/restaurants?vegOnly=maybe"))).status).toBe(400);
    expect((await searchGET(request("http://localhost/api/restaurants?maxPrice=abc"))).status).toBe(400);
    expect((await searchGET(request("http://localhost/api/restaurants?offset=-1"))).status).toBe(400);
    expect(
      (await searchGET(request("http://localhost/api/restaurants", { token: "not-a-token" }))).status,
    ).toBe(401);
    expect(
      (await searchGET(request("http://localhost/api/restaurants", { token: randomUUID() }))).status,
    ).toBe(401);
  });

  it("serves menus and structured errors", async () => {
    const response = await menuGET(
      request("http://localhost/api/restaurants/R001/menu", { token: veggieToken }),
      { params: Promise.resolve({ id: "R001" }) },
    );
    expect(response.status).toBe(200);
    const menu = (await response.json()) as MenuResult;
    expect(menu.restaurant.id).toBe("R001");
    expect(menu.dishes).toHaveLength(25);
    expect(menu.dishes.find((d) => d.id === "D0002")?.allowedForUser).toBe(false);
    expect(menu.dishes.find((d) => d.id === "D0010")?.allowedForUser).toBe(false);

    const notFound = await menuGET(
      request("http://localhost/api/restaurants/R999/menu"),
      { params: Promise.resolve({ id: "R999" }) },
    );
    expect(notFound.status).toBe(404);
    const notFoundBody = (await notFound.json()) as ErrorBody;
    expect(notFoundBody.error.code).toBe("NOT_FOUND");

    const badId = await menuGET(
      request("http://localhost/api/restaurants/nope/menu"),
      { params: Promise.resolve({ id: "nope" }) },
    );
    expect(badId.status).toBe(400);
    expect(((await badId.json()) as ErrorBody).error.code).toBe("BAD_REQUEST");
  });

  it("serves cart CRUD with auth header and guardrail errors", async () => {
    const userId = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    const token = await createApiToken(userId);

    const noAuth = await cartGET(request("http://localhost/api/cart"));
    expect(noAuth.status).toBe(401);

    const emptyResponse = await cartGET(
      request("http://localhost/api/cart", { token }),
    );
    expect(emptyResponse.status).toBe(200);
    const emptyCart = (await emptyResponse.json()) as CartView;
    expect(emptyCart.items).toHaveLength(0);

    const postNoAuth = await cartItemPOST(
      request("http://localhost/api/cart/items", {
        method: "POST",
        body: { dishId: "D0001" },
      }),
    );
    expect(postNoAuth.status).toBe(401);

    const addResponse = await cartItemPOST(
      request("http://localhost/api/cart/items", {
        method: "POST",
        token,
        body: { dishId: "D0001" },
      }),
    );
    expect(addResponse.status).toBe(201);
    const added = (await addResponse.json()) as { cart: CartView };
    expect(added.cart.items[0]?.dishId).toBe("D0001");
    expect(added.cart.total).toBe(343);

    const violationResponse = await cartItemPOST(
      request("http://localhost/api/cart/items", {
        method: "POST",
        token,
        body: { dishId: "D0002" },
      }),
    );
    expect(violationResponse.status).toBe(422);
    expect(((await violationResponse.json()) as ErrorBody).error.code).toBe(
      "DIET_VIOLATION",
    );

    const patchResponse = await cartItemPATCH(
      request("http://localhost/api/cart/items/D0001", {
        method: "PATCH",
        token,
        body: { quantity: 2 },
      }),
      { params: Promise.resolve({ dishId: "D0001" }) },
    );
    expect(patchResponse.status).toBe(200);
    const patched = (await patchResponse.json()) as { cart: CartView };
    expect(patched.cart.items[0]?.quantity).toBe(2);
    expect(patched.cart.total).toBe(686);

    const deleteItemResponse = await cartItemDELETE(
      request("http://localhost/api/cart/items/D0001", {
        method: "DELETE",
        token,
      }),
      { params: Promise.resolve({ dishId: "D0001" }) },
    );
    expect(deleteItemResponse.status).toBe(200);
    expect(((await deleteItemResponse.json()) as { cart: CartView }).cart.items).toHaveLength(0);

    const badJson = await cartItemPOST(
      request("http://localhost/api/cart/items", {
        method: "POST",
        token,
        rawBody: "{not-json",
      }),
    );
    expect(badJson.status).toBe(400);

    await addToCart(userId, { dishId: "D0001" });
    const clearResponse = await cartDELETE(
      request("http://localhost/api/cart", { method: "DELETE", token }),
    );
    expect(clearResponse.status).toBe(200);
    expect(((await clearResponse.json()) as CartView).items).toHaveLength(0);
  });
});
