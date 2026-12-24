import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, db } from "../src/server/db/client";
import { authTokens, userAllergens, users } from "../src/server/db/schema";
import {
  hashPassword,
  hashToken,
  verifyPassword,
} from "../src/server/services/authService";
import { POST as signupPOST } from "../src/app/api/auth/signup/route";
import { POST as loginPOST } from "../src/app/api/auth/login/route";
import { POST as logoutPOST } from "../src/app/api/auth/logout/route";
import {
  GET as profileGET,
  PATCH as profilePATCH,
} from "../src/app/api/profile/route";
import { POST as evalTokenPOST } from "../src/app/api/eval/token/route";
import { GET as cartGET } from "../src/app/api/cart/route";

afterAll(async () => {
  await closeDb();
});

type AccountBody = {
  id: string;
  email: string | null;
  name: string | null;
  city: string;
  addressText: string | null;
  lat: number | null;
  lng: number | null;
  diet: string;
  defaultBudget: number;
  allergens: string[];
};

type AuthBody = { token: string; user: AccountBody };
type ErrorBody = { error: { code: string; message: string; details?: unknown } };

function jsonRequest(
  url: string,
  options: { method?: string; body?: unknown; token?: string } = {},
): Request {
  const headers = new Headers();
  if (options.token) headers.set("authorization", `Bearer ${options.token}`);
  let body: string | undefined;
  if (options.body !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(options.body);
  }
  return new Request(url, { method: options.method ?? "POST", headers, body });
}

function authenticatedGet(url: string, token: string): Request {
  return new Request(url, {
    method: "GET",
    headers: { authorization: `Bearer ${token}` },
  });
}

describe("signup, login, profile and hashed credentials", () => {
  it("signs up, stores hashed password and hashed token, normalizes allergens, and serves profile", async () => {
    const email = `Auth-${randomUUID()}@Example.Test`;
    const password = "Str0ngPass!";
    const signupResponse = await signupPOST(
      jsonRequest("http://localhost/api/auth/signup", {
        body: {
          email,
          password,
          name: "Asha",
          city: "Bengaluru",
          diet: "veg",
          allergens: ["peanuts", "milk", "nuts"],
          defaultBudget: 450,
          addressText: "MG Road",
        },
      }),
    );
    expect(signupResponse.status).toBe(201);
    const body = (await signupResponse.json()) as AuthBody;
    expect(typeof body.token).toBe("string");
    expect(body.token.length).toBeGreaterThan(20);
    expect(body.user.email).toBe(email.toLowerCase());
    expect(body.user.name).toBe("Asha");
    expect(body.user.diet).toBe("veg");
    expect(body.user.defaultBudget).toBe(450);
    expect(body.user.allergens).toEqual(["dairy", "peanut", "tree_nut"]);
    expect(JSON.stringify(body)).not.toContain("password");

    const [userRow] = await db
      .select()
      .from(users)
      .where(eq(users.id, body.user.id))
      .limit(1);
    expect(userRow?.passwordHash).toBeTruthy();
    expect(userRow?.passwordHash?.startsWith("scrypt$")).toBe(true);
    expect(userRow?.passwordHash).not.toBe(password);
    expect(await verifyPassword(password, userRow?.passwordHash ?? "")).toBe(true);
    expect(await verifyPassword("wrong-password", userRow?.passwordHash ?? "")).toBe(false);

    const [tokenRow] = await db
      .select()
      .from(authTokens)
      .where(eq(authTokens.userId, body.user.id))
      .limit(1);
    expect(tokenRow).toBeDefined();
    expect(tokenRow?.tokenHash).toBe(hashToken(body.token));
    expect(tokenRow?.tokenHash).not.toBe(body.token);
    expect(tokenRow?.kind).toBe("session");
    expect(tokenRow?.revokedAt).toBeNull();

    const profileResponse = await profileGET(
      authenticatedGet("http://localhost/api/profile", body.token),
    );
    expect(profileResponse.status).toBe(200);
    const profileBody = (await profileResponse.json()) as { user: AccountBody };
    expect(profileBody.user.id).toBe(body.user.id);
    expect(profileBody.user.allergens).toEqual(["dairy", "peanut", "tree_nut"]);
    expect(profileBody.user.addressText).toBe("MG Road");

    expect(
      (await profileGET(new Request("http://localhost/api/profile"))).status,
    ).toBe(401);
    expect(
      (await profileGET(authenticatedGet("http://localhost/api/profile", "bad-token"))).status,
    ).toBe(401);

    const updateResponse = await profilePATCH(
      jsonRequest("http://localhost/api/profile", {
        method: "PATCH",
        token: body.token,
        body: {
          name: "Asha Rao",
          city: "Mumbai",
          allergens: ["peanuts", "milk"],
          lat: 19.076,
          lng: 72.8777,
          defaultBudget: 600,
        },
      }),
    );
    expect(updateResponse.status).toBe(200);
    const updated = (await updateResponse.json()) as { user: AccountBody };
    expect(updated.user.name).toBe("Asha Rao");
    expect(updated.user.city).toBe("Mumbai");
    expect(updated.user.lat).toBe(19.076);
    expect(updated.user.lng).toBe(72.8777);
    expect(updated.user.defaultBudget).toBe(600);
    expect(updated.user.allergens).toEqual(["dairy", "peanut"]);

    const persistedAllergens = await db
      .select()
      .from(userAllergens)
      .where(eq(userAllergens.userId, body.user.id));
    expect(persistedAllergens.map((row) => row.allergen).sort()).toEqual([
      "dairy",
      "peanut",
    ]);

    const badUpdate = await profilePATCH(
      jsonRequest("http://localhost/api/profile", {
        method: "PATCH",
        token: body.token,
        body: { allergens: ["mystery"] },
      }),
    );
    expect(badUpdate.status).toBe(400);
    expect(((await badUpdate.json()) as ErrorBody).error.code).toBe("BAD_REQUEST");
    const afterBad = await profileGET(
      authenticatedGet("http://localhost/api/profile", body.token),
    );
    const afterBadBody = (await afterBad.json()) as { user: AccountBody };
    expect(afterBadBody.user.allergens).toEqual(["dairy", "peanut"]);
  });

  it("logs in, rejects bad credentials, and logout revokes only that token", async () => {
    const email = `login-${randomUUID()}@example.test`;
    const password = "An0therPass!";
    const signupResponse = await signupPOST(
      jsonRequest("http://localhost/api/auth/signup", {
        body: {
          email,
          password,
          city: "Pune",
          diet: "jain",
        },
      }),
    );
    expect(signupResponse.status).toBe(201);
    const signupBody = (await signupResponse.json()) as AuthBody;

    const duplicate = await signupPOST(
      jsonRequest("http://localhost/api/auth/signup", {
        body: {
          email: email.toUpperCase(),
          password,
          city: "Pune",
          diet: "veg",
        },
      }),
    );
    expect(duplicate.status).toBe(409);
    expect(((await duplicate.json()) as ErrorBody).error.code).toBe("EMAIL_TAKEN");

    const loginResponse = await loginPOST(
      jsonRequest("http://localhost/api/auth/login", {
        body: { email, password },
      }),
    );
    expect(loginResponse.status).toBe(200);
    const loginBody = (await loginResponse.json()) as AuthBody;
    expect(loginBody.token).not.toBe(signupBody.token);
    expect(loginBody.user.id).toBe(signupBody.user.id);

    const badPassword = await loginPOST(
      jsonRequest("http://localhost/api/auth/login", {
        body: { email, password: "wrong-password" },
      }),
    );
    expect(badPassword.status).toBe(401);
    expect(((await badPassword.json()) as ErrorBody).error.code).toBe(
      "INVALID_CREDENTIALS",
    );

    const unknownEmail = await loginPOST(
      jsonRequest("http://localhost/api/auth/login", {
        body: { email: `nobody-${randomUUID()}@example.test`, password },
      }),
    );
    expect(unknownEmail.status).toBe(401);

    const logoutResponse = await logoutPOST(
      jsonRequest("http://localhost/api/auth/logout", {
        token: loginBody.token,
        method: "POST",
      }),
    );
    expect(logoutResponse.status).toBe(200);
    expect(
      (await profileGET(authenticatedGet("http://localhost/api/profile", loginBody.token)))
        .status,
    ).toBe(401);
    expect(
      (await profileGET(authenticatedGet("http://localhost/api/profile", signupBody.token)))
        .status,
    ).toBe(200);

    const invalidSignups = [
      { email: `x-${randomUUID()}@example.test`, password: "short", city: "Pune", diet: "veg" },
      { email: `x-${randomUUID()}@example.test`, password, city: "Pune", diet: "keto" },
      { email: `x-${randomUUID()}@example.test`, password, city: "Pune", diet: "veg", allergens: ["mystery"] },
      { email: "not-an-email", password, city: "Pune", diet: "veg" },
    ];
    for (const payload of invalidSignups) {
      const response = await signupPOST(
        jsonRequest("http://localhost/api/auth/signup", { body: payload }),
      );
      expect(response.status).toBe(400);
    }
  });

  it("hashes passwords with unique salts", async () => {
    const first = await hashPassword("same-password");
    const second = await hashPassword("same-password");
    expect(first).not.toBe(second);
    expect(await verifyPassword("same-password", first)).toBe(true);
    expect(await verifyPassword("same-password", second)).toBe(true);
  });
});

describe("POST /api/eval/token", () => {
  it("creates fresh users and returns only a bearer token with normalized profile", async () => {
    const body = {
      diet: "veg",
      allergens: ["peanuts", "nuts"],
      city: "Bengaluru",
      budget: 500,
    };
    const responseA = await evalTokenPOST(
      jsonRequest("http://localhost/api/eval/token", { body }),
    );
    expect(responseA.status).toBe(200);
    const jsonA = (await responseA.json()) as { token: string };
    expect(Object.keys(jsonA)).toEqual(["token"]);
    expect(typeof jsonA.token).toBe("string");

    const profileA = await profileGET(
      authenticatedGet("http://localhost/api/profile", jsonA.token),
    );
    expect(profileA.status).toBe(200);
    const accountA = ((await profileA.json()) as { user: AccountBody }).user;
    expect(accountA.diet).toBe("veg");
    expect(accountA.city).toBe("Bengaluru");
    expect(accountA.defaultBudget).toBe(500);
    expect(accountA.allergens).toEqual(["peanut", "tree_nut"]);
    expect(accountA.email).toBeNull();

    const [tokenRow] = await db
      .select()
      .from(authTokens)
      .where(eq(authTokens.tokenHash, hashToken(jsonA.token)))
      .limit(1);
    expect(tokenRow?.kind).toBe("eval");
    expect(tokenRow?.tokenHash).not.toBe(jsonA.token);

    const cartResponse = await cartGET(
      authenticatedGet("http://localhost/api/cart", jsonA.token),
    );
    expect(cartResponse.status).toBe(200);

    const responseB = await evalTokenPOST(
      jsonRequest("http://localhost/api/eval/token", { body }),
    );
    const jsonB = (await responseB.json()) as { token: string };
    expect(jsonB.token).not.toBe(jsonA.token);
    const profileB = await profileGET(
      authenticatedGet("http://localhost/api/profile", jsonB.token),
    );
    const accountB = ((await profileB.json()) as { user: AccountBody }).user;
    expect(accountB.id).not.toBe(accountA.id);

    const defaults = await evalTokenPOST(
      jsonRequest("http://localhost/api/eval/token", {
        body: { diet: "jain", city: "Mumbai" },
      }),
    );
    expect(defaults.status).toBe(200);
    const defaultToken = ((await defaults.json()) as { token: string }).token;
    const defaultProfile = await profileGET(
      authenticatedGet("http://localhost/api/profile", defaultToken),
    );
    const defaultAccount = ((await defaultProfile.json()) as { user: AccountBody }).user;
    expect(defaultAccount.defaultBudget).toBe(500);
    expect(defaultAccount.allergens).toEqual([]);
  });

  it("rejects unknown allergens, missing fields and invalid diets", async () => {
    const cases = [
      { diet: "veg", allergens: ["mystery"], city: "Bengaluru", budget: 500 },
      { diet: "keto", allergens: [], city: "Bengaluru", budget: 500 },
      { diet: "veg", allergens: [], budget: 500 },
      { diet: "veg", allergens: [], city: "Bengaluru", budget: -1 },
    ];
    for (const payload of cases) {
      const response = await evalTokenPOST(
        jsonRequest("http://localhost/api/eval/token", { body: payload }),
      );
      expect(response.status).toBe(400);
    }
  });
});
