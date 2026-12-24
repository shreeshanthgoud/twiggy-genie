import { NextResponse } from "next/server";
import { errorResponse, getOptionalProfile } from "@/server/api/http";
import { parseInput, searchFiltersSchema } from "@/server/services/schemas";
import { searchRestaurants } from "@/server/services/restaurantService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function readString(params: URLSearchParams, key: string): string | undefined {
  const value = params.get(key);
  if (value === null) return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function readBoolean(
  params: URLSearchParams,
  key: string,
): boolean | string | undefined {
  const value = readString(params, key);
  if (value === undefined) return undefined;
  if (/^(true|1)$/i.test(value)) return true;
  if (/^(false|0)$/i.test(value)) return false;
  return value;
}

function readNumber(params: URLSearchParams, key: string): number | undefined {
  const value = readString(params, key);
  if (value === undefined) return undefined;
  return Number(value);
}

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const raw = {
      city: readString(params, "city"),
      cuisine: readString(params, "cuisine"),
      q: readString(params, "q"),
      vegOnly: readBoolean(params, "vegOnly"),
      maxPrice: readNumber(params, "maxPrice"),
      minRating: readNumber(params, "minRating"),
      maxEtaMinutes: readNumber(params, "maxEtaMinutes"),
      openNow: readBoolean(params, "openNow"),
      limit: readNumber(params, "limit"),
      offset: readNumber(params, "offset"),
    };
    const filters = parseInput(searchFiltersSchema, raw);
    const profile = await getOptionalProfile(request);
    const result = await searchRestaurants(filters, profile);
    return NextResponse.json(result);
  } catch (error) {
    return errorResponse(error);
  }
}
