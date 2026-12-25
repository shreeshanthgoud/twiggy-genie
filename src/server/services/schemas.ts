import { z } from "zod";
import { DIETS } from "../db/schema";
import { ServiceError } from "./errors";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const EMAIL_REGEX = /^\S+@\S+\.\S+$/;

export const uuidSchema = z.string().regex(UUID_REGEX, "Invalid user id");

export const emailSchema = z
  .string()
  .trim()
  .regex(EMAIL_REGEX, "Invalid email")
  .transform((value) => value.toLowerCase());

export const signupInputSchema = z.object({
  email: emailSchema,
  password: z.string().min(8).max(200),
  name: z.string().trim().min(1).max(100).optional(),
  city: z.string().trim().min(1),
  diet: z.enum(DIETS),
  allergens: z.array(z.string()).optional().default([]),
  addressText: z.string().trim().min(1).nullable().optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  defaultBudget: z.number().int().min(0).optional().default(500),
});

export type SignupInput = z.input<typeof signupInputSchema>;

export const loginInputSchema = z.object({
  email: emailSchema,
  password: z.string().min(1),
});

export type LoginInput = z.input<typeof loginInputSchema>;

export const evalTokenInputSchema = z.object({
  diet: z.enum(DIETS),
  allergens: z.array(z.string()).optional().default([]),
  city: z.string().trim().min(1),
  budget: z.number().int().min(0).optional().default(500),
});

export type EvalTokenInput = z.input<typeof evalTokenInputSchema>;

export const profileUpdateSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  city: z.string().trim().min(1).optional(),
  addressText: z.string().trim().min(1).nullable().optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  diet: z.enum(DIETS).optional(),
  allergens: z.array(z.string()).optional(),
  defaultBudget: z.number().int().min(0).optional(),
});

export type ProfileUpdateInput = z.input<typeof profileUpdateSchema>;

export const placeOrderInputSchema = z.object({
  confirmationId: uuidSchema,
  confirmAbove2000: z.boolean().optional().default(false),
});

export type PlaceOrderInput = z.input<typeof placeOrderInputSchema>;

export const searchFiltersSchema = z.object({
  city: z.string().trim().min(1).optional(),
  cuisine: z.string().trim().min(1).optional(),
  q: z.string().trim().min(1).optional(),
  vegOnly: z.boolean().optional().default(false),
  maxPrice: z.number().int().min(0).optional(),
  minRating: z.number().min(0).max(5).optional(),
  maxEtaMinutes: z.number().int().positive().optional(),
  openNow: z.boolean().optional().default(false),
  limit: z.number().int().min(1).max(50).optional().default(20),
  offset: z.number().int().min(0).optional().default(0),
});

export type SearchFiltersInput = z.input<typeof searchFiltersSchema>;
export type SearchFilters = z.output<typeof searchFiltersSchema>;

export const restaurantIdSchema = z.string().regex(/^R\d{3}$/, "Invalid restaurant id");

export const dishIdSchema = z.string().regex(/^D\d{4}$/, "Invalid dish id");

export const addToCartInputSchema = z.object({
  dishId: dishIdSchema,
  quantity: z.number().int().min(0).max(99).optional().default(1),
  replaceDishId: dishIdSchema.optional(),
});

export type AddToCartInput = z.input<typeof addToCartInputSchema>;

export const updateCartItemInputSchema = z.object({
  quantity: z.number().int().min(0).max(99),
});

export type UpdateCartItemInput = z.input<typeof updateCartItemInputSchema>;

export function parseInput<T extends z.ZodType>(
  schema: T,
  data: unknown,
): z.output<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new ServiceError("BAD_REQUEST", "Invalid input", 400, result.error.issues);
  }
  return result.data;
}
