import { casToTas, soundKt } from './atmosphere.ts';
import { phaseOf } from './arrivals.ts';
import { bearingDeg, destination, distanceNm } from './geo.ts';
import { performanceFor, type Performance, type PerformanceData } from './performance.ts';
import type { Route, RoutePoint } from './route.ts';
import { positionAt, type Track } from './tracker.ts';
import { fly, FLIGHT, type Crossing, type FlightState } from './trajectory.ts';
import type { LatLon, Sec } from './types.ts';
import { airspeed, stillAir, type WeatherAt } from './wind.ts';

/** Our assumptions for joining a flight to its route. */
export const JOIN = {
  /** Closer than this to a leg, and flying along it, counts as on route. */
  onRouteNm: 5,
  /** Pointing this close to a later fix counts as cleared direct to it. */
  directDeg: 4,
  /** Further than this from the first known point, pointing at a later one proves nothing. */
  unknownNm: 100,
  /**
   * A flight this close to the start of a direct, or to the line from there, is flying it. A VOR's
   * radials can be 8 degrees from today's magnetic north, which is 20 nm at 150 nm out.
   */
  clearedNm: 20,
  /** Never assume a turn sharper than this. */
  sharpestTurnDeg: 110,
  /** Forecasts made longer ago than this are flagged. */
  oldWindSec: 6 * 3600,
  staleSec: 60,
  /** Below this, flying slower than normal cruise is not odd. */
  slowBelowFt: 20_000,
  /** Arriving this far above the field means the descent did not fit. */
  tooHighFt: 1000,
  /** Steady flight this far below the filed level early on will climb again. */
  levelBelowFiledFt: 2000,
};

export interface Weathered {
  at: WeatherAt | null;
  /** When the forecast was made, or null without winds. */
  run: Sec | null;
}

export interface Prediction {
  /** Every point still ahead, ending with the airport. */
  crossings: (Crossing & { earliest: Sec; latest: Sec })[];
  distanceNm: number;
  /** Reasons for low confidence. Empty does not mean accurate: see the measured errors. */
  reasons: string[];
}

const turn = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180);

/** Distance from a point to a leg, and whether the nearest place is beyond either end. */
export function offLeg(p: LatLon, a: LatLon, b: LatLon): { nm: number; bearing: number } {
  const length = distanceNm(a, b);
  const toP = distanceNm(a, p);
  const course = bearingDeg(a, b);
  const angle = ((bearingDeg(a, p) - course + 540) % 360) - 180;
  const R = 6371.0088 / 1.852;
  const cross = Math.asin(Math.sin(toP / R) * Math.sin((angle * Math.PI) / 180)) * R;
  const alongNm = Math.acos(Math.min(1, Math.cos(toP / R) / Math.cos(cross / R))) * R * (Math.abs(angle) > 90 ? -1 : 1);
  if (alongNm < 0) return { nm: toP, bearing: course };
  if (alongNm > length) return { nm: distanceNm(b, p), bearing: course };
  return { nm: Math.abs(cross), bearing: bearingDeg(p, b) };
}

/**
 * Which part of the route is still ahead. VATSIM approximation: clearances are not in
 * the feed, so shortcuts and vectors are guessed from where the aircraft is pointing.
 */
export function remainingRoute(
  position: LatLon,
  trackDeg: number | null,
  route: Route,
): { ahead: RoutePoint[]; reason: string | null } {
  const { points } = route;
  const airport = points.at(-1);
  if (!airport) return { ahead: [], reason: null };

  let nearestLeg = -1;
  let nearestNm = Infinity;
  let joined = -1;
  let joinedNm = JOIN.onRouteNm;
  for (let i = 0; i + 1 < points.length; i++) {
    const [a, b] = [points[i], points[i + 1]];
    if (!a || !b) continue;
    const { nm, bearing } = offLeg(position, a.position, b.position);
    if (nm < nearestNm) [nearestLeg, nearestNm] = [i, nm];
    if (nm <= joinedNm && (trackDeg === null || turn(bearing, trackDeg) < 90)) [joined, joinedNm] = [i, nm];
  }
  // Cleared direct from about here: from where it really is to the next point.
  const cleared = points.findIndex((p) => p.cleared);
  const from = points[cleared];
  if (from && nearestNm <= JOIN.clearedNm && (nearestLeg === cleared || (nearestLeg === cleared - 1 && distanceNm(position, from.position) <= JOIN.clearedNm))) {
    return { ahead: points.slice(cleared + 1), reason: null };
  }
  if (joined >= 0) return { ahead: points.slice(joined + 1), reason: null };

  // Only points past the nearest leg can be ahead, unless the known route has not begun.
  const start = nearestLeg <= 0 && route.startsLate ? 0 : nearestLeg + 1;
  const course = (p: RoutePoint): number => (trackDeg === null ? 0 : turn(bearingDeg(position, p.position), trackDeg));
  const later = points.map((p, i) => ({ p, i })).slice(start);
  const beforeStart = route.startsLate && nearestLeg <= 0;

  // From abroad: a line from the aircraft to the first point we know.
  const first = points[0];
  if (beforeStart && first && points.length > 1 && distanceNm(position, first.position) > JOIN.unknownNm && course(first) <= 90) {
    return { ahead: points, reason: trackDeg !== null && course(first) <= JOIN.directDeg ? null : `Route not known before ${first.name}` };
  }

  const direct = later.find(({ p }) => trackDeg !== null && course(p) <= JOIN.directDeg);
  if (direct) {
    const known = beforeStart && direct.i === 0;
    return { ahead: points.slice(direct.i), reason: known ? null : direct.p === airport ? 'Off route' : `Off route, direct ${direct.p.name}` };
  }
  if (beforeStart) return { ahead: points, reason: `Route not known before ${points[0]?.name ?? ''}` };

  let best = airport;
  let bestNm = Infinity;
  let rest = 0;
  for (let i = points.length - 1; i >= start; i--) {
    const p = points[i];
    if (!p) continue;
    const next = points[i + 1];
    if (next) rest += distanceNm(p.position, next.position);
    if (course(p) > JOIN.sharpestTurnDeg) continue;
    const total = distanceNm(position, p.position) + rest;
    // Rejoin at the point that keeps most of the filed route for the least extra distance.
    if (total < bestNm - 1) [best, bestNm] = [p, total];
  }
  return { ahead: points.slice(points.indexOf(best)), reason: 'Off route' };
}

const inRange = (v: number | null | undefined, [low, high]: [number, number]): v is number =>
  v !== null && v !== undefined && v >= low && v <= high;

/** Add unnamed points so that no leg is longer than `everyNm`. */
export function densify(path: RoutePoint[], everyNm: number): RoutePoint[] {
  return path.flatMap((p, i) => {
    const from = path[i - 1];
    if (!from) return [p];
    const nm = distanceNm(from.position, p.position);
    const parts = Math.ceil(nm / everyNm);
    const course = bearingDeg(from.position, p.position);
    return [...Array.from({ length: Math.max(0, parts - 1) }, (_, k): RoutePoint => ({ name: '', position: destination(from.position, course, (nm * (k + 1)) / parts) })), p];
  });
}

/** Fly the same path three times: normally, as fast and as slow as is sensible. */
function flyAll(
  path: RoutePoint[],
  state: FlightState,
  perf: Performance,
  data: PerformanceData,
  fieldFt: number,
  weather: WeatherAt | null,
): { crossings: Prediction['crossings']; usedStillAir: boolean } {
  const run = (speedFactor: number): ReturnType<typeof fly> =>
    fly(path, { ...state, speedFactor }, perf, data.terminal, fieldFt, weather);
  const normal = run(1);
  const fast = run(perf.profile.fastFactor).crossings;
  const slow = run(perf.profile.slowFactor).crossings;
  return {
    crossings: normal.crossings.map((c, i) => ({
      ...c,
      // A fast climb covers more ground at low, slow heights, so it can come out slightly later.
      earliest: Math.min(c.eta, fast[i]?.eta ?? c.eta),
      latest: Math.max(c.eta, slow[i]?.eta ?? c.eta),
    })),
    usedStillAir: normal.usedStillAir,
  };
}

function weatherReasons(weather: Weathered, usedStillAir: boolean, now: Sec): string[] {
  if (!weather.at || weather.run === null) return ['No wind data'];
  if (now - weather.run > JOIN.oldWindSec) return ['Wind data is old'];
  return usedStillAir ? ['No wind data for part of the route'] : [];
}

/**
 * Predict an airborne flight. The one prediction path for every screen. `everyNm` adds
 * crossings between the named points, for spacing along a whole path.
 */
export function predict(
  track: Track,
  route: Route,
  data: PerformanceData,
  fieldFt: number,
  weather: Weathered,
  now: Sec,
  everyNm = Infinity,
): Prediction | null {
  const { report } = track;
  const plan = report.plan;
  if (!plan || route.points.length === 0) return null;
  const perf = performanceFor(plan.aircraftType, data);
  const { profile } = perf;
  const position = positionAt(track, now);
  const { ahead, reason } = remainingRoute(position, track.trackDeg, route);
  if (ahead.length === 0) return null;

  const reasons = [...route.notes];
  if (reason) reasons.push(reason);
  if (!perf.known) reasons.push(plan.aircraftType ? `Unknown type ${plan.aircraftType}` : 'No aircraft type');
  if (track.jumped) reasons.push('Position jumped');
  if (now - report.reportedAt > JOIN.staleSec) reasons.push('Old position');

  // Phase and cruise level.
  const phase = phaseOf(track);
  const altitudeFt = report.altitudeFt;
  const filedFt = plan.cruiseAltitudeFt ?? profile.cruiseAltitudeFt;
  const first = route.points[0];
  const gone = first ? distanceNm(first.position, position) : Infinity;
  const left = ahead.reduce((sum, p, i) => sum + distanceNm(ahead[i - 1]?.position ?? position, p.position), 0);
  const early = !route.startsLate && gone < left;
  const mayClimb = phase === 'climbing' || (phase !== 'descending' && early && altitudeFt < filedFt - JOIN.levelBelowFiledFt);
  const cruiseAltitudeFt = mayClimb ? Math.max(filedFt, altitudeFt) : altitudeFt;

  // Observed airspeed, using the wind here. Without it the present groundspeed is kept, but
  // only until wind data begins: groundspeed already holds a wind that must not count twice.
  const windHere = weather.at?.(position, altitudeFt, now) ?? null;
  const w = windHere ?? stillAir(altitudeFt);
  const course = track.trackDeg ?? bearingDeg(position, ahead[0]?.position ?? position);
  const observedTas = airspeed(report.groundspeedKt, course, w);
  const filedTas = inRange(plan.cruiseTasKt, profile.tasRangeKt) ? plan.cruiseTasKt : profile.cruiseTasKt;
  const cruising = !mayClimb && phase !== 'descending';
  // Slow is normal low down, and without wind data groundspeed proves nothing.
  const slowest = altitudeFt < JOIN.slowBelowFt ? perf.approachKt : profile.tasRangeKt[0];
  const observed = cruising && inRange(observedTas, [slowest, profile.tasRangeKt[1]]);
  if (cruising && windHere && !observed) reasons.push('Unusual speed');
  const cruiseTasKt = observed && windHere ? observedTas : filedTas;
  const cruiseNoWindKt = cruising && !windHere ? report.groundspeedKt : cruiseTasKt;

  // A STAR speed limit stays in force after its fix is passed.
  const passed = route.points.slice(0, Math.max(0, route.points.indexOf(ahead[0] ?? { name: '', position })));
  const limitKt = Math.min(...passed.map((p) => p.limit?.[2] ?? Infinity));
  const here: RoutePoint = { name: '', position, ...(limitKt < Infinity && { limit: [null, null, limitKt] }) };

  // In climb and descent, compare with what the model would fly here, limits included.
  // Otherwise a pilot obeying a limit would look slow, and stay slow after it.
  const cas = Math.min(
    mayClimb ? profile.climbCasKt : profile.descentCasKt,
    altitudeFt < FLIGHT.speedLimitFt ? FLIGHT.speedLimitKt : Infinity,
    ...(mayClimb ? [] : [limitKt, ...data.terminal.caps.filter(([nm]) => left <= nm).map(([, kt]) => kt)]),
    !mayClimb && left <= data.terminal.finalNm ? perf.approachKt : Infinity,
  );
  const mach = mayClimb ? profile.climbMach : profile.descentMach;
  const modelTas = Math.min(casToTas(cas, altitudeFt, w.tempK), mach * soundKt(w.tempK));
  const ratio = observedTas / modelTas;
  // Low in the climb the speed is still building, so it says nothing about the pilot yet.
  const settled = !cruising && !(mayClimb && altitudeFt < FLIGHT.speedLimitFt);
  const speedRatio = settled && inRange(ratio, [0.7, 1.3]) ? ratio : 1; // limits are ours

  const state: FlightState = {
    at: now, altitudeFt, departureFt: null, mayClimb, cruiseAltitudeFt, cruiseTasKt, cruiseNoWindKt, speedRatio, speedFactor: 1,
  };
  const { crossings, usedStillAir } = flyAll(densify([here, ...ahead], everyNm), state, perf, data, fieldFt, weather.at);
  if ((crossings.at(-1)?.altitudeFt ?? 0) > fieldFt + JOIN.tooHighFt) reasons.push('Too high for a normal descent');
  reasons.push(...weatherReasons(weather, usedStillAir, now));
  return { crossings, distanceNm: crossings.at(-1)?.distanceNm ?? 0, reasons };
}

/**
 * Predict a flight still on the ground, from a wheels-up time. Never a gate time.
 * Needs to know where it starts, so it returns null if the airport is in no list.
 */
export function predictFromTakeoff(
  plan: { aircraftType: string; cruiseTasKt: number | null; cruiseAltitudeFt: number | null },
  route: Route,
  data: PerformanceData,
  departureFt: number,
  fieldFt: number,
  weather: Weathered,
  wheelsUp: Sec,
  everyNm = Infinity,
): Prediction | null {
  const points = route.startsLate && route.origin ? [route.origin, ...route.points] : route.points;
  if ((route.startsLate && !route.origin) || points.length < 2) return null;
  const perf = performanceFor(plan.aircraftType, data);
  const { profile } = perf;
  const reasons = [...route.notes];
  if (route.startsLate) reasons.push(`Route not known before ${route.points[0]?.name ?? ''}`);
  if (!perf.known) reasons.push(plan.aircraftType ? `Unknown type ${plan.aircraftType}` : 'No aircraft type');
  const cruiseTasKt = inRange(plan.cruiseTasKt, profile.tasRangeKt) ? plan.cruiseTasKt : profile.cruiseTasKt;
  const state: FlightState = {
    at: wheelsUp,
    altitudeFt: departureFt,
    departureFt,
    mayClimb: true,
    cruiseAltitudeFt: plan.cruiseAltitudeFt ?? profile.cruiseAltitudeFt,
    cruiseTasKt,
    cruiseNoWindKt: cruiseTasKt,
    speedRatio: 1,
    speedFactor: 1,
  };
  const { crossings, usedStillAir } = flyAll(densify(points, everyNm), state, perf, data, fieldFt, weather.at);
  reasons.push(...weatherReasons(weather, usedStillAir, wheelsUp));
  return { crossings, distanceNm: crossings.at(-1)?.distanceNm ?? 0, reasons };
}
