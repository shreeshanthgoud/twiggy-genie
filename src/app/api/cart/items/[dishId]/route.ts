import { NextResponse } from "next/server";
import { errorResponse, getRequiredProfile, readJsonBody } from "@/server/api/http";
import { removeCartItem, updateCartItem } from "@/server/services/cartService";
import { parseInput, updateCartItemInputSchema } from "@/server/services/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ dishId: string }> },
) {
  try {
    const profile = await getRequiredProfile(request);
    const { dishId } = await context.params;
    const body = await readJsonBody(request);
    const input = parseInput(updateCartItemInputSchema, body);
    const cart = await updateCartItem(profile.userId, dishId, input);
    return NextResponse.json({ cart });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ dishId: string }> },
) {
  try {
    const profile = await getRequiredProfile(request);
    const { dishId } = await context.params;
    const cart = await removeCartItem(profile.userId, dishId);
    return NextResponse.json({ cart });
  } catch (error) {
    return errorResponse(error);
  }
}
