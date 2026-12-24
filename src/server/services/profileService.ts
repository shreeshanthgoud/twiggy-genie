import { eq } from "drizzle-orm";
import { db } from "../db/client";
import {
  profiles,
  userAllergens,
  users,
  type Allergen,
} from "../db/schema";
import { normalizeAllergensOrThrow } from "./allergens";
import { ServiceError } from "./errors";
import {
  parseInput,
  profileUpdateSchema,
  type ProfileUpdateInput,
} from "./schemas";
import type { Diet } from "./types";

export type UserProfile = {
  userId: string;
  city: string;
  addressText: string | null;
  lat: number | null;
  lng: number | null;
  diet: Diet;
  defaultBudget: number;
  allergens: Allergen[];
};

export type AccountView = {
  id: string;
  email: string | null;
  name: string | null;
  city: string;
  addressText: string | null;
  lat: number | null;
  lng: number | null;
  diet: Diet;
  defaultBudget: number;
  allergens: Allergen[];
};

export async function getProfile(userId: string): Promise<UserProfile | null> {
  const rows = await db
    .select({
      userId: profiles.userId,
      city: profiles.city,
      addressText: profiles.addressText,
      lat: profiles.lat,
      lng: profiles.lng,
      diet: profiles.diet,
      defaultBudget: profiles.defaultBudget,
      allergen: userAllergens.allergen,
    })
    .from(profiles)
    .leftJoin(userAllergens, eq(userAllergens.userId, profiles.userId))
    .where(eq(profiles.userId, userId));

  const first = rows[0];
  if (!first) return null;

  return {
    userId: first.userId,
    city: first.city,
    addressText: first.addressText,
    lat: first.lat,
    lng: first.lng,
    diet: first.diet,
    defaultBudget: first.defaultBudget,
    allergens: rows
      .map((row) => row.allergen)
      .filter((allergen): allergen is Allergen => allergen !== null),
  };
}

export async function getAccount(userId: string): Promise<AccountView | null> {
  const [user] = await db
    .select({ id: users.id, email: users.email, name: users.name })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) return null;

  const profile = await getProfile(userId);
  if (!profile) return null;

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    city: profile.city,
    addressText: profile.addressText,
    lat: profile.lat,
    lng: profile.lng,
    diet: profile.diet,
    defaultBudget: profile.defaultBudget,
    allergens: profile.allergens,
  };
}

export async function updateProfile(
  userId: string,
  input: ProfileUpdateInput,
): Promise<AccountView> {
  const parsed = parseInput(profileUpdateSchema, input);
  const existing = await getProfile(userId);
  if (!existing) {
    throw new ServiceError("NOT_FOUND", "Profile not found", 404);
  }

  const normalizedAllergens =
    parsed.allergens !== undefined
      ? normalizeAllergensOrThrow(parsed.allergens)
      : undefined;

  await db.transaction(async (tx) => {
    if (parsed.name !== undefined) {
      await tx.update(users).set({ name: parsed.name }).where(eq(users.id, userId));
    }

    const updates: Partial<typeof profiles.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (parsed.city !== undefined) updates.city = parsed.city;
    if (parsed.addressText !== undefined) updates.addressText = parsed.addressText;
    if (parsed.lat !== undefined) updates.lat = parsed.lat;
    if (parsed.lng !== undefined) updates.lng = parsed.lng;
    if (parsed.diet !== undefined) updates.diet = parsed.diet;
    if (parsed.defaultBudget !== undefined) {
      updates.defaultBudget = parsed.defaultBudget;
    }
    await tx.update(profiles).set(updates).where(eq(profiles.userId, userId));

    if (normalizedAllergens !== undefined) {
      await tx.delete(userAllergens).where(eq(userAllergens.userId, userId));
      if (normalizedAllergens.length > 0) {
        await tx.insert(userAllergens).values(
          normalizedAllergens.map((allergen) => ({ userId, allergen })),
        );
      }
    }
  });

  const updated = await getAccount(userId);
  if (!updated) {
    throw new ServiceError("NOT_FOUND", "Profile not found", 404);
  }
  return updated;
}
