export type Coordinates = {
  lat: number;
  lng: number;
};

const CITY_CENTER_ENTRIES: Record<string, Coordinates> = {
  bengaluru: { lat: 12.9716, lng: 77.5946 },
  mumbai: { lat: 19.076, lng: 72.8777 },
  delhi: { lat: 28.6139, lng: 77.209 },
  hyderabad: { lat: 17.385, lng: 78.4867 },
  chennai: { lat: 13.0827, lng: 80.2707 },
  pune: { lat: 18.5204, lng: 73.8567 },
};

export const CITY_CENTERS: Readonly<Record<string, Coordinates>> = Object.freeze(
  CITY_CENTER_ENTRIES,
);

export function getCityCenter(city: string | null | undefined): Coordinates | null {
  if (!city) return null;
  const center = CITY_CENTERS[city.trim().toLowerCase()];
  return center ? { ...center } : null;
}

export function getDeliverySpeedKmh(): number {
  const parsed = Number.parseFloat(process.env.DELIVERY_SPEED_KMH ?? "");
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 20;
}

const EARTH_RADIUS_KM = 6371;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function haversineKm(from: Coordinates, to: Coordinates): number {
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const lat1 = toRadians(from.lat);
  const lat2 = toRadians(to.lat);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function travelMinutes(distanceKm: number, speedKmh: number = getDeliverySpeedKmh()): number {
  if (distanceKm <= 0) return 0;
  return Math.ceil((distanceKm / speedKmh) * 60);
}

export function roundKm(distanceKm: number): number {
  return Math.round(distanceKm * 100) / 100;
}

export function computeEtaMinutes(prepMinutes: number, travel: number): number {
  return prepMinutes + travel;
}
