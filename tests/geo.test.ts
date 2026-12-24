import { describe, expect, it } from "vitest";
import {
  CITY_CENTERS,
  computeEtaMinutes,
  getCityCenter,
  haversineKm,
  roundKm,
  travelMinutes,
} from "../src/server/services/geo";

describe("geo and ETA", () => {
  it("has centers for all six dataset cities", () => {
    for (const city of ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"]) {
      expect(getCityCenter(city)).not.toBeNull();
      expect(getCityCenter(city.toLowerCase())).not.toBeNull();
      expect(getCityCenter(city.toUpperCase())).not.toBeNull();
      expect(getCityCenter(`  ${city}  `)).not.toBeNull();
    }
    expect(Object.keys(CITY_CENTERS)).toHaveLength(6);
    expect(getCityCenter("Unknown")).toBeNull();
    expect(getCityCenter(null)).toBeNull();
  });

  it("computes haversine distance", () => {
    const km = haversineKm({ lat: 0, lng: 0 }, { lat: 0, lng: 1 });
    expect(km).toBeGreaterThan(111);
    expect(km).toBeLessThan(111.5);
    expect(haversineKm({ lat: 12.9716, lng: 77.5946 }, { lat: 12.9716, lng: 77.5946 })).toBe(0);
    expect(roundKm(12.3456)).toBe(12.35);
  });

  it("computes travel minutes at the configured speed", () => {
    expect(travelMinutes(10, 20)).toBe(30);
    expect(travelMinutes(0, 20)).toBe(0);
    expect(travelMinutes(10.1, 20)).toBe(31);
    expect(travelMinutes(10)).toBe(30);
  });

  it("adds prep time to travel minutes", () => {
    expect(computeEtaMinutes(12, travelMinutes(10, 20))).toBe(42);
  });
});
