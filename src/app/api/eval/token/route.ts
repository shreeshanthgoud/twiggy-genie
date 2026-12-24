import { NextResponse } from "next/server";
import { errorResponse, readJsonBody } from "@/server/api/http";
import { createEvalToken } from "@/server/services/authService";
import type { EvalTokenInput } from "@/server/services/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readJsonBody(request);
    const result = await createEvalToken(body as EvalTokenInput);
    return NextResponse.json({ token: result.token });
  } catch (error) {
    return errorResponse(error);
  }
}
