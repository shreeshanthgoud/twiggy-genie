import { NextResponse } from "next/server";
import { errorResponse, requireAuth } from "@/server/api/http";
import { logout } from "@/server/services/authService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    await logout(auth.tokenId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
