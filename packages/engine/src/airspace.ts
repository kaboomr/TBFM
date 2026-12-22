import type { Centers } from './navdata.ts';
import type { LatLon } from './types.ts';

/** Where the FAA's low boundaries give way to the high ones. The data does not say, so this is ours. */
export const HIGH_FROM_FT = 18_000;

/** Whether a point is inside a ring of lat, lon pairs. Standard even-odd rule, on a flat map. */
export function inRing({ lat, lon }: LatLon, ring: number[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [aLat, aLon, bLat, bLon] = [ring[i] ?? 0, ring[i + 1] ?? 0, ring[j] ?? 0, ring[j + 1] ?? 0];
    if (aLat > lat !== bLat > lat && lon < ((bLon - aLon) * (lat - aLat)) / (bLat - aLat) + aLon) inside = !inside;
  }
  return inside;
}

export function inCenter(at: LatLon, altitudeFt: number, center: string, centers: Centers): boolean {
  const c = Object.hasOwn(centers, center) ? centers[center] : undefined;
  return c !== undefined && inRing(at, altitudeFt >= HIGH_FROM_FT ? c.high : c.low);
}
