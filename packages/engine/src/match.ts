import { elevationOf } from './departures.ts';
import { bearingDeg, destination, distanceNm } from './geo.ts';
import type { NavData } from './navdata.ts';
import type { FixPoint, Network } from './network.ts';
import type { PerformanceData } from './performance.ts';
import { predict, predictFromTakeoff, remainingRoute, type Prediction, type Weathered } from './predict.ts';
import { parseRoute, type Route, type RoutePoint } from './route.ts';
import { positionAt, type Track } from './tracker.ts';
import type { AirportConfig, FlightPlan, Landing, LatLon, Sec, Threshold } from './types.ts';

/** Our assumptions for tying a flight to the places where it must be spaced. */
export const MATCH = {
  /** A path this close to a fix crosses it, even if its STAR does not name it. */
  starNm: 1,
  /** Same, for a flight with no STAR we know, which may only be tied to a meter fix. */
  looseNm: 5,
};

/** One place on the way to a runway. The last stop is the runway itself. */
export interface Stop {
  /** A network point id, or `RWY 26R`. */
  point: string;
  eta: Sec;
  groundspeedKt: number;
  /** Fixes flown since the stop before. Flights with the same leg cannot swap order on it. */
  leg: string;
  /** Extra seconds that can be lost between the stop before and this one. */
  slackSec: number;
}

/** One way a flight could land. */
export interface Option {
  landing: string;
  runway: string;
  star: string | null;
  /** The meter fix, if it is still ahead. */
  meterFix: string | null;
  stops: Stop[];
  /** Seconds that slowing down can lose before the first stop. */
  speedSec: number;
}

/** A flight as the scheduler sees it. */
export interface Arriving {
  id: string;
  callsign: string;
  /** FAA wake category, or null if not known. */
  cwt: string | null;
  options: Option[];
  notes: string[];
  /** The route in its flight plan. */
  route?: string;
  /** Seen only once, so which way it is going is not known and its times are a first guess. */
  unsure?: boolean;
}

/** Shortest distance from a point to a leg, and how far along the leg it is, 0 to 1. Flat-earth, for short distances. */
export function footOnLeg(p: LatLon, a: LatLon, b: LatLon): { nm: number; along: number } {
  const k = Math.cos((p.lat * Math.PI) / 180);
  const [ax, ay] = [(a.lon - p.lon) * k * 60, (a.lat - p.lat) * 60];
  const [dx, dy] = [(b.lon - a.lon) * k * 60, (b.lat - a.lat) * 60];
  const length2 = dx * dx + dy * dy;
  const along = length2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length2));
  return { nm: Math.hypot(ax + along * dx, ay + along * dy), along };
}

/**
 * Add the constraint points a path crosses without naming them. This is what ties
 * CQY3 to BEREE, and a flight with an old STAR to the right meter fix.
 */
export function crossPoints(points: RoutePoint[], network: Network, nearNm: number, wanted: (p: FixPoint) => boolean): RoutePoint[] {
  const named = new Set(points.map((p) => network.byName[p.name]));
  const extra: { leg: number; along: number; point: RoutePoint }[] = [];
  for (const c of Object.values(network.points)) {
    if (named.has(c.id) || !wanted(c)) continue;
    let best: { nm: number; along: number; leg: number } | null = null;
    for (let i = 0; i + 1 < points.length; i++) {
      const [a, b] = [points[i], points[i + 1]];
      if (!a || !b) continue;
      const foot = footOnLeg(c.position, a.position, b.position);
      if (foot.nm <= nearNm && (!best || foot.nm < best.nm)) best = { ...foot, leg: i };
    }
    const [a, b] = best ? [points[best.leg], points[best.leg + 1]] : [];
    if (!best || !a || !b) continue;
    const position = destination(a.position, bearingDeg(a.position, b.position), best.along * distanceNm(a.position, b.position));
    extra.push({ leg: best.leg, along: best.along, point: { name: c.id, position } });
  }
  extra.sort((x, y) => x.leg - y.leg || x.along - y.along);
  return points.flatMap((p, i) => [p, ...extra.filter((e) => e.leg === i).map((e) => e.point)]);
}

/**
 * Replace the airport at the end of a path with a join onto final and the runway.
 * Ours: the shortest sensible path. Points past the turn onto final are dropped.
 */
export function toRunway(points: RoutePoint[], name: string, runway: Threshold, joinNm: number): RoutePoint[] {
  const join = destination(runway, (runway.trueDeg + 180) % 360, joinNm);
  const path = points.slice(0, -1);
  let last = 0;
  path.forEach((p, i) => {
    if (distanceNm(p.position, join) < distanceNm(path[last]?.position ?? join, join)) last = i;
  });
  return [...path.slice(0, last + 1), { name: 'final', position: join }, { name, position: { lat: runway.lat, lon: runway.lon } }];
}

export const runwayPoint = (runway: string): string => `RWY ${runway}`;

const starName = (route: Route): string | null => route.star?.replace(/\d[A-Z]?$/, '') ?? null;

/**
 * The STAR to use for a landing direction. A pilot who filed the wrong direction's STAR is
 * moved to the other one from the same corner, unless already flying a part only the filed
 * one has. Then the flight keeps it, and shares the sequence at every place both STARs cross.
 */
function chooseStar(
  track: Track | null, plan: FlightPlan, filed: Route, flow: string, airport: AirportConfig, nav: NavData, now: Sec,
): { star: string | null; kept: boolean } {
  const name = starName(filed);
  const config = name ? airport.stars[name] : undefined;
  if (!name || !config || config.flows.includes(flow)) return { star: name, kept: false };
  const others = Object.entries(airport.stars)
    .filter(([n, s]) => n !== name && s.gate === config.gate && s.flows.includes(flow) && !s.atcAssigned && nav.procedures[airport.icao]?.stars[n])
    .map(([n]) => ({ star: n, route: parseRoute(plan, nav, { star: n }) }));
  // Prefer one that has the pilot's transition.
  const other = others.find((o) => o.route.complete) ?? others[0];
  if (!other) return { star: name, kept: true };
  if (!track) return { star: other.star, kept: false };
  const next = remainingRoute(positionAt(track, now), track.trackDeg, filed).ahead[0];
  const onlyOld = next !== undefined && !other.route.points.some((p) => p.name === next.name);
  return onlyOld ? { star: name, kept: true } : { star: other.star, kept: false };
}

export interface MatchContext {
  airport: AirportConfig;
  network: Network;
  nav: NavData;
  performance: PerformanceData;
  weather: Weathered;
  now: Sec;
}

/** Turn a prediction into stops, keeping only the places where flights are spaced. */
function stopsOf(prediction: Prediction, network: Network, meterFix: string | null, terminalDelaySec: number): { stops: Stop[]; speedSec: number } {
  const stops: Stop[] = [];
  let leg: string[] = [];
  let before = { eta: 0, latest: 0 };
  let speedSec = 0;
  const { crossings } = prediction;
  const places = crossings.map((c) => network.byName[c.name] ?? (network.points[c.name] ? c.name : null));
  crossings.forEach((c, i) => {
    // One stop for each place. A route may name it twice, such as JJEDI and then SITTH: the last one counts.
    const id = places.includes(places[i] ?? '', i + 1) ? null : (places[i] ?? null);
    const last = i === crossings.length - 1;
    if (!id && !last) {
      leg.push(c.name);
      return;
    }
    if (stops.length === 0) speedSec = Math.max(0, Math.floor(c.latest - c.eta));
    const slack = stops.length === 0 ? 0 : Math.max(0, Math.floor(c.latest - before.latest - (c.eta - before.eta)));
    stops.push({ point: id ?? c.name, eta: Math.round(c.eta), groundspeedKt: c.groundspeedKt, leg: leg.join(' '), slackSec: slack });
    before = c;
    leg = [];
  });
  // Inside the meter fix all delay together must stay under dTmax, so share it out by time.
  const from = meterFix ? stops.findIndex((s) => s.point === meterFix) : 0;
  const start = stops[Math.max(0, from)]?.eta ?? 0;
  const total = (stops.at(-1)?.eta ?? 0) - start;
  for (let i = Math.max(0, from) + 1; i < stops.length; i++) {
    const s = stops[i];
    const p = stops[i - 1];
    if (s && p) s.slackSec = total > 0 ? Math.floor((terminalDelaySec * (s.eta - p.eta)) / total) : 0;
  }
  return { stops, speedSec };
}

/**
 * Every way this flight could land on the runways in use, with times at each place it
 * will be spaced. An empty `options` always comes with a reason in `notes`.
 */
export function matchFlight(track: Track, landings: Landing[], ctx: MatchContext): Arriving {
  const { id, callsign, plan } = track.report;
  if (!plan) return { id, callsign, cwt: null, options: [], notes: ['No flight plan'] };
  return waysIn({ id, callsign }, plan, track, landings, ctx, (route) => predict(track, route, ctx.performance, ctx.airport.elevationFt.value, ctx.weather, ctx.now));
}

/** The same for a flight on the ground that takes off at `ctx.now`. Never a gate time. */
export function matchDeparture(flight: { id: string; callsign: string }, plan: FlightPlan, landings: Landing[], ctx: MatchContext, departing?: string[]): Arriving {
  const fromFt = elevationOf(ctx.nav, plan.departure);
  return waysIn(flight, plan, null, landings, ctx, (route) => predictFromTakeoff(plan, route, ctx.performance, fromFt, ctx.airport.elevationFt.value, ctx.weather, ctx.now), departing);
}

function waysIn(
  flight: { id: string; callsign: string }, plan: FlightPlan, track: Track | null, landings: Landing[], ctx: MatchContext,
  fly: (route: Route) => Prediction | null, departing?: string[],
): Arriving {
  const { airport, network, nav, performance, now } = ctx;
  const result: Arriving = {
    ...flight, cwt: performance.types[plan.aircraftType]?.[2] ?? null, options: [], notes: [], route: plan.route, ...(track?.trackDeg === null && { unsure: true }),
  };
  const filed = parseRoute(plan, nav);
  if (filed.points.length === 0) return { ...result, notes: filed.notes };

  const notes = new Set<string>();
  const done = new Set<string>();
  for (const landing of landings) {
    const { star, kept } = chooseStar(track, plan, filed, landing.flow, airport, nav, now);
    const config = star ? airport.stars[star] : undefined;
    if (kept) notes.add(`Already on ${filed.star ?? ''}, which is not for landing ${landing.flow}`);
    for (const runway of landing.runways) {
      const threshold = airport.runways.value[runway];
      if (!threshold || done.has(runway)) continue;
      done.add(runway);
      const via = kept ? undefined : config?.via?.[landing.flow];
      const route = parseRoute(plan, nav, { runway, ...(star && { star }), ...(via && { via }), ...(departing && { departing }) });
      const path = crossPoints(
        toRunway(route.points, runwayPoint(runway), threshold, airport.finalJoinNm.value),
        network,
        config ? MATCH.starNm : MATCH.looseNm,
        (p) => (config ? p.kind !== 'terminal' : p.kind === 'meterFix'),
      );
      const prediction = fly({ ...route, points: path });
      if (!prediction || prediction.crossings.length === 0) continue;
      for (const r of prediction.reasons) notes.add(r);

      const passed = new Set(path.map((p) => network.byName[p.name] ?? p.name));
      const meterFixes = new Set(Object.values(network.points).filter((p) => p.kind === 'meterFix').map((p) => p.id));
      const own = config ? (network.byName[config.meterFix] ?? null) : null;
      const meterFix = own && passed.has(own) ? own : (path.map((p) => network.byName[p.name] ?? p.name).findLast((n) => meterFixes.has(n)) ?? null);
      if (!meterFix) notes.add('No meter fix: takes a runway time only');
      const { stops, speedSec } = stopsOf(prediction, network, meterFix, airport.terminalDelaySec.value);
      const ahead = meterFix !== null && stops.some((s) => s.point === meterFix);
      result.options.push({ landing: landing.id, runway, star: route.star, meterFix: ahead ? meterFix : null, stops, speedSec });
    }
  }
  if (result.options.length === 0) notes.add('No arrival time can be worked out');
  return { ...result, notes: [...notes] };
}

