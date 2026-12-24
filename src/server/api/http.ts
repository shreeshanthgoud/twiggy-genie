import { NextResponse } from "next/server";
import { authenticateToken } from "../services/authService";
import { ServiceError } from "../services/errors";
import {
  getAccount,
  getProfile,
  type AccountView,
  type UserProfile,
} from "../services/profileService";

export function errorResponse(error: unknown): NextResponse {
  if (error instanceof ServiceError) {
    return NextResponse.json(
      {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
        },
      },
      { status: error.status },
    );
  }
  console.error(error);
  return NextResponse.json(
    { error: { code: "INTERNAL_ERROR", message: "Internal server error" } },
    { status: 500 },
  );
}

export async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new ServiceError("BAD_REQUEST", "Invalid JSON body", 400);
  }
}

export function getBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

async function resolveProfileFromToken(token: string): Promise<UserProfile> {
  const auth = await authenticateToken(token);
  if (!auth) {
    throw new ServiceError("UNAUTHORIZED", "Invalid or expired token", 401);
  }
  const profile = await getProfile(auth.userId);
  if (!profile) {
    throw new ServiceError("PROFILE_REQUIRED", "User profile not found", 400);
  }
  return profile;
}

export async function getOptionalProfile(request: Request): Promise<UserProfile | null> {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const token = getBearerToken(request);
  if (!token) {
    throw new ServiceError("UNAUTHORIZED", "Invalid Authorization header", 401);
  }
  return resolveProfileFromToken(token);
}

export async function getRequiredProfile(request: Request): Promise<UserProfile> {
  const token = getBearerToken(request);
  if (!token) {
    throw new ServiceError("UNAUTHORIZED", "Missing bearer token", 401);
  }
  return resolveProfileFromToken(token);
}

export async function requireAuth(request: Request): Promise<{
  userId: string;
  tokenId: string;
  tokenKind: string;
  account: AccountView;
}> {
  const token = getBearerToken(request);
  if (!token) {
    throw new ServiceError("UNAUTHORIZED", "Missing bearer token", 401);
  }
  const auth = await authenticateToken(token);
  if (!auth) {
    throw new ServiceError("UNAUTHORIZED", "Invalid or expired token", 401);
  }
  const account = await getAccount(auth.userId);
  if (!account) {
    throw new ServiceError("UNAUTHORIZED", "Unknown user", 401);
  }
  return {
    userId: auth.userId,
    tokenId: auth.tokenId,
    tokenKind: auth.kind,
    account,
  };
}
