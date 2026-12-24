import { NextResponse } from "next/server";
import { errorResponse, readJsonBody } from "@/server/api/http";
import { login } from "@/server/services/authService";
import type { LoginInput } from "@/server/services/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readJsonBody(request);
    const result = await login(body as LoginInput);
    return NextResponse.json(result);
  } catch (error) {
    return errorResponse(error);
  }
}
