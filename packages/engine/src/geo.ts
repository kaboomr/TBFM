import type { LatLon } from './types.ts';

/** Mean Earth radius (6371.0088 km, IUGG) in nautical miles. */
const EARTH_RADIUS_NM = 6371.0088 / 1.852;
const RAD = Math.PI / 180;

/** Great-circle distance on a sphere, haversine form. Standard geometry. */
export function distanceNm(a: LatLon, b: LatLon): number {
  const dLat = (b.lat - a.lat) * RAD;
  const dLon = (b.lon - a.lon) * RAD;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_NM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial true bearing from a to b, 0-360. Standard geometry. */
export function bearingDeg(a: LatLon, b: LatLon): number {
  const dLon = (b.lon - a.lon) * RAD;
  const y = Math.sin(dLon) * Math.cos(b.lat * RAD);
  const x =
    Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) -
    Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos(dLon);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

/** Point reached by flying a great circle. Standard geometry. */
export function destination(from: LatLon, trackDeg: number, distance: number): LatLon {
  const d = distance / EARTH_RADIUS_NM;
  const lat1 = from.lat * RAD;
  const t = trackDeg * RAD;
  const sinLat2 = Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(t);
  const lon2 =
    from.lon * RAD +
    Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * sinLat2);
  return { lat: Math.asin(sinLat2) / RAD, lon: ((lon2 / RAD + 540) % 360) - 180 };
}
