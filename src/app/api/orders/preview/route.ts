import { NextResponse } from "next/server";
import { errorResponse, requireAuth } from "@/server/api/http";
import { previewOrder } from "@/server/services/orderService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    const preview = await previewOrder(auth.userId);
    return NextResponse.json(preview);
  } catch (error) {
    return errorResponse(error);
  }
}
