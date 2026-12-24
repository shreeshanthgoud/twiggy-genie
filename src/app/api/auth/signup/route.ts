import { NextResponse } from "next/server";
import { errorResponse, readJsonBody } from "@/server/api/http";
import { signup } from "@/server/services/authService";
import type { SignupInput } from "@/server/services/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readJsonBody(request);
    const result = await signup(body as SignupInput);
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
