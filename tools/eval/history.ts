import { distanceNm, TRACKING, type LatLon, type PilotReport, type Sec, type Track } from '../../packages/engine/src/index.ts';

/** What one flight did, as seen in a recording. */
export interface History {
  id: string;
  /** The tracker's view at each feed copy. */
  seen: { now: Sec; track: Track }[];
  /** Distinct position reports, oldest first. */
  reports: PilotReport[];
}

/** A crossing must be this close. Ours. */
const CROSS_NM = 3;
/** Longer gaps in the reports are not interpolated across. */
const LONGEST_GAP_SEC = 60;

const lerp = (a: number, b: number, f: number): number => a + (b - a) * f;

/** Closest approach between two reports, flat-earth over a few miles. */
function closest(a: PilotReport, b: PilotReport, p: LatLon): { nm: number; at: Sec } {
  const k = Math.cos((p.lat * Math.PI) / 180);
  const xy = (q: LatLon): [number, number] => [(q.lon - p.lon) * 60 * k, (q.lat - p.lat) * 60];
  const [ax, ay] = xy(a.position);
  const [bx, by] = xy(b.position);
  const [dx, dy] = [bx - ax, by - ay];
  const length = dx * dx + dy * dy;
  const f = length === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / length));
  return { nm: Math.hypot(lerp(ax, bx, f), lerp(ay, by, f)), at: lerp(a.reportedAt, b.reportedAt, f) };
}

/** When the flight actually passed a point, or null if it did not or the record is broken there. */
export function crossedAt(reports: PilotReport[], p: LatLon): Sec | null {
  let best: { nm: number; at: Sec; i: number } | null = null;
  for (let i = 1; i < reports.length; i++) {
    const [a, b] = [reports[i - 1], reports[i]];
    if (!a || !b || distanceNm(a.position, p) > 60) continue;
    const c = closest(a, b, p);
    if (!best || c.nm < best.nm) best = { ...c, i };
  }
  if (!best || best.nm > CROSS_NM) return null;
  const [a, b] = [reports[best.i - 1], reports[best.i]];
  // At either end of the record the true closest point may not have been seen.
  const inside = best.at > (reports[0]?.reportedAt ?? 0) && best.at < (reports.at(-1)?.reportedAt ?? 0);
  return inside && a && b && b.reportedAt - a.reportedAt <= LONGEST_GAP_SEC ? best.at : null;
}

/** Landing: passing 200 ft above the field, within 5 nm, and then stopping there. */
export function landedAt(reports: PilotReport[], field: LatLon, elevationFt: number): Sec | null {
  const end = reports.at(-1);
  if (!end || !reports.some((r) => r.groundspeedKt < TRACKING.flyingKt && r.altitudeFt < elevationFt + 200 && distanceNm(r.position, field) < 5)) return null;
  const line = elevationFt + 200;
  // The last time down through the line, so a go-around counts from its second approach.
  for (let i = reports.length - 1; i > 0; i--) {
    const [a, b] = [reports[i - 1], reports[i]];
    if (!a || !b || a.altitudeFt <= line || b.altitudeFt > line) continue;
    if (distanceNm(b.position, field) > 5 || b.reportedAt - a.reportedAt > LONGEST_GAP_SEC) return null;
    return lerp(a.reportedAt, b.reportedAt, (a.altitudeFt - line) / (a.altitudeFt - b.altitudeFt));
  }
  return null;
}

/** Take-off: first passing 80 kt after being slow near the departure airport. */
export function tookOffAt(reports: PilotReport[], field: LatLon): Sec | null {
  for (let i = 1; i < reports.length; i++) {
    const [a, b] = [reports[i - 1], reports[i]];
    if (!a || !b || a.groundspeedKt >= 80 || b.groundspeedKt < 80) continue;
    if (distanceNm(b.position, field) > 5 || b.reportedAt - a.reportedAt > LONGEST_GAP_SEC) return null;
    return lerp(a.reportedAt, b.reportedAt, (80 - a.groundspeedKt) / (b.groundspeedKt - a.groundspeedKt));
  }
  return null;
}

/** Miles flown between two times, from the reports. */
export function flownNm(reports: PilotReport[], from: Sec, to: Sec): number {
  let nm = 0;
  let last: PilotReport | null = null;
  for (const r of reports) {
    if (r.reportedAt < from || r.reportedAt > to) continue;
    if (last) nm += distanceNm(last.position, r.position);
    last = r;
  }
  return nm;
}

/** The tracker's view closest to a time, within 20 s. */
export function seenAt(h: History, t: Sec): { now: Sec; track: Track } | null {
  let best: History['seen'][number] | null = null;
  for (const s of h.seen) if (!best || Math.abs(s.now - t) < Math.abs(best.now - t)) best = s;
  return best && Math.abs(best.now - t) <= 20 ? best : null;
}
