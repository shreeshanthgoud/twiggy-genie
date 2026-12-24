import { NextResponse } from "next/server";
import { errorResponse, getRequiredProfile } from "@/server/api/http";
import { clearCart, viewCart } from "@/server/services/cartService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const profile = await getRequiredProfile(request);
    const cart = await viewCart(profile.userId);
    return NextResponse.json(cart);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const profile = await getRequiredProfile(request);
    const cart = await clearCart(profile.userId);
    return NextResponse.json(cart);
  } catch (error) {
    return errorResponse(error);
  }
}
