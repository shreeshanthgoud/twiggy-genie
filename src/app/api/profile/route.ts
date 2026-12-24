import { NextResponse } from "next/server";
import { errorResponse, readJsonBody, requireAuth } from "@/server/api/http";
import { updateProfile } from "@/server/services/profileService";
import type { ProfileUpdateInput } from "@/server/services/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    return NextResponse.json({ user: auth.account });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const auth = await requireAuth(request);
    const body = await readJsonBody(request);
    const user = await updateProfile(auth.userId, body as ProfileUpdateInput);
    return NextResponse.json({ user });
  } catch (error) {
    return errorResponse(error);
  }
}
