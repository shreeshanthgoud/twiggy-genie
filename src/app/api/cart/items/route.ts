import { NextResponse } from "next/server";
import { errorResponse, getRequiredProfile, readJsonBody } from "@/server/api/http";
import { addToCart } from "@/server/services/cartService";
import { addToCartInputSchema, parseInput } from "@/server/services/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const profile = await getRequiredProfile(request);
    const body = await readJsonBody(request);
    const input = parseInput(addToCartInputSchema, body);
    const cart = await addToCart(profile.userId, input);
    return NextResponse.json({ cart }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
