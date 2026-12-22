import { bearingDeg, destination, distanceNm } from './geo.ts';
import { footOnLeg } from './match.ts';
import type { Prediction } from './predict.ts';
import type { LatLon, Sec } from './types.ts';

/**
 * Spacing along the whole path two flights share, not only at a fix. VATSIM approximation:
 * how real TBFM checks a departure where it merges is not public. All settings are ours.
 */
export const SHARED = {
  /** Points on a predicted path are at most this far apart. */
  everyNm: 5,
  /** Paths closer than this are one path. 5 nm is the en route radar minimum, JO 7110.65BB para 5-5-4. */
  widthNm: 5,
  /** And they must point the same way within this angle. A crossing path is not shared. */
  courseDeg: 60,
  /**
   * Just before two routes merge at an angle, the miles between two flights depend on whose
   * route they are measured along. The path counts as shared once that is under this.
   */
  doubtNm: 0.7,
  /** This close to an airport, tower and approach space the traffic, and speeds differ too much for miles in trail. */
  terminalNm: 40,
};

/** Where a flight will be, and when. One entry for each point on its path, in order. */
export interface Motion {
  /** Miles from the start of the path. */
  nm: number[];
  at: LatLon[];
  time: Sec[];
  kt: number[];
  ft: number[];
  /** Route name of each point, or '' between them. */
  names: string[];
}

export function motionOf(start: { position: LatLon; time: Sec; groundspeedKt: number; altitudeFt: number; name?: string }, prediction: Prediction): Motion {
  const all = prediction.crossings;
  return {
    nm: [0, ...all.map((c) => c.distanceNm)],
    at: [start.position, ...all.map((c) => c.position)],
    time: [start.time, ...all.map((c) => c.eta)],
    kt: [start.groundspeedKt, ...all.map((c) => c.groundspeedKt)],
    ft: [start.altitudeFt, ...all.map((c) => c.altitudeFt)],
    names: [start.name ?? '', ...all.map((c) => c.name)],
  };
}

/** The same path flown `sec` later. */
export const later = (m: Motion, sec: number): Motion => (sec === 0 ? m : { ...m, time: m.time.map((t) => t + sec) });

/** The same path flown slower all the way to `nm`, arriving there `sec` later, and that much later after it. */
export function slowed(m: Motion, nm: number, sec: number): Motion {
  const start = m.time[0] ?? 0;
  const flying = timeAt(m, nm) - start;
  if (flying <= 0 || sec === 0) return m;
  const factor = (flying + sec) / flying;
  return {
    ...m,
    time: m.time.map((t, i) => ((m.nm[i] ?? 0) <= nm ? start + (t - start) * factor : t + sec)),
    kt: m.kt.map((v, i) => ((m.nm[i] ?? 0) <= nm ? v / factor : v)),
  };
}

/** Index of the last point at or before `x` in a rising list. */
function indexAt(list: number[], x: number): number {
  let [low, high] = [0, list.length - 1];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if ((list[middle] ?? 0) <= x) low = middle;
    else high = middle - 1;
  }
  return low;
}

function between(xs: number[], ys: number[], x: number): number {
  const i = Math.min(indexAt(xs, x), Math.max(0, xs.length - 2));
  const [x0, x1, y0, y1] = [xs[i] ?? 0, xs[i + 1] ?? xs[i] ?? 0, ys[i] ?? 0, ys[i + 1] ?? ys[i] ?? 0];
  return x1 === x0 ? y0 : y0 + ((y1 - y0) * Math.max(0, Math.min(1, (x - x0) / (x1 - x0))));
}

/** When the flight is `nm` along its path. Before the start it is taken to come on at its first speed. */
export function timeAt(m: Motion, nm: number): Sec {
  const first = m.kt[0] ?? 0;
  if (nm < 0) return (m.time[0] ?? 0) + (3600 * nm) / Math.max(first, 1);
  return between(m.nm, m.time, nm);
}
export const speedAt = (m: Motion, nm: number): number => between(m.nm, m.kt, nm);
export const altitudeAt = (m: Motion, nm: number): number => between(m.nm, m.ft, nm);
/** How far along its path the flight is at a time. */
export const distanceAt = (m: Motion, time: Sec): number => between(m.time, m.nm, time);

export function placeAt(m: Motion, nm: number): LatLon {
  const i = Math.max(0, Math.min(indexAt(m.nm, nm), m.at.length - 2));
  const [a, b] = [m.at[i], m.at[i + 1]];
  if (!a || !b) return m.at[0] ?? { lat: 0, lon: 0 };
  return destination(a, bearingDeg(a, b), Math.max(0, nm - (m.nm[i] ?? 0)));
}

interface Box {
  south: number;
  north: number;
  west: number;
  east: number;
}
const BOX_LEGS = 8;
const boxCache = new WeakMap<LatLon[], Box[]>();
/** The area covered by each run of legs, worked out once for each path. */
function boxesOf(at: LatLon[]): Box[] {
  let boxes = boxCache.get(at);
  if (!boxes) {
    boxes = [];
    for (let i = 0; i + 1 < at.length; i += BOX_LEGS) {
      const part = at.slice(i, i + BOX_LEGS + 1);
      const [lats, lons] = [part.map((p) => p.lat), part.map((p) => p.lon)];
      boxes.push({ south: Math.min(...lats), north: Math.max(...lats), west: Math.min(...lons), east: Math.max(...lons) });
    }
    boxCache.set(at, boxes);
  }
  return boxes;
}

/** The place on a path nearest to `p`, if within `withinNm` and, when a course is given, going the same way. */
export function nearestOn(m: Motion, p: LatLon, withinNm: number, course: number | null = null): { nm: number; offNm: number } | null {
  let best: { nm: number; offNm: number } | null = null;
  // Quick test first: most of a path is nowhere near.
  const north = withinNm / 60;
  const east = north / Math.max(0.1, Math.cos((p.lat * Math.PI) / 180));
  const boxes = boxesOf(m.at);
  for (let i = 0; i + 1 < m.at.length; i++) {
    const box = boxes[Math.floor(i / BOX_LEGS)];
    if (box && i % BOX_LEGS === 0 && (box.south - p.lat > north || p.lat - box.north > north || box.west - p.lon > east || p.lon - box.east > east)) {
      i += BOX_LEGS - 1;
      continue;
    }
    const [a, b] = [m.at[i], m.at[i + 1]];
    if (!a || !b) continue;
    const foot = footOnLeg(p, a, b);
    if (foot.nm > (best?.offNm ?? withinNm)) continue;
    if (course !== null) {
      const turn = Math.abs(((bearingDeg(a, b) - course + 540) % 360) - 180);
      if (turn > SHARED.courseDeg || foot.nm * Math.tan((turn * Math.PI) / 360) > SHARED.doubtNm) continue;
      // Beyond the end of a leg, so the miles would be off by how far beyond.
      const end = foot.along <= 0 ? a : foot.along >= 1 ? b : null;
      if (end && foot.nm > SHARED.doubtNm && Math.abs(foot.nm * Math.cos(((bearingDeg(end, p) - bearingDeg(a, b)) * Math.PI) / 180)) > SHARED.doubtNm) continue;
    }
    const [from, to] = [m.nm[i] ?? 0, m.nm[i + 1] ?? 0];
    best = { nm: from + foot.along * (to - from), offNm: foot.nm };
  }
  return best;
}

/** The two flights at one place: how far along each path it is. */
export type SharedPoint = [aNm: number, bNm: number];
export interface SharedPath {
  /** Up to and including the flow fix. The last is always the crossing itself. */
  before: SharedPoint[];
  /** Past it, for as long as the paths stay together. */
  after: SharedPoint[];
}

/**
 * Every place two flights share on the way to the crossing and for `pastNm` beyond it.
 * Paths are compared by position, so two routes that merge without sharing a fix name
 * are still found. Places near either departure airport or the destination are left out.
 */
export function sharedPath(a: Motion, b: Motion, aCross: number, bCross: number, pastNm: number, homes: (LatLon | null)[], destinations: (LatLon | null)[]): SharedPath {
  // Only places matter, not times, and a path keeps its list of places when it is moved in time.
  const near = sharedCache.get(a.at) ?? new WeakMap<LatLon[], Map<string, SharedPath>>();
  sharedCache.set(a.at, near);
  const known = near.get(b.at) ?? new Map<string, SharedPath>();
  near.set(b.at, known);
  const key = JSON.stringify([aCross, bCross, pastNm, homes, destinations]);
  let path = known.get(key);
  if (!path) known.set(key, path = findShared(a, b, aCross, bCross, pastNm, homes, destinations));
  return path;
}
const sharedCache = new WeakMap<LatLon[], WeakMap<LatLon[], Map<string, SharedPath>>>();

function findShared(a: Motion, b: Motion, aCross: number, bCross: number, pastNm: number, homes: (LatLon | null)[], destinations: (LatLon | null)[]): SharedPath {
  const one = sharedFrom(a, b, aCross, bCross, pastNm, homes, destinations);
  const two = sharedFrom(b, a, bCross, aCross, pastNm, homes, destinations);
  const turned = (list: SharedPoint[]): SharedPoint[] => list.map(([x, y]) => [y, x]);
  return { before: [...one.before, ...turned(two.before), [aCross, bCross]], after: [...one.after, ...turned(two.after)] };
}

/** The points of `a` that are also on `b`. */
function sharedFrom(a: Motion, b: Motion, aCross: number, bCross: number, pastNm: number, homes: (LatLon | null)[], destinations: (LatLon | null)[]): SharedPath {
  const near = (p: LatLon, places: (LatLon | null)[]): boolean => places.some((h) => h !== null && distanceNm(h, p) < SHARED.terminalNm);
  const before: SharedPoint[] = [];
  const after: SharedPoint[] = [];
  const end = aCross + pastNm;
  for (let i = 0; i < a.at.length; i++) {
    let nm = a.nm[i] ?? 0;
    let p = a.at[i];
    if (nm > end) {
      // The last place to look at is the end itself, not the point before it.
      const start = a.nm[i - 1] ?? 0;
      if (i === 0 || start >= end || pastNm === 0) break;
      p = placeAt(a, end);
      nm = end;
    }
    const [from, to] = i + 1 < a.at.length ? [p, a.at[i + 1]] : [a.at[i - 1], p];
    if (!p || !from || !to || Math.abs(nm - aCross) < 0.01) continue;
    const past = nm > aCross;
    if (near(p, homes) || (past && near(p, destinations))) continue;
    const foot = nearestOn(b, p, SHARED.widthNm, bearingDeg(from, to));
    if (!foot || foot.nm > bCross !== past) continue;
    (past ? after : before).push([nm, foot.nm]);
  }
  return { before, after };
}

/**
 * PROMPT.md, miles in trail as a time gap at one place, in seconds. The second line keeps a
 * faster follower from closing up within `pastNm` past it. Speeds are taken as constant.
 * docs/design.md section 6 shows that it holds.
 */
export function trailGap(miles: number, leaderKt: number, followerKt: number, pastNm = 0): number {
  const gap = (3600 * miles) / Math.min(leaderKt, followerKt);
  return followerKt > leaderKt ? gap + 3600 * pastNm * (1 / leaderKt - 1 / followerKt) : gap;
}

export interface Shortage {
  /** Seconds the follower must be later than it is. Zero or less means the spacing holds. */
  sec: number;
  /** Where the spacing is tightest, as miles along the follower's path. */
  nm: number;
}

/**
 * How much later the follower must be so that spacing holds everywhere the paths are shared.
 *
 * At each place up to the fix: the gap formula with the speeds there, and a full `miles`
 * between the two as they really fly, along either path. That matters when one of them is
 * still accelerating. Past the fix: the gap formula again, with predicted flying times in place of
 * constant speeds. For constant speeds this gives exactly `trailGap`.
 */
export function shortage(leader: Motion, follower: Motion, shared: SharedPath, swap: boolean, miles: number): Shortage {
  // Moving either flight in time moves the answer by just as much, so each pair of paths is worked out once.
  // `later` keeps the list of speeds, and a path flown differently has another.
  const apart = (follower.time[0] ?? 0) - (leader.time[0] ?? 0);
  const byLeader = shortageCache.get(shared) ?? new WeakMap<number[], WeakMap<number[], Map<number, Shortage>>>();
  shortageCache.set(shared, byLeader);
  const byFollower = byLeader.get(leader.kt) ?? new WeakMap<number[], Map<number, Shortage>>();
  byLeader.set(leader.kt, byFollower);
  const known = byFollower.get(follower.kt) ?? new Map<number, Shortage>();
  byFollower.set(follower.kt, known);
  // The same two paths are read the other way round when the flights swap places.
  const key = swap ? -miles : miles;
  let found = known.get(key);
  if (!found) {
    const { sec, nm } = findShortage(leader, follower, shared, swap, miles);
    known.set(key, found = { sec: sec + apart, nm });
  }
  return { sec: found.sec - apart, nm: found.nm };
}
const shortageCache = new WeakMap<SharedPath, WeakMap<number[], WeakMap<number[], Map<number, Shortage>>>>();

function findShortage(leader: Motion, follower: Motion, shared: SharedPath, swap: boolean, miles: number): Shortage {
  let worst: Shortage = { sec: -Infinity, nm: 0 };
  const take = (sec: number, nm: number): void => {
    if (sec > worst.sec) worst = { sec, nm };
  };
  const sides = ([a, b]: SharedPoint): SharedPoint => (swap ? [b, a] : [a, b]);
  let atFix = 0;
  const leadFix = sides(shared.before.at(-1) ?? [0, 0])[0];
  for (const point of shared.before) {
    const [lead, trail] = sides(point);
    const leaderTime = timeAt(leader, lead);
    atFix = trailGap(miles, speedAt(leader, lead), speedAt(follower, trail));
    take(atFix - (timeAt(follower, trail) - leaderTime), trail);
    take(leaderTime - timeAt(follower, trail - miles), trail);
    if (lead + miles <= leadFix) take(timeAt(leader, lead + miles) - timeAt(follower, trail), trail);
  }
  for (const point of shared.after) {
    const [lead, trail] = sides(point);
    take(atFix - (timeAt(follower, trail) - timeAt(leader, lead)), trail);
  }
  return worst;
}
