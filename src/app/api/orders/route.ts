import { NextResponse } from "next/server";
import { errorResponse, readJsonBody, requireAuth } from "@/server/api/http";
import { placeOrder } from "@/server/services/orderService";
import type { PlaceOrderInput } from "@/server/services/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    const body = await readJsonBody(request);
    const order = await placeOrder(auth.userId, body as PlaceOrderInput);
    return NextResponse.json({ order }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
