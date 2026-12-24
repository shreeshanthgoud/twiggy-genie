import {
  computeEtaMinutes,
  haversineKm,
  roundKm,
  travelMinutes,
  type Coordinates,
} from "./geo";
import {
  checkDishForProfile,
  type GuardrailViolation,
} from "./guardrails";
import {
  getAllDishesWithAllergens,
  getAllRestaurants,
  getDishesForRestaurant,
  getRestaurantById,
  type DishWithAllergens,
  type RestaurantRecord,
} from "./catalog";
import { resolveLocation } from "./location";
import { ServiceError } from "./errors";
import type { UserProfile } from "./profileService";
import {
  parseInput,
  restaurantIdSchema,
  searchFiltersSchema,
  type SearchFiltersInput,
} from "./schemas";

const MAX_DISHES_PER_RESTAURANT = 10;

export type SearchDish = {
  id: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
  etaMinutes: number;
  allowedForUser: boolean;
  violations: GuardrailViolation[];
};

export type SearchRestaurant = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
  distanceKm: number;
  travelMinutes: number;
  etaMinutes: number;
  matchedDishCount: number;
  matchedDishes: SearchDish[];
};

export type SearchResult = {
  restaurants: SearchRestaurant[];
  total: number;
  limit: number;
  offset: number;
  location: {
    lat: number;
    lng: number;
    source: "profile" | "city" | "restaurant";
  } | null;
};

export type MenuDish = {
  id: string;
  restaurantId: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
  etaMinutes: number;
  allowedForUser: boolean;
  violations: GuardrailViolation[];
};

export type MenuResult = {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    description: string;
    lat: number;
    lng: number;
    rating: number;
    openHours: string;
    isOpen: boolean;
    priceBand: number;
    distanceKm: number;
    travelMinutes: number;
    etaMinutes: number | null;
  };
  dishes: MenuDish[];
};

function evaluateDish(dish: DishWithAllergens, profile: UserProfile | null) {
  if (!profile) {
    return { allowedForUser: true, violations: [] as GuardrailViolation[] };
  }
  const result = checkDishForProfile(dish, profile);
  return {
    allowedForUser: result.allowed,
    violations: result.violations,
  };
}

function computeDistance(
  location: { coords: Coordinates } | null,
  restaurant: Pick<RestaurantRecord, "lat" | "lng">,
): { distanceKm: number; travel: number } {
  if (!location) return { distanceKm: 0, travel: 0 };
  const distanceKm = haversineKm(location.coords, {
    lat: restaurant.lat,
    lng: restaurant.lng,
  });
  return { distanceKm, travel: travelMinutes(distanceKm) };
}

export async function searchRestaurants(
  filtersInput: SearchFiltersInput,
  profile: UserProfile | null,
): Promise<SearchResult> {
  const filters = parseInput(searchFiltersSchema, filtersInput);
  const [allRestaurants, allDishes] = await Promise.all([
    getAllRestaurants(),
    getAllDishesWithAllergens(),
  ]);

  const dishesByRestaurant = new Map<string, DishWithAllergens[]>();
  for (const dish of allDishes) {
    const list = dishesByRestaurant.get(dish.restaurantId) ?? [];
    list.push(dish);
    dishesByRestaurant.set(dish.restaurantId, list);
  }

  const location = resolveLocation(profile, filters.city);
  const q = filters.q?.toLowerCase();
  const cityFilter = filters.city?.toLowerCase();
  const cuisineFilter = filters.cuisine?.toLowerCase();

  const matched: SearchRestaurant[] = [];

  for (const restaurant of allRestaurants) {
    if (cityFilter && restaurant.city.toLowerCase() !== cityFilter) continue;
    if (cuisineFilter && !restaurant.cuisine.toLowerCase().includes(cuisineFilter)) continue;
    if (filters.minRating !== undefined && restaurant.rating < filters.minRating) continue;
    if (filters.openNow && !restaurant.isOpen) continue;

    const restaurantMatchesQuery =
      q !== undefined &&
      (restaurant.name.toLowerCase().includes(q) ||
        restaurant.cuisine.toLowerCase().includes(q));
    const { distanceKm, travel } = computeDistance(location, restaurant);

    const restaurantDishes = dishesByRestaurant.get(restaurant.id) ?? [];
    const dishResults: SearchDish[] = [];

    for (const dish of restaurantDishes) {
      const evaluation = evaluateDish(dish, profile);
      if (!evaluation.allowedForUser) continue;
      if (filters.vegOnly && dish.vegType !== "veg") continue;
      if (filters.maxPrice !== undefined && dish.price > filters.maxPrice) continue;
      if (q && !restaurantMatchesQuery && !dish.name.toLowerCase().includes(q)) continue;

      const etaMinutes = computeEtaMinutes(dish.prepMinutes, travel);
      if (filters.maxEtaMinutes !== undefined && etaMinutes > filters.maxEtaMinutes) continue;

      dishResults.push({
        id: dish.id,
        name: dish.name,
        vegType: dish.vegType,
        jainFriendly: dish.jainFriendly,
        spiceLevel: dish.spiceLevel,
        allergens: dish.allergens,
        price: dish.price,
        prepMinutes: dish.prepMinutes,
        rating: dish.rating,
        etaMinutes,
        allowedForUser: evaluation.allowedForUser,
        violations: evaluation.violations,
      });
    }

    if (dishResults.length === 0) continue;

    dishResults.sort(
      (a, b) =>
        a.etaMinutes - b.etaMinutes ||
        b.rating - a.rating ||
        a.price - b.price ||
        a.id.localeCompare(b.id),
    );

    const fastestEta = dishResults[0].etaMinutes;

    matched.push({
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      description: restaurant.description,
      lat: restaurant.lat,
      lng: restaurant.lng,
      rating: restaurant.rating,
      openHours: restaurant.openHours,
      isOpen: restaurant.isOpen,
      priceBand: restaurant.priceBand,
      distanceKm: roundKm(distanceKm),
      travelMinutes: travel,
      etaMinutes: fastestEta,
      matchedDishCount: dishResults.length,
      matchedDishes: dishResults.slice(0, MAX_DISHES_PER_RESTAURANT),
    });
  }

  matched.sort(
    (a, b) =>
      Number(b.isOpen) - Number(a.isOpen) ||
      b.rating - a.rating ||
      a.etaMinutes - b.etaMinutes ||
      a.id.localeCompare(b.id),
  );

  const total = matched.length;
  const paged = matched.slice(filters.offset, filters.offset + filters.limit);

  return {
    restaurants: paged,
    total,
    limit: filters.limit,
    offset: filters.offset,
    location: location
      ? { lat: location.coords.lat, lng: location.coords.lng, source: location.source }
      : null,
  };
}

export async function getMenu(
  rawRestaurantId: string,
  profile: UserProfile | null,
): Promise<MenuResult> {
  const restaurantId = parseInput(restaurantIdSchema, rawRestaurantId);
  const restaurant = await getRestaurantById(restaurantId);
  if (!restaurant) {
    throw new ServiceError("NOT_FOUND", `Restaurant ${restaurantId} not found`, 404);
  }

  const dishRows = await getDishesForRestaurant(restaurantId);
  const location = resolveLocation(profile, restaurant.city, {
    lat: restaurant.lat,
    lng: restaurant.lng,
  });
  const { distanceKm, travel } = computeDistance(location, restaurant);

  const dishes: MenuDish[] = dishRows.map((dish) => {
    const evaluation = evaluateDish(dish, profile);
    return {
      id: dish.id,
      restaurantId: dish.restaurantId,
      name: dish.name,
      vegType: dish.vegType,
      jainFriendly: dish.jainFriendly,
      spiceLevel: dish.spiceLevel,
      allergens: dish.allergens,
      price: dish.price,
      prepMinutes: dish.prepMinutes,
      rating: dish.rating,
      etaMinutes: computeEtaMinutes(dish.prepMinutes, travel),
      allowedForUser: evaluation.allowedForUser,
      violations: evaluation.violations,
    };
  });

  const eligible = dishes.filter((dish) => dish.allowedForUser);
  const etaSource = profile ? eligible : dishes;
  const etaMinutes =
    etaSource.length > 0 ? Math.min(...etaSource.map((dish) => dish.etaMinutes)) : null;

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      description: restaurant.description,
      lat: restaurant.lat,
      lng: restaurant.lng,
      rating: restaurant.rating,
      openHours: restaurant.openHours,
      isOpen: restaurant.isOpen,
      priceBand: restaurant.priceBand,
      distanceKm: roundKm(distanceKm),
      travelMinutes: travel,
      etaMinutes,
    },
    dishes,
  };
}
