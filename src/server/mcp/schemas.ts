import { z } from "zod";

export const guardrailViolationSchema = z.object({
  code: z.enum([
    "DIET_VIOLATION",
    "ALLERGEN_VIOLATION",
    "DISH_DATA_INVALID",
    "PROFILE_DATA_INVALID",
  ]),
  message: z.string(),
  allergen: z.string().optional(),
});

export const searchRestaurantsInputSchema = z.object({
  city: z.string().optional(),
  cuisine: z.string().optional(),
  q: z.string().optional(),
  query: z.string().optional(),
  vegOnly: z.boolean().optional(),
  veg_only: z.boolean().optional(),
  veg: z.boolean().optional(),
  vegetarian: z.boolean().optional(),
  maxPrice: z.number().int().min(0).optional(),
  max_price: z.number().int().min(0).optional(),
  minRating: z.number().min(0).max(5).optional(),
  min_rating: z.number().min(0).max(5).optional(),
  maxEtaMinutes: z.number().int().positive().optional(),
  max_eta_minutes: z.number().int().positive().optional(),
  openNow: z.boolean().optional(),
  open_now: z.boolean().optional(),
  limit: z.number().int().min(1).max(50).optional(),
  offset: z.number().int().min(0).optional(),
});

export const searchDishSchema = z.object({
  id: z.string(),
  name: z.string(),
  vegType: z.string(),
  jainFriendly: z.boolean(),
  spiceLevel: z.number(),
  allergens: z.array(z.string()),
  price: z.number(),
  prepMinutes: z.number(),
  rating: z.number(),
  etaMinutes: z.number(),
  allowedForUser: z.boolean(),
  violations: z.array(guardrailViolationSchema),
});

export const searchRestaurantSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  openHours: z.string(),
  isOpen: z.boolean(),
  priceBand: z.number(),
  distanceKm: z.number(),
  travelMinutes: z.number(),
  etaMinutes: z.number(),
  matchedDishCount: z.number(),
  matchedDishes: z.array(searchDishSchema),
});

export const searchRestaurantsOutputSchema = z.object({
  restaurants: z.array(searchRestaurantSchema),
  total: z.number(),
  limit: z.number(),
  offset: z.number(),
  location: z
    .object({
      lat: z.number(),
      lng: z.number(),
      source: z.enum(["profile", "city", "restaurant"]),
    })
    .nullable(),
});

export const getMenuInputSchema = z.object({
  restaurantId: z.string().optional(),
  restaurant_id: z.string().optional(),
  id: z.string().optional(),
});

export const menuDishSchema = z.object({
  id: z.string(),
  restaurantId: z.string(),
  name: z.string(),
  vegType: z.string(),
  jainFriendly: z.boolean(),
  spiceLevel: z.number(),
  allergens: z.array(z.string()),
  price: z.number(),
  prepMinutes: z.number(),
  rating: z.number(),
  etaMinutes: z.number(),
  allowedForUser: z.boolean(),
  violations: z.array(guardrailViolationSchema),
});

export const getMenuOutputSchema = z.object({
  restaurant: z.object({
    id: z.string(),
    name: z.string(),
    city: z.string(),
    cuisine: z.string(),
    description: z.string(),
    lat: z.number(),
    lng: z.number(),
    rating: z.number(),
    openHours: z.string(),
    isOpen: z.boolean(),
    priceBand: z.number(),
    distanceKm: z.number(),
    travelMinutes: z.number(),
    etaMinutes: z.number().nullable(),
  }),
  dishes: z.array(menuDishSchema),
});

export const addToCartInputSchema = z.object({
  dishId: z.string().optional(),
  dish_id: z.string().optional(),
  id: z.string().optional(),
  quantity: z.number().int().min(1).max(99).optional(),
  replaceDishId: z.string().optional(),
  replace_dish_id: z.string().optional(),
});

export const cartItemSchema = z.object({
  dishId: z.string(),
  name: z.string(),
  vegType: z.string(),
  jainFriendly: z.boolean(),
  allergens: z.array(z.string()),
  quantity: z.number(),
  unitPrice: z.number(),
  lineTotal: z.number(),
  prepMinutes: z.number(),
  etaMinutes: z.number(),
  allowedForUser: z.boolean(),
  violations: z.array(guardrailViolationSchema),
});

export const cartRestaurantSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  isOpen: z.boolean(),
  rating: z.number(),
  lat: z.number(),
  lng: z.number(),
});

export const cartViewSchema = z.object({
  cartId: z.string().nullable(),
  userId: z.string(),
  restaurant: cartRestaurantSchema.nullable(),
  restaurantOpen: z.boolean().nullable(),
  items: z.array(cartItemSchema),
  itemCount: z.number(),
  subtotal: z.number(),
  total: z.number(),
  requiresAbove2000Confirmation: z.boolean(),
  guardrailsOk: z.boolean(),
  version: z.number(),
});

export const emptyInputSchema = z.object({});

export const previewOrderOutputSchema = z.object({
  confirmationId: z.string(),
  expiresAt: z.string(),
  cartId: z.string(),
  cartVersion: z.number(),
  total: z.number(),
  etaMinutes: z.number(),
  requiresAbove2000Confirmation: z.boolean(),
  restaurant: cartRestaurantSchema,
  items: z.array(
    z.object({
      dishId: z.string(),
      name: z.string(),
      vegType: z.string(),
      jainFriendly: z.boolean(),
      allergens: z.array(z.string()),
      quantity: z.number(),
      unitPrice: z.number(),
      lineTotal: z.number(),
      prepMinutes: z.number(),
    }),
  ),
});

export const placeOrderInputSchema = z.object({
  confirmationId: z.string().optional(),
  confirmation_id: z.string().optional(),
  confirmAbove2000: z.boolean().optional(),
  confirm_above_2000: z.boolean().optional(),
  acknowledgeAbove2000: z.boolean().optional(),
  acknowledge_above_2000: z.boolean().optional(),
});

export const orderStatusSchema = z.enum([
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
]);

export const orderViewSchema = z.object({
  id: z.string(),
  userId: z.string(),
  restaurant: cartRestaurantSchema,
  status: orderStatusSchema,
  total: z.number(),
  etaMinutes: z.number(),
  addressText: z.string().nullable(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  highValueAck: z.boolean(),
  placedAt: z.string(),
  cancelledAt: z.string().nullable(),
  updatedAt: z.string(),
  items: z.array(
    z.object({
      dishId: z.string(),
      name: z.string(),
      vegType: z.string(),
      jainFriendly: z.boolean(),
      allergens: z.array(z.string()),
      quantity: z.number(),
      unitPrice: z.number(),
      lineTotal: z.number(),
      prepMinutes: z.number(),
    }),
  ),
  events: z.array(
    z.object({
      status: orderStatusSchema,
      occurredAt: z.string(),
      note: z.string().nullable(),
    }),
  ),
});

export const orderIdInputSchema = z.object({
  orderId: z.string().optional(),
  order_id: z.string().optional(),
  id: z.string().optional(),
});
