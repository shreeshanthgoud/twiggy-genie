import { getCityCenter, type Coordinates } from "./geo";

export type LocationSource = "profile" | "city" | "restaurant";

export type ResolvedLocation = {
  coords: Coordinates;
  source: LocationSource;
};

type LocationProfile = {
  lat: number | null;
  lng: number | null;
  city: string;
};

export function resolveLocation(
  profile: LocationProfile | null,
  fallbackCity?: string,
  fallbackCoords?: Coordinates,
): ResolvedLocation | null {
  if (
    profile &&
    typeof profile.lat === "number" &&
    typeof profile.lng === "number" &&
    Number.isFinite(profile.lat) &&
    Number.isFinite(profile.lng)
  ) {
    return { coords: { lat: profile.lat, lng: profile.lng }, source: "profile" };
  }

  const profileCityCenter = getCityCenter(profile?.city);
  if (profileCityCenter) {
    return { coords: profileCityCenter, source: "city" };
  }

  const fallbackCityCenter = getCityCenter(fallbackCity);
  if (fallbackCityCenter) {
    return { coords: fallbackCityCenter, source: "city" };
  }

  if (fallbackCoords) {
    return { coords: { ...fallbackCoords }, source: "restaurant" };
  }

  return null;
}
