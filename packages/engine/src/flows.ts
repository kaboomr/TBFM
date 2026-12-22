import { inCenter } from './airspace.ts';
import { bearingDeg, destination, distanceNm } from './geo.ts';
import { altitudeAt, nearestOn, SHARED, speedAt, timeAt, type Motion } from './motion.ts';
import type { NavData } from './navdata.ts';
import type { Engine } from './performance.ts';
import { parseLatLon, type Route } from './route.ts';
import type { FlightPlan, LatLon, Sec } from './types.ts';

/** Our assumptions for deciding which flights a flow covers. */
export const FLOW = {
  /** A route this close to the fix goes over it. */
  overNm: SHARED.widthNm,
  /** A route that only comes this close is listed as "might match". */
  perhapsNm: 30,
  /** Same, for a route that is not fully understood. */
  unclearNm: 100,
  /** This close to the edge of an altitude band, a flight counts in both. */
  bandEdgeFt: 1000,
};

/** Where flights are spaced: over a fix, across a line, or out of one center into another. */
export type FlowPlace =
  | { kind: 'fix'; fix: string }
  | { kind: 'line'; from: string; to: string }
  | { kind: 'boundary'; leaving: string; entering: string };

/**
 * One miles-in-trail rule. The fields follow PROMPT.md, checked against the kinds of entry on
 * the FAA's restriction form (docs/references.md). Two rules may cover one flight.
 */
export interface FlowRule {
  id: string;
  name: string;
  active: boolean;
  destinations: string[];
  /** Empty means anywhere. */
  centers: string[];
  /** `departs`: took off inside a center. `transits`: flies through one but took off elsewhere. */
  centerUse: 'transits' | 'departs' | 'either';
  place: FlowPlace;
  miles: number;
  /** Which flights are spaced from each other: all of them, or only those alike. */
  streams: 'one' | 'altitude' | 'route' | 'engine';
  /** Edges between altitude bands, in feet. */
  bandsFt: number[];
  /** Empty means any. */
  departures: string[];
  /** Predicted altitude at the place. */
  lowestFt: number | null;
  highestFt: number | null;
  /** ICAO types, or JET, TURBOPROP or PISTON. Empty means any. */
  types: string[];
  /** Crossing times covered. Null means no limit. */
  from: Sec | null;
  to: Sec | null;
  /** Seconds added to every gap. */
  extraSec: number;
  /** A faster follower must still be spaced this far past the place. */
  pastNm: number;
  /** Callsigns that are never delayed. Others are still spaced from them. */
  exempt: string[];
  /** Why the flow exists, who asked for it and who applies it. Shown, not used. */
  reason: string;
  requestedBy: string;
  providedBy: string;
}

export interface FlowMatch {
  rule: string;
  /** Miles along the flight's path. */
  nm: number;
  position: LatLon;
  at: Sec;
  altitudeFt: number;
  groundspeedKt: number;
  /** Two flights are spaced if they have a stream in common. */
  streams: string[];
  exempt: boolean;
  /** Why it matched, in plain words. */
  why: string[];
}

/** What a rule is tested against. */
export interface FlowSubject {
  callsign: string;
  plan: FlightPlan;
  engine: Engine | null;
  route: Route;
  /** From here on, or from takeoff. Null if it could not be predicted. */
  motion: Motion | null;
  airborne: boolean;
}

export type MatchResult = { match: FlowMatch } | { unclear: string } | null;

const placeName = (p: FlowPlace): string => (p.kind === 'fix' ? p.fix : p.kind === 'line' ? `${p.from}-${p.to}` : `${p.leaving}/${p.entering} boundary`);
export const placeText = placeName;

/** A named point, using the one nearest to where the flight goes when a name is used twice. */
function pointNamed(name: string, nav: NavData, near: LatLon): LatLon | null {
  const typed = parseLatLon(name);
  if (typed) return typed;
  const list = Object.hasOwn(nav.points, name) ? (nav.points[name] ?? []) : [];
  let best: LatLon | null = null;
  for (let i = 0; i + 1 < list.length; i += 2) {
    const p = { lat: list[i] ?? 0, lon: list[i + 1] ?? 0 };
    if (!best || distanceNm(p, near) < distanceNm(best, near)) best = p;
  }
  return best;
}

/** What is wrong with a rule, in words. Empty means it can be used. */
export function ruleProblems(rule: FlowRule, nav: NavData): string[] {
  const out: string[] = [];
  const center = (c: string): void => {
    if (!nav.centers || !Object.hasOwn(nav.centers, c)) out.push(`${c || 'A blank'} is not a center we have a boundary for`);
  };
  const point = (name: string): void => {
    if (!parseLatLon(name) && !Object.hasOwn(nav.points, name)) out.push(`${name || 'A blank'} is not a fix in the FAA data`);
  };
  if (rule.destinations.length === 0) out.push('Give at least one destination');
  for (const a of [...rule.destinations, ...rule.departures]) if (!Object.hasOwn(nav.airports, a)) out.push(`${a} is not in the FAA airport data. Use the four-letter code`);
  rule.centers.forEach(center);
  if (rule.place.kind === 'fix') point(rule.place.fix);
  else if (rule.place.kind === 'line') [rule.place.from, rule.place.to].forEach(point);
  else [rule.place.leaving, rule.place.entering].forEach(center);
  if (!(rule.miles > 0 && rule.miles <= 200)) out.push('Miles in trail must be from 1 to 200');
  if (!(rule.extraSec >= 0) || !(rule.pastNm >= 0)) out.push('Extra time and distance cannot be negative');
  if (rule.streams === 'altitude' && rule.bandsFt.length === 0) out.push('Give the altitude that splits the bands');
  if (rule.from !== null && rule.to !== null && rule.to <= rule.from) out.push('The end is before the start');
  return out;
}

/** Miles along a path where it crosses the segment from `a` to `b`, or null. Flat-earth over each short leg. */
function crossesLine(m: Motion, a: LatLon, b: LatLon): number | null {
  for (let i = 0; i + 1 < m.at.length; i++) {
    const [p, q] = [m.at[i], m.at[i + 1]];
    if (!p || !q) continue;
    const k = Math.cos((p.lat * Math.PI) / 180);
    const [dx, dy] = [(q.lon - p.lon) * k, q.lat - p.lat];
    const [ex, ey] = [(b.lon - a.lon) * k, b.lat - a.lat];
    const [fx, fy] = [(a.lon - p.lon) * k, a.lat - p.lat];
    const det = dx * ey - dy * ex;
    if (det === 0) continue;
    const along = (fx * ey - fy * ex) / det;
    const across = (fx * dy - fy * dx) / det;
    if (along >= 0 && along <= 1 && across >= 0 && across <= 1) return (m.nm[i] ?? 0) + along * ((m.nm[i + 1] ?? 0) - (m.nm[i] ?? 0));
  }
  return null;
}

/** Miles along a path where it goes from one center straight into another, or null. */
function crossesBoundary(m: Motion, leaving: string, entering: string, nav: NavData): number | null {
  const { centers } = nav;
  if (!centers) return null;
  const inside = (i: number, along: number, center: string): boolean => {
    const [p, q] = [m.at[i], m.at[i + 1] ?? m.at[i]];
    if (!p || !q) return false;
    const [ft, ft2] = [m.ft[i] ?? 0, m.ft[i + 1] ?? m.ft[i] ?? 0];
    const here = along === 0 ? p : destination(p, bearingDeg(p, q), along * distanceNm(p, q));
    return inCenter(here, ft + along * (ft2 - ft), center, centers);
  };
  let was = false;
  for (let i = 0; i < m.at.length; i++) {
    if (was && inside(i, 0, entering)) {
      // Halve the leg until the crossing is known to well under a mile.
      let [low, high] = [0, 1];
      for (let k = 0; k < 8; k++) {
        const middle = (low + high) / 2;
        if (inside(i - 1, middle, entering)) high = middle;
        else low = middle;
      }
      return (m.nm[i - 1] ?? 0) + high * ((m.nm[i] ?? 0) - (m.nm[i - 1] ?? 0));
    }
    if (inside(i, 0, leaving)) was = true;
    else if (!inside(i, 0, entering)) was = false;
  }
  return null;
}

/** The centers a filed route goes through, including the part already flown. Heights are the cruise level away from the ends. */
function flownThrough(route: Route, plan: FlightPlan, centers: string[], nav: NavData): string | null {
  const boundaries = nav.centers;
  if (!boundaries) return null;
  const { points } = route;
  const cruise = plan.cruiseAltitudeFt ?? 35_000;
  for (let i = 0; i + 1 < points.length; i++) {
    const [a, b] = [points[i], points[i + 1]];
    if (!a || !b) continue;
    const nm = distanceNm(a.position, b.position);
    const course = bearingDeg(a.position, b.position);
    for (let d = 0; d <= nm; d += 10) {
      const at = destination(a.position, course, d);
      const found = centers.find((c) => inCenter(at, cruise, c, boundaries));
      if (found) return found;
    }
  }
  return null;
}

/** Bands or groups a flight belongs to. One that could be in two is in both, so it is spaced from both. */
function streamsOf(rule: FlowRule, f: FlowSubject, m: Motion, nm: number, ft: number): string[] {
  switch (rule.streams) {
    case 'one': return ['all'];
    case 'engine': return f.engine === null ? ['jets', 'props'] : [f.engine === 'jet' ? 'jets' : 'props'];
    case 'route': {
      const before = m.names.findLast((n, i) => n !== '' && (m.nm[i] ?? 0) < nm - 0.01);
      return [`via ${before ?? 'direct'}`];
    }
    case 'altitude': {
      const edges = rule.bandsFt.toSorted((a, b) => a - b);
      const bandOf = (x: number): number => edges.filter((e) => x >= e).length;
      return [...new Set([bandOf(ft - FLOW.bandEdgeFt), bandOf(ft), bandOf(ft + FLOW.bandEdgeFt)])].map((b) => `band ${b + 1}`);
    }
  }
}

/** Whether a rule covers a flight, and why. Ours: VATSIM has no list of flights in a restriction. */
export function matchRule(rule: FlowRule, f: FlowSubject, nav: NavData): MatchResult {
  const { plan, route, motion } = f;
  if (!rule.destinations.includes(plan.arrival)) return null;
  if (rule.departures.length > 0 && !rule.departures.includes(plan.departure)) return null;
  const wanted = rule.types.map((t) => t.toUpperCase());
  if (wanted.length > 0 && !wanted.includes(plan.aircraftType) && !(f.engine && wanted.includes(f.engine.toUpperCase()))) {
    return f.engine === null ? { unclear: `Aircraft type ${plan.aircraftType || 'missing'} is not known` } : null;
  }
  const why = [`To ${plan.arrival}`];

  if (rule.centers.length > 0) {
    const home = Object.hasOwn(nav.airports, plan.departure) ? nav.airports[plan.departure] : undefined;
    const boundaries = nav.centers;
    if (!boundaries) return { unclear: 'Center boundaries have not loaded' };
    const from = home && rule.centers.find((c) => inCenter({ lat: home[0], lon: home[1] }, 0, c, boundaries));
    const through = from ?? flownThrough(route, plan, rule.centers, nav);
    if (!through) return route.complete ? null : nearPlace(rule, f, nav, `Route not fully understood: ${route.notes.join('. ')}`);
    if (rule.centerUse === 'departs' && !from) return null;
    if (rule.centerUse === 'transits' && from) return null;
    why.push(from ? `departs ${plan.departure} in ${from}` : `transits ${through}`);
  }
  if (!motion || motion.at.length < 2) return { unclear: route.notes.join('. ') || 'No predicted path' };

  let nm: number | null;
  const { place } = rule;
  if (place.kind === 'fix') {
    const named = motion.names.lastIndexOf(place.fix);
    if (named >= 0) {
      nm = motion.nm[named] ?? 0;
      why.push(`route has ${place.fix}`);
    } else {
      const position = pointNamed(place.fix, nav, motion.at.at(-1) ?? { lat: 0, lon: 0 });
      const near = position && nearestOn(motion, position, FLOW.overNm);
      // Nearest at the very start means it is behind, or it began beside the fix.
      nm = near && near.nm > 0 ? near.nm : null;
      if (near) why.push(`passes ${near.offNm.toFixed(1)} nm from ${place.fix}`);
    }
  } else if (place.kind === 'line') {
    const end = motion.at.at(-1) ?? { lat: 0, lon: 0 };
    const [a, b] = [pointNamed(place.from, nav, end), pointNamed(place.to, nav, end)];
    nm = a && b ? crossesLine(motion, a, b) : null;
    if (nm !== null) why.push(`crosses the line ${placeName(place)}`);
  } else {
    nm = crossesBoundary(motion, place.leaving, place.entering, nav);
    if (nm !== null) why.push(`goes from ${place.leaving} into ${place.entering}`);
  }
  if (nm === null) return nearPlace(rule, f, nav, route.complete ? null : `Route not fully understood: ${route.notes.join('. ')}`);

  const at = timeAt(motion, nm);
  const ft = altitudeAt(motion, nm);
  if ((rule.from !== null && at < rule.from) || (rule.to !== null && at >= rule.to)) return null;
  if ((rule.lowestFt !== null && ft < rule.lowestFt) || (rule.highestFt !== null && ft > rule.highestFt)) return null;
  const i = Math.max(0, motion.nm.findLastIndex((x) => x <= (nm ?? 0)));
  const [p, q] = [motion.at[i], motion.at[i + 1] ?? motion.at[i]];
  if (!p || !q) return null;
  return {
    match: {
      rule: rule.id, nm, at, altitudeFt: ft, groundspeedKt: speedAt(motion, nm),
      position: destination(p, bearingDeg(p, q), nm - (motion.nm[i] ?? 0)),
      streams: streamsOf(rule, f, motion, nm, ft),
      exempt: rule.exempt.includes(f.callsign), why,
    },
  };
}

/** A flight that does not match, but might if its route were clearer. */
function nearPlace(rule: FlowRule, f: FlowSubject, nav: NavData, doubt: string | null): MatchResult {
  const { place } = rule;
  if (place.kind !== 'fix') return doubt ? { unclear: doubt } : null;
  if (!f.motion) return { unclear: doubt ?? 'No predicted path' };
  const position = pointNamed(place.fix, nav, f.motion.at.at(-1) ?? { lat: 0, lon: 0 });
  const near = position && nearestOn(f.motion, position, doubt ? FLOW.unclearNm : FLOW.perhapsNm);
  if (!near || near.nm <= 0) return null;
  const passes = `Passes ${Math.round(near.offNm)} nm from ${place.fix}`;
  return { unclear: doubt ? `${passes}. ${doubt}` : passes };
}
