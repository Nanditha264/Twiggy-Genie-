import type { DeliveryEtaEstimate, SupportedCity } from "@twiggy/shared-types";
import { normalizeSupportedCity } from "@twiggy/validation";

export interface GeoCoordinates {
  latitude: number;
  longitude: number;
}

export const EARTH_RADIUS_KM = 6371;
export const DEFAULT_TRAVEL_SPEED_KMH = 25;
export const DEFAULT_ROAD_DISTANCE_MULTIPLIER = 1.3;

/**
 * Deterministic city-center delivery coordinates used when a user profile has a city
 * but no precise delivery address/coordinates.
 * Clearly marked as approximations, NOT exact user locations or live traffic guarantees.
 */
export const CITY_DEFAULT_COORDINATES: Record<SupportedCity, GeoCoordinates> = {
  Bengaluru: { latitude: 12.9716, longitude: 77.5946 },
  Mumbai: { latitude: 19.076, longitude: 72.8777 },
  Delhi: { latitude: 28.6139, longitude: 77.209 },
  Hyderabad: { latitude: 17.385, longitude: 78.4867 },
  Chennai: { latitude: 13.0827, longitude: 80.2707 },
  Pune: { latitude: 18.5204, longitude: 73.8567 },
};

function assertValidCoordinates(coords: GeoCoordinates, label: string): void {
  if (
    !Number.isFinite(coords.latitude) ||
    coords.latitude < -90 ||
    coords.latitude > 90 ||
    !Number.isFinite(coords.longitude) ||
    coords.longitude < -180 ||
    coords.longitude > 180
  ) {
    throw new Error(`Invalid ${label} coordinates: (${coords.latitude}, ${coords.longitude})`);
  }
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Computes great-circle distance in kilometers between two geographic coordinates
 * using the Haversine formula.
 */
export function haversineDistanceKm(origin: GeoCoordinates, destination: GeoCoordinates): number {
  assertValidCoordinates(origin, "origin");
  assertValidCoordinates(destination, "destination");

  const dLat = toRadians(destination.latitude - origin.latitude);
  const dLng = toRadians(destination.longitude - origin.longitude);
  const lat1 = toRadians(origin.latitude);
  const lat2 = toRadians(destination.latitude);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return EARTH_RADIUS_KM * c;
}

export function resolveCityDefaultCoordinates(city: string): GeoCoordinates {
  const matched = normalizeSupportedCity(city);
  if (!matched) {
    throw new Error(`No default delivery coordinates configured for city "${city}"`);
  }
  return CITY_DEFAULT_COORDINATES[matched];
}

export interface CalculateEtaOptions {
  restaurantCoords: GeoCoordinates;
  destinationCoords: GeoCoordinates;
  preparationMinutes: number;
  coordinateSource: "user" | "city_default";
  travelSpeedKmh?: number;
  roadDistanceMultiplier?: number;
}

/**
 * Deterministic delivery ETA calculation:
 *   straightLineKm = Haversine(restaurantCoords, destinationCoords)
 *   roadDistanceKm = straightLineKm * roadDistanceMultiplier
 *   travelMinutes  = ceil((roadDistanceKm / travelSpeedKmh) * 60)
 *   totalEtaMinutes = preparationMinutes + travelMinutes
 */
export function calculateDeliveryEta(options: CalculateEtaOptions): DeliveryEtaEstimate {
  const travelSpeedKmh = options.travelSpeedKmh ?? DEFAULT_TRAVEL_SPEED_KMH;
  const roadDistanceMultiplier = options.roadDistanceMultiplier ?? DEFAULT_ROAD_DISTANCE_MULTIPLIER;

  if (!Number.isFinite(travelSpeedKmh) || travelSpeedKmh <= 0) {
    throw new Error(`travelSpeedKmh must be a positive finite number, got ${travelSpeedKmh}`);
  }
  if (!Number.isFinite(roadDistanceMultiplier) || roadDistanceMultiplier < 1) {
    throw new Error(
      `roadDistanceMultiplier must be a finite number >= 1, got ${roadDistanceMultiplier}`,
    );
  }
  if (!Number.isFinite(options.preparationMinutes) || options.preparationMinutes < 0) {
    throw new Error(
      `preparationMinutes must be a non-negative finite number, got ${options.preparationMinutes}`,
    );
  }

  const straightLineRaw = haversineDistanceKm(options.restaurantCoords, options.destinationCoords);
  const roadDistanceRaw = straightLineRaw * roadDistanceMultiplier;
  const straightLineDistanceKm = round2(straightLineRaw);
  const roadDistanceKm = round2(roadDistanceRaw);
  const travelMinutes =
    straightLineRaw === 0 ? 0 : Math.ceil((roadDistanceRaw / travelSpeedKmh) * 60);
  const preparationMinutes = Math.round(options.preparationMinutes);

  return {
    preparationMinutes,
    travelMinutes,
    totalEtaMinutes: preparationMinutes + travelMinutes,
    straightLineDistanceKm,
    roadDistanceKm,
    coordinateSource: options.coordinateSource,
    assumedSpeedKmh: travelSpeedKmh,
    roadDistanceMultiplier,
  };
}
