/** Made-up arrival traffic on the real STARs, for tests and simulation. */
import { readFileSync } from 'node:fs';
import { loadNav } from '../navdata/load.ts';
import {
  buildNetwork, crossPoints, distanceNm, emptySchedule, MATCH, parseRoute, runwayPoint, schedule, toRunway,
  type AirportConfig, type Arriving, type Network, type Option, type RoutePoint, type Schedule, type ScheduleContext, type Settings, type Stop, type Wake,
} from '../../packages/engine/src/index.ts';

export const NAV = loadNav();
const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../config/${path}`, import.meta.url), 'utf8'));
export const KATL = read('airports/KATL.json') as AirportConfig;
export const KDFW = read('airports/KDFW.json') as AirportConfig;
export const T0 = 1_800_000_000;
export const WAKE = read('wake.json') as Wake;
export const NETWORKS: Record<string, Network> = { KATL: buildNetwork(KATL, NAV), KDFW: buildNetwork(KDFW, NAV) };
export const NONE = { landed: new Set<string>(), lost: new Set<string>() };

/** Repeatable random numbers (mulberry32), so a failing case can be run again. */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const settings = (airport: AirportConfig, ...landings: Settings['landings']): Settings => ({
  landings: landings.length > 0 ? landings : [{ id: airport.landings[0]?.id ?? '', rate: Object.values(airport.landings[0]?.rates.value ?? {})[0] ?? 0, from: null }],
  blocked: [],
  extraSec: 0,
});

export const context = (airport: AirportConfig, now = T0, over: Partial<Settings> = {}): ScheduleContext => ({
  airport, network: NETWORKS[airport.icao] ?? { points: {}, byName: {} }, wake: WAKE, settings: { ...settings(airport), ...over }, now,
});

const paths = new Map<string, RoutePoint[]>();
/** The path from a transition to a runway, with every place a flight is spaced. */
export function pathOf(airport: AirportConfig, star: string, transition: string, runway: string, flow: string): RoutePoint[] {
  const key = [airport.icao, star, transition, runway, flow].join();
  let path = paths.get(key);
  if (!path) {
    const via = airport.stars[star]?.via?.[flow];
    const route = parseRoute(
      { aircraftType: 'B738', departure: 'KSEA', arrival: airport.icao, rules: 'I', cruiseTasKt: 450, cruiseAltitudeFt: 34000, departureTime: '', enrouteTime: '', revision: 1, route: `${transition} ${NAV.procedures[airport.icao]?.stars[star]?.code ?? ''}` },
      NAV,
      { runway, ...(via && { via }) });
    const threshold = airport.runways.value[runway];
    if (!threshold) throw new Error(`No runway ${runway}`);
    path = crossPoints(toRunway(route.points.slice(1), runwayPoint(runway), threshold, 10), NETWORKS[airport.icao] ?? { points: {}, byName: {} }, MATCH.starNm, (p) => p.kind !== 'terminal');
    paths.set(key, path);
  }
  return path;
}

/** A plain speed for each distance to go. Only spacing is tested here, not ETAs. */
const speedAt = (toGo: number, factor: number): number => (toGo > 60 ? 430 : toGo > 30 ? 330 : toGo > 10 ? 230 : 140) * factor;

/** A flight that starts `lateSec` after `now` at the first point of a transition. */
export function flight(
  airport: AirportConfig, id: string, way: { star: string; transition: string; cwt?: string | null; start: number; speed?: number }, use: Settings,
): Arriving {
  const options: Option[] = [];
  const done = new Set<string>();
  for (const active of use.landings) {
    const landing = airport.landings.find((l) => l.id === active.id);
    for (const runway of landing?.runways ?? []) {
      if (!landing || done.has(runway)) continue;
      done.add(runway);
      options.push(optionOf(airport, way, landing.id, landing.flow, runway));
    }
  }
  return { id, callsign: id, cwt: way.cwt === undefined ? 'F' : way.cwt, options, notes: [] };
}

function optionOf(airport: AirportConfig, way: Parameters<typeof flight>[2], landing: string, flow: string, runway: string): Option {
  const network = NETWORKS[airport.icao];
  const config = airport.stars[way.star];
  // As the matcher does: change to the other direction's STAR of the same corner.
  const star = config?.flows.includes(flow)
    ? way.star
    : (Object.entries(airport.stars).find(([n, s]) => s.gate === config?.gate && s.flows.includes(flow) && !s.atcAssigned && NAV.procedures[airport.icao]?.stars[n]?.transitions[way.transition])?.[0] ?? way.star);
  const path = pathOf(airport, star, way.transition, runway, flow);
  const toGo = [0];
  for (let i = path.length - 1; i > 0; i--) {
    const [a, b] = [path[i - 1], path[i]];
    if (a && b) toGo.unshift((toGo[0] ?? 0) + distanceNm(a.position, b.position));
  }
  const speed = way.speed ?? 1;
  const own = network?.byName[airport.stars[star]?.meterFix ?? ''] ?? null;
  const stops: Stop[] = [];
  let t = way.start;
  let leg: string[] = [];
  path.forEach((p, i) => {
    const left = toGo[i] ?? 0;
    if (i > 0) t += (3600 * ((toGo[i - 1] ?? 0) - left)) / speedAt(left, speed);
    const point = network?.byName[p.name] ?? (network?.points[p.name] ? p.name : null);
    if (!point && i < path.length - 1) {
      leg.push(p.name);
      return;
    }
    stops.push({ point: point ?? p.name, eta: Math.round(t), groundspeedKt: speedAt(left, speed), leg: leg.join(' '), slackSec: 0 });
    leg = [];
  });
  const fix = Math.max(0, stops.findIndex((s) => s.point === own));
  const inside = (stops.at(-1)?.eta ?? 0) - (stops[fix]?.eta ?? 0);
  stops.forEach((s, i) => {
    const flown = s.eta - (stops[i - 1]?.eta ?? s.eta);
    s.slackSec = i === 0 ? 0 : Math.floor(i <= fix ? flown * 0.1 : (airport.terminalDelaySec.value * flown) / inside);
  });
  return { landing, runway, star, meterFix: own, stops, speedSec: 60 };
}

export const CATEGORIES = ['A', 'B', 'C', 'D', 'E', 'F', 'F', 'F', 'F', 'G', 'H', 'I', null];

/** A random rush: every STAR and transition in use for a landing direction, with a realistic mix of types. */
export function rush(airport: AirportConfig, rand: () => number, count: number, overSec: number, use: Settings, now = T0): Arriving[] {
  const flows = use.landings.map((l) => airport.landings.find((c) => c.id === l.id)?.flow ?? '');
  const ways = Object.entries(airport.stars)
    .filter(([n, s]) => s.flows.some((f) => flows.includes(f)) && NAV.procedures[airport.icao]?.stars[n])
    .flatMap(([star]) => Object.keys(NAV.procedures[airport.icao]?.stars[star]?.transitions ?? {}).map((transition) => ({ star, transition })));
  return Array.from({ length: count }, (_, i) => {
    const way = ways[Math.floor(rand() * ways.length)] ?? { star: '', transition: '' };
    const f = flight(airport, `F${String(i).padStart(3, '0')}`, { ...way, cwt: CATEGORIES[Math.floor(rand() * CATEGORIES.length)] ?? null, start: 0, speed: 0.85 + rand() * 0.3 }, use);
    // Spread by landing time, not by start, or far transitions would arrive last.
    const shift = Math.round(now + 600 + rand() * overSec) - (f.options[0]?.stops.at(-1)?.eta ?? 0);
    for (const o of f.options) {
      for (const s of o.stops) s.eta += shift;
      // Places already behind it are gone.
      while (o.stops.length > 1 && (o.stops[0]?.eta ?? 0) <= now) {
        if (o.stops[0]?.point === o.meterFix) o.meterFix = null;
        o.stops.shift();
      }
      if (o.stops[0]) o.stops[0].slackSec = 0;
    }
    return f;
  });
}

export const first = (flights: Arriving[], ctx: ScheduleContext): Schedule => schedule(emptySchedule(ctx.now), flights, NONE, ctx);
