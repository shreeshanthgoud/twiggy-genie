import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export const ALLERGENS = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
] as const;
export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export const CART_STATUSES = ["ACTIVE", "CONVERTED", "ABANDONED"] as const;
export const ORDER_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
] as const;
export const TOKEN_KINDS = ["session", "mcp", "eval"] as const;

export type Allergen = (typeof ALLERGENS)[number];
export type VegType = (typeof VEG_TYPES)[number];

export const dietEnum = pgEnum("diet", DIETS);
export const allergenEnum = pgEnum("allergen", ALLERGENS);
export const vegTypeEnum = pgEnum("veg_type", VEG_TYPES);
export const cartStatusEnum = pgEnum("cart_status", CART_STATUSES);
export const orderStatusEnum = pgEnum("order_status", ORDER_STATUSES);
export const tokenKindEnum = pgEnum("token_kind", TOKEN_KINDS);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").unique(),
  passwordHash: text("password_hash"),
  name: text("name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const profiles = pgTable("profiles", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  city: text("city").notNull(),
  addressText: text("address_text"),
  lat: doublePrecision("lat"),
  lng: doublePrecision("lng"),
  diet: dietEnum("diet").notNull(),
  defaultBudget: integer("default_budget").notNull().default(500),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const userAllergens = pgTable(
  "user_allergens",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    allergen: allergenEnum("allergen").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.allergen] })],
);

export const authTokens = pgTable(
  "auth_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    kind: tokenKindEnum("kind").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("auth_tokens_user_id_idx").on(t.userId)],
);

export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    description: text("description").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    rating: doublePrecision("rating").notNull(),
    openHours: text("open_hours").notNull(),
    isOpen: boolean("is_open").notNull(),
    priceBand: integer("price_band").notNull(),
  },
  (t) => [
    index("restaurants_city_idx").on(t.city),
    index("restaurants_cuisine_idx").on(t.cuisine),
    check("restaurants_price_band_check", sql`${t.priceBand} between 1 and 4`),
    check("restaurants_rating_check", sql`${t.rating} between 0 and 5`),
  ],
);

export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    vegType: vegTypeEnum("veg_type").notNull(),
    jainFriendly: boolean("jain_friendly").notNull(),
    spiceLevel: integer("spice_level").notNull(),
    price: integer("price").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: doublePrecision("rating").notNull(),
  },
  (t) => [
    index("dishes_restaurant_id_idx").on(t.restaurantId),
    index("dishes_veg_type_idx").on(t.vegType),
    check("dishes_spice_level_check", sql`${t.spiceLevel} between 0 and 5`),
    check("dishes_price_check", sql`${t.price} >= 0`),
    check("dishes_prep_minutes_check", sql`${t.prepMinutes} > 0`),
    check("dishes_rating_check", sql`${t.rating} between 0 and 5`),
  ],
);

export const dishAllergens = pgTable(
  "dish_allergens",
  {
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id, { onDelete: "cascade" }),
    allergen: allergenEnum("allergen").notNull(),
  },
  (t) => [primaryKey({ columns: [t.dishId, t.allergen] })],
);

export const carts = pgTable(
  "carts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id").references(() => restaurants.id, {
      onDelete: "restrict",
    }),
    status: cartStatusEnum("status").notNull().default("ACTIVE"),
    version: integer("version").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("carts_one_active_per_user_idx")
      .on(t.userId)
      .where(sql`${t.status} = 'ACTIVE'`),
    index("carts_user_id_idx").on(t.userId),
  ],
);

export const cartItems = pgTable(
  "cart_items",
  {
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id, { onDelete: "restrict" }),
    quantity: integer("quantity").notNull(),
    unitPrice: integer("unit_price").notNull(),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.cartId, t.dishId] }),
    check("cart_items_quantity_check", sql`${t.quantity} > 0`),
    check("cart_items_unit_price_check", sql`${t.unitPrice} >= 0`),
  ],
);

export const confirmations = pgTable(
  "confirmations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    cartVersion: integer("cart_version").notNull(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "restrict" }),
    total: integer("total").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    highValue: boolean("high_value").notNull().default(false),
    itemsSnapshot: jsonb("items_snapshot").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("confirmations_user_id_idx").on(t.userId),
    index("confirmations_cart_id_idx").on(t.cartId),
  ],
);

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "restrict" }),
    status: orderStatusEnum("status").notNull().default("PLACED"),
    total: integer("total").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    addressText: text("address_text"),
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    highValueAck: boolean("high_value_ack").notNull().default(false),
    placedAt: timestamp("placed_at", { withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("orders_user_id_idx").on(t.userId),
    index("orders_placed_at_idx").on(t.placedAt),
    check("orders_total_check", sql`${t.total} >= 0`),
  ],
);

export const orderItems = pgTable(
  "order_items",
  {
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    dishId: text("dish_id").notNull(),
    nameSnapshot: text("name_snapshot").notNull(),
    vegTypeSnapshot: vegTypeEnum("veg_type_snapshot").notNull(),
    jainFriendlySnapshot: boolean("jain_friendly_snapshot").notNull(),
    allergensSnapshot: jsonb("allergens_snapshot").$type<string[]>().notNull().default([]),
    quantity: integer("quantity").notNull(),
    unitPrice: integer("unit_price").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    lineTotal: integer("line_total").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.orderId, t.dishId] }),
    check("order_items_quantity_check", sql`${t.quantity} > 0`),
  ],
);

export const orderEvents = pgTable(
  "order_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    status: orderStatusEnum("status").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
    note: text("note"),
  },
  (t) => [index("order_events_order_id_idx").on(t.orderId)],
);
