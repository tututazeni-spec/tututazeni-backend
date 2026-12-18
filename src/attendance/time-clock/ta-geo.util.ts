// src/attendance/time-clock/ta-geo.util.ts
const EARTH_RADIUS_M = 6_371_000;

export function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(a));
}

export interface GeoPlace {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
}

/** Local de trabalho dentro do raio permitido (o mais próximo), ou null se estiver fora de todos. */
export function nearestAllowedPlace(
  lat: number,
  lon: number,
  places: readonly GeoPlace[],
): GeoPlace | null {
  let best: { place: GeoPlace; d: number } | null = null;
  for (const p of places) {
    const d = distanceMeters(lat, lon, p.latitude, p.longitude);
    if (d <= p.radiusMeters && (!best || d < best.d)) best = { place: p, d };
  }
  return best?.place ?? null;
}
