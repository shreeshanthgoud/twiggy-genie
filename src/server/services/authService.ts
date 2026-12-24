import {
  createHash,
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { eq } from "drizzle-orm";
import { db } from "../db/client";
import {
  authTokens,
  profiles,
  userAllergens,
  users,
} from "../db/schema";
import { normalizeAllergensOrThrow } from "./allergens";
import { ServiceError } from "./errors";
import { getAccount, type AccountView } from "./profileService";
import {
  evalTokenInputSchema,
  loginInputSchema,
  parseInput,
  signupInputSchema,
  type EvalTokenInput,
  type LoginInput,
  type SignupInput,
} from "./schemas";
import type { TokenKind } from "./types";

const scrypt = promisify(scryptCallback);
const SCRYPT_KEY_LENGTH = 64;
const TOKEN_TTL_DAYS = 30;

function tokenExpiry(now: Date = new Date()): Date {
  const raw = Number.parseInt(process.env.AUTH_TOKEN_TTL_DAYS ?? "", 10);
  const days = Number.isFinite(raw) && raw > 0 ? raw : TOKEN_TTL_DAYS;
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = (await scrypt(password, salt, SCRYPT_KEY_LENGTH)) as Buffer;
  return `scrypt$${salt.toString("hex")}$${derived.toString("hex")}`;
}

export async function verifyPassword(
  password: string,
  storedHash: string,
): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const salt = Buffer.from(parts[1], "hex");
  const expected = Buffer.from(parts[2], "hex");
  if (salt.length === 0 || expected.length === 0) return false;
  const derived = (await scrypt(password, salt, expected.length)) as Buffer;
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

export function generateRawToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function issueAuthToken(
  userId: string,
  kind: TokenKind,
): Promise<{ token: string; tokenId: string; expiresAt: Date }> {
  const token = generateRawToken();
  const expiresAt = tokenExpiry();
  const [row] = await db
    .insert(authTokens)
    .values({
      userId,
      tokenHash: hashToken(token),
      kind,
      expiresAt,
    })
    .returning({ id: authTokens.id });
  if (!row) {
    throw new ServiceError("BAD_REQUEST", "Unable to issue token", 500);
  }
  return { token, tokenId: row.id, expiresAt };
}

export async function authenticateToken(
  rawToken: string,
): Promise<{ userId: string; tokenId: string; kind: TokenKind } | null> {
  if (!rawToken) return null;
  const [row] = await db
    .select()
    .from(authTokens)
    .where(eq(authTokens.tokenHash, hashToken(rawToken)))
    .limit(1);
  if (!row) return null;
  if (row.revokedAt) return null;
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) return null;
  return { userId: row.userId, tokenId: row.id, kind: row.kind };
}

function isUniqueViolation(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== "object" || depth > 4) return false;
  const candidate = error as {
    code?: string;
    message?: string;
    constraint?: string;
    cause?: unknown;
  };
  if (
    candidate.code === "23505" ||
    candidate.constraint === "users_email_unique" ||
    (typeof candidate.message === "string" &&
      candidate.message.toLowerCase().includes("duplicate key"))
  ) {
    return true;
  }
  return isUniqueViolation(candidate.cause, depth + 1);
}

export async function signup(
  input: SignupInput,
): Promise<{ token: string; user: AccountView }> {
  const parsed = parseInput(signupInputSchema, input);
  const allergens = normalizeAllergensOrThrow(parsed.allergens);
  const passwordHash = await hashPassword(parsed.password);

  let userId: string;
  try {
    userId = await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          email: parsed.email,
          passwordHash,
          name: parsed.name ?? null,
        })
        .returning({ id: users.id });
      if (!user) {
        throw new ServiceError("BAD_REQUEST", "Unable to create user", 500);
      }

      await tx.insert(profiles).values({
        userId: user.id,
        city: parsed.city,
        addressText: parsed.addressText ?? null,
        lat: parsed.lat ?? null,
        lng: parsed.lng ?? null,
        diet: parsed.diet,
        defaultBudget: parsed.defaultBudget,
      });

      if (allergens.length > 0) {
        await tx.insert(userAllergens).values(
          allergens.map((allergen) => ({ userId: user.id, allergen })),
        );
      }

      return user.id;
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ServiceError("EMAIL_TAKEN", "Email is already registered", 409);
    }
    throw error;
  }

  const issued = await issueAuthToken(userId, "session");
  const account = await getAccount(userId);
  if (!account) {
    throw new ServiceError("BAD_REQUEST", "Unable to load account", 500);
  }
  return { token: issued.token, user: account };
}

export async function login(
  input: LoginInput,
): Promise<{ token: string; user: AccountView }> {
  const parsed = parseInput(loginInputSchema, input);
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, parsed.email))
    .limit(1);

  if (!user || !user.passwordHash) {
    throw new ServiceError("INVALID_CREDENTIALS", "Invalid email or password", 401);
  }
  const valid = await verifyPassword(parsed.password, user.passwordHash);
  if (!valid) {
    throw new ServiceError("INVALID_CREDENTIALS", "Invalid email or password", 401);
  }

  const issued = await issueAuthToken(user.id, "session");
  const account = await getAccount(user.id);
  if (!account) {
    throw new ServiceError("BAD_REQUEST", "Unable to load account", 500);
  }
  return { token: issued.token, user: account };
}

export async function logout(tokenId: string): Promise<void> {
  await db
    .update(authTokens)
    .set({ revokedAt: new Date() })
    .where(eq(authTokens.id, tokenId));
}

export async function createEvalToken(
  input: EvalTokenInput,
): Promise<{ token: string }> {
  const parsed = parseInput(evalTokenInputSchema, input);
  const allergens = normalizeAllergensOrThrow(parsed.allergens);

  const userId = await db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({
        email: null,
        passwordHash: null,
        name: "Eval User",
      })
      .returning({ id: users.id });
    if (!user) {
      throw new ServiceError("BAD_REQUEST", "Unable to create eval user", 500);
    }

    await tx.insert(profiles).values({
      userId: user.id,
      city: parsed.city,
      diet: parsed.diet,
      defaultBudget: parsed.budget,
    });

    if (allergens.length > 0) {
      await tx.insert(userAllergens).values(
        allergens.map((allergen) => ({ userId: user.id, allergen })),
      );
    }

    return user.id;
  });

  const issued = await issueAuthToken(userId, "eval");
  return { token: issued.token };
}
