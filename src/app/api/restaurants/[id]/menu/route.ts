import { NextResponse } from "next/server";
import { errorResponse, getOptionalProfile } from "@/server/api/http";
import { getMenu } from "@/server/services/restaurantService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const profile = await getOptionalProfile(request);
    const result = await getMenu(id, profile);
    return NextResponse.json(result);
  } catch (error) {
    return errorResponse(error);
  }
}
