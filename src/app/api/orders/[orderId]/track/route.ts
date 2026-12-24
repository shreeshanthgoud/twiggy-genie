import { NextResponse } from "next/server";
import { errorResponse, requireAuth } from "@/server/api/http";
import { trackOrder } from "@/server/services/orderService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ orderId: string }> },
) {
  try {
    const auth = await requireAuth(request);
    const { orderId } = await context.params;
    const order = await trackOrder(auth.userId, orderId);
    return NextResponse.json({ order });
  } catch (error) {
    return errorResponse(error);
  }
}
