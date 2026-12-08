/** Location maths for clocking in at a gate. Adapted from Orbis, the owner's own project. */
export interface LatLng {
  lat: number;
  lng: number;
}
export interface Site extends LatLng {
  radiusM: number;
}
const EARTH_M = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in metres. */
export function distanceM(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(x)));
}
/** Inside the circle, allowing for the phone's own error up to `graceM`. */
export function checkSite(point: LatLng, accuracyM: number, site: Site, graceM: number): { distanceM: number; inZone: boolean } {
  const d = distanceM(point, site);
  return { distanceM: Math.round(d), inZone: d <= site.radiusM + Math.min(Math.max(accuracyM, 0), graceM) };
}
export const formatDistance = (m: number): string => (m < 1000 ? `${Math.round(m)} m` : m < 100_000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 1000).toLocaleString("en-IN")} km`);
