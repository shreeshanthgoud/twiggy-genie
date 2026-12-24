import { randomUUID } from "node:crypto";
import { issueAuthToken } from "../../src/server/services/authService";
import { db } from "../../src/server/db/client";
import {
  profiles,
  userAllergens,
  users,
  type Allergen,
} from "../../src/server/db/schema";
import type { Diet } from "../../src/server/services/types";

export type CreateUserInput = {
  diet: Diet;
  city: string;
  allergens?: Allergen[];
  lat?: number | null;
  lng?: number | null;
  budget?: number;
};

export async function createUser(input: CreateUserInput): Promise<string> {
  const email = `test-${randomUUID()}@example.local`;
  const [user] = await db.insert(users).values({ email, name: "Test User" }).returning();
  if (!user) throw new Error("Failed to create test user");

  await db.insert(profiles).values({
    userId: user.id,
    city: input.city,
    diet: input.diet,
    defaultBudget: input.budget ?? 500,
    lat: input.lat ?? null,
    lng: input.lng ?? null,
  });

  if (input.allergens && input.allergens.length > 0) {
    await db.insert(userAllergens).values(
      input.allergens.map((allergen) => ({ userId: user.id, allergen })),
    );
  }

  return user.id;
}

export async function createApiToken(userId: string): Promise<string> {
  const { token } = await issueAuthToken(userId, "session");
  return token;
}
