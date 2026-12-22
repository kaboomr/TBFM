/** Made-up traffic for flows, for tests and simulation. Routes are real, flights and errors are not. */
import { loadNav, loadPerformance } from '../navdata/load.ts';
import {
  airportPosition, matchDeparture, matchRule, motionOf, parseRoute, predictFromTakeoff, SHARED, timeAt,
  type Arriving, type FlightPlan, type FlowContext, type FlowFlight, type FlowRule, type LatLon, type Motion, type Route, type ScheduleContext, type Sec, type Wake,
} from '../../packages/engine/src/index.ts';
import { T0, WAKE } from './traffic.ts';

export const NAV = loadNav();
export const PERFORMANCE = loadPerformance();
export { T0, WAKE };

export const rule = (over: Partial<FlowRule> = {}): FlowRule => ({
  id: 'r1', name: 'Test flow', active: true, destinations: ['KCLT'], centers: [], centerUse: 'either', place: { kind: 'fix', fix: 'JONZE' },
  miles: 20, streams: 'one', bandsFt: [], departures: [], lowestFt: null, highestFt: null, types: [], from: null, to: null,
  extraSec: 0, pastNm: 0, assumeNm: 10, exempt: [], reason: '', requestedBy: '', providedBy: '', ...over,
});

export const flowContext = (rules: FlowRule[], now: Sec = T0, over: Partial<FlowContext> = {}): FlowContext => ({
  rules, wake: WAKE as Wake, window: { earlySec: 0, lateSec: 0 }, taxiMin: { default: 0 }, arrivals: {}, now, ...over,
});

/** A path through places at a given speed for each mile flown. */
export function fakeMotion(places: { name?: string; at: LatLon }[], start: Sec, speed: (nm: number) => number): Motion {
  const m: Motion = { nm: [0], at: [places[0]?.at ?? { lat: 0, lon: 0 }], time: [start], kt: [speed(0)], ft: [35000], names: [places[0]?.name ?? ''] };
  places.slice(1).forEach((p, i) => {
    const from = places[i]?.at ?? p.at;
    const nm = Math.hypot((p.at.lat - from.lat) * 60, (p.at.lon - from.lon) * 60 * Math.cos((from.lat * Math.PI) / 180));
    const steps = Math.ceil(nm / 5);
    for (let k = 1; k <= steps; k++) {
      const before = m.nm.at(-1) ?? 0;
      const here = before + nm / steps;
      m.nm.push(here);
      m.time.push((m.time.at(-1) ?? 0) + (3600 * (nm / steps)) / speed((before + here) / 2));
      m.kt.push(speed(here));
      m.ft.push(35000);
      m.at.push({ lat: from.lat + ((p.at.lat - from.lat) * k) / steps, lon: from.lon + ((p.at.lon - from.lon) * k) / steps });
      m.names.push(k === steps ? (p.name ?? '') : '');
    }
  });
  return m;
}

/** A plain world: the stream flies north along 85W to FIX at 35N and on to 38N. */
export const FIX = { lat: 35, lon: -85 };
const north = (lat: number): { at: LatLon } => ({ at: { lat, lon: -85 } });
export interface Toy {
  id: string;
  kt?: number | ((nm: number) => number);
  /** Overflight: seconds after T0 that it crosses FIX. */
  crosses?: number;
  /** Departure: airport, and where it joins 85W. */
  from?: { name: string; at: LatLon; joinsAt: number };
  rules?: string[];
  cwt?: string;
}
export function toy({ id, kt = 450, crosses, from, rules = ['r1'], cwt = 'F' }: Toy): FlowFlight {
  const speed = typeof kt === 'number' ? () => kt : kt;
  const places = from ? [{ name: from.name, at: from.at }, north(from.joinsAt), { name: 'FIX', at: FIX }, north(38)] : [north(30), { name: 'FIX', at: FIX }, north(38)];
  const plain = fakeMotion(places, 0, speed);
  const at = plain.names.indexOf('FIX');
  const nm = plain.nm[at] ?? 0;
  const moved = (sec: number): Motion => ({ ...plain, time: plain.time.map((t) => t + sec) });
  const start = T0 + (crosses ?? 0) - (plain.time[at] ?? 0);
  return {
    id, callsign: id, cwt, departure: from?.name ?? 'KFAR', arrival: 'KCLT', home: from?.at ?? null, goal: null, airborne: !from, moving: false, lost: false, slowestAt: null,
    matches: rules.map((r) => ({ rule: r, nm, position: FIX, at: 0, altitudeFt: 35000, groundspeedKt: plain.kt[at] ?? 0, streams: ['all'], exempt: false, assumed: false, why: [] })), perhaps: [],
    path: (takeoff) => moved(from ? takeoff : start),
  };
}
/** 60 nm west of the stream, or east. It meets the stream at the given latitude. */
export const WEST = { name: 'KWWW', at: { lat: 32.5, lon: -86.2 }, joinsAt: 33 };
export const EAST = { name: 'KEEE', at: { lat: 33, lon: -83.7 }, joinsAt: 33.8 };

export interface RealRoute {
  departure: string;
  route: string;
  arrival?: string;
}
/** Routes to KCLT over JONZE. Departures join the ones from the west at CNTLR. */
export const OVER: RealRoute[] = [
  { departure: 'KIAH', route: 'MEI BESTT JONZE8' },
  { departure: 'KMSY', route: 'MGM BESTT JONZE8' },
  { departure: 'KAUS', route: 'MEI BESTT JONZE8' },
];
export const DEPARTURES: RealRoute[] = [
  { departure: 'KATL', route: 'PHIIL3 PHIIL CNTLR JONZE8' },
  { departure: 'KBHM', route: 'BESTT JONZE8' },
  { departure: 'KMGM', route: 'BESTT JONZE8' },
  { departure: 'KCSG', route: 'BESTT JONZE8' },
];

/** Routes to KDFW over YUYUN, for a flight under a flow and arrival metering together. */
export const DFW_OVER: RealRoute[] = ['KMCO', 'KJAX', 'KTPA'].map((departure) => ({ departure, arrival: 'KDFW', route: 'YUYUN BEREE3' }));
export const DFW_DEPARTURES: RealRoute[] = ['KATL', 'KBHM', 'KMGM'].map((departure) => ({ departure, arrival: 'KDFW', route: 'YUYUN BEREE3' }));

interface Path {
  motion: Motion;
  plan: FlightPlan;
  route: Route;
}
const plans = new Map<string, Path>();
/** The predicted path of a real route in still air, taking off at time zero. */
export function realPath(r: RealRoute, type: string, cruiseFt = 33000): Path {
  const key = `${r.departure} ${r.arrival ?? 'KCLT'} ${r.route} ${type} ${cruiseFt}`;
  let found = plans.get(key);
  if (!found) {
    const plan: FlightPlan = { aircraftType: type, departure: r.departure, arrival: r.arrival ?? 'KCLT', rules: 'I', cruiseTasKt: null, cruiseAltitudeFt: cruiseFt, departureTime: '', enrouteTime: '', route: r.route, revision: 1 };
    const route = parseRoute(plan, NAV);
    const from = NAV.airports[r.departure];
    const p = predictFromTakeoff(plan, route, PERFORMANCE, from?.[2] ?? 0, NAV.airports[plan.arrival]?.[2] ?? 0, { at: null, run: null }, 0, SHARED.everyNm);
    if (!p || !from) throw new Error(`Cannot fly ${key}`);
    found = { plan, route, motion: motionOf({ position: { lat: from[0], lon: from[1] }, time: 0, groundspeedKt: 180, altitudeFt: from[2], name: r.departure }, p) };
    plans.set(key, found);
  }
  return found;
}

/** The same flight as the arrival scheduler sees it, taking off at `takeoff`. */
export function landingOf(r: Real, ctx: ScheduleContext, takeoff: Sec): Arriving {
  const { plan } = realPath(r, r.type);
  const landings = ctx.settings.landings.flatMap((l) => ctx.airport.landings.filter((x) => x.id === l.id));
  return matchDeparture({ id: r.id, callsign: r.id }, plan, landings, { airport: ctx.airport, network: ctx.network, nav: NAV, performance: PERFORMANCE, weather: { at: null, run: null }, now: takeoff });
}

export interface Real extends RealRoute {
  id: string;
  type: string;
  /** Takeoff for an overflight. A departure without one is still on the ground. */
  tookOff?: Sec;
  /** Share of the predicted speed it really flies. Only the simulation knows this. */
  factor?: number;
}

/** A flight on a real route at time `now`, as the engine would see it. */
export function real(r: Real, rules: FlowRule[], now: Sec): FlowFlight | null {
  const { motion, plan, route } = realPath(r, r.type);
  const factor = r.factor ?? 1;
  const home = airportPosition(NAV, r.departure);
  let path: (t: Sec) => Motion = (t) => ({ ...motion, time: motion.time.map((x) => x + t) });
  if (r.tookOff !== undefined) {
    // The part still ahead, at predicted speeds from where it really is.
    const flown = (now - r.tookOff) * factor;
    const i = motion.time.findIndex((t) => t > flown);
    if (i < 1) return null;
    const [t0, t1, n0, n1] = [motion.time[i - 1] ?? 0, motion.time[i] ?? 0, motion.nm[i - 1] ?? 0, motion.nm[i] ?? 0];
    const [a, b] = [motion.at[i - 1], motion.at[i]];
    if (!a || !b) return null;
    const share = (flown - t0) / (t1 - t0);
    const here = n0 + share * (n1 - n0);
    const rest: Motion = {
      nm: [0, ...motion.nm.slice(i).map((x) => x - here)], time: [now, ...motion.time.slice(i).map((t) => now + t - flown)],
      at: [{ lat: a.lat + share * (b.lat - a.lat), lon: a.lon + share * (b.lon - a.lon) }, ...motion.at.slice(i)],
      kt: [motion.kt[i - 1] ?? 0, ...motion.kt.slice(i)], ft: [motion.ft[i - 1] ?? 0, ...motion.ft.slice(i)], names: ['', ...motion.names.slice(i)],
    };
    path = () => rest;
  }
  const seen = path(now);
  const type = PERFORMANCE.types[r.type];
  const matches = rules.flatMap((x) => {
    const m = matchRule(x, { callsign: r.id, plan, engine: type?.[0] ?? null, route, motion: seen, airborne: r.tookOff !== undefined }, NAV);
    return m && 'match' in m ? [m.match] : [];
  });
  const first = matches[0];
  return {
    id: r.id, callsign: r.id, cwt: type?.[2] ?? null, departure: r.departure, arrival: plan.arrival, home, goal: airportPosition(NAV, plan.arrival),
    airborne: r.tookOff !== undefined, moving: false, lost: false, matches, perhaps: [], path, slowestAt: first ? now + (timeAt(seen, first.nm) - now) / 0.9 : null,
  };
}
/** Seconds after takeoff that a route reaches the first place of a rule. */
export function secondsTo(r: RealRoute, type: string, x: FlowRule): number {
  const { departure, arrival, route } = r;
  const f = real({ departure, route, ...(arrival && { arrival }), id: 'x', type }, [x], 0);
  const m = f?.matches[0];
  return f && m ? timeAt(f.path(0), m.nm) : NaN;
}
