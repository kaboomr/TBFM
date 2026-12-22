import { inCenter } from './airspace.ts';
import { bearingDeg, destination, distanceNm } from './geo.ts';
import { altitudeAt, nearestOn, placeAt, SHARED, speedAt, timeAt, type Motion } from './motion.ts';
import { airportPosition, type NavData } from './navdata.ts';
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
  /** `at` says which place is meant when a name is used for more than one. */
  | { kind: 'fix'; fix: string; at?: LatLon }
  | { kind: 'line'; from: string; to: string; fromAt?: LatLon; toAt?: LatLon }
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
  /** An unclear airborne flight predicted to pass this close to the place has space kept for it. */
  assumeNm: number;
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
  /** Not known to be in the flow. Space is kept for it until a controller decides. */
  assumed: boolean;
  /** Why it matched, in plain words. */
  why: string[];
}

/** Where a flight would be spaced if it belongs to the flow after all. */
export interface PerhapsMatch extends FlowMatch {
  /** How far from the place its predicted path passes. */
  offNm: number;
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

/** `perhaps` is null if it does not come near the place, or has no predicted path. */
export type MatchResult = { match: FlowMatch } | { unclear: string; perhaps: PerhapsMatch | null } | null;

const placeName = (p: FlowPlace): string => (p.kind === 'fix' ? p.fix : p.kind === 'line' ? `${p.from}-${p.to}` : `${p.leaving}/${p.entering} boundary`);
export const placeText = placeName;

/** Every place a name stands for. More than one means a controller must say which is meant. */
export function placesNamed(name: string, nav: NavData): LatLon[] {
  const typed = parseLatLon(name);
  if (typed) return [typed];
  const list = Object.hasOwn(nav.points, name) ? (nav.points[name] ?? []) : [];
  const out: LatLon[] = [];
  for (let i = 0; i + 1 < list.length; i += 2) {
    const p = { lat: list[i] ?? 0, lon: list[i + 1] ?? 0 };
    if (!out.some((q) => distanceNm(p, q) < SAME_PLACE_NM)) out.push(p);
  }
  return out;
}

/** The place a rule means. Null if the name is unknown, or stands for several and none was chosen. */
function pointOf(name: string, chosen: LatLon | undefined, nav: NavData): LatLon | null {
  const all = placesNamed(name, nav);
  if (all.length < 2) return all[0] ?? null;
  return (chosen && all.find((p) => distanceNm(p, chosen) < SAME_PLACE_NM)) ?? null;
}

/** Closer than this, two entries for one name are the same place. Ours. */
const SAME_PLACE_NM = 0.5;

/** Where a place is, in words, so that two with one name can be told apart. */
export function whereIs(p: LatLon, nav: NavData): string {
  let [best, bestNm] = ['', Infinity];
  for (const [icao, a] of Object.entries(nav.airports)) {
    if (!/^[A-Z]{4}$/.test(icao) || Math.abs(a[0] - p.lat) > 3) continue;
    const nm = distanceNm(p, { lat: a[0], lon: a[1] });
    if (nm < bestNm) [best, bestNm] = [icao, nm];
  }
  const { centers } = nav;
  const center = centers && Object.keys(centers).find((c) => inCenter(p, 30_000, c, centers));
  const a = nav.airports[best];
  const side = a ? (['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(bearingDeg({ lat: a[0], lon: a[1] }, p) / 45) % 8] ?? '') : '';
  const deg = (v: number, [plus, minus]: [string, string]): string => `${Math.abs(v).toFixed(2)}${v < 0 ? minus : plus}`;
  return [`${deg(p.lat, ['N', 'S'])} ${deg(p.lon, ['E', 'W'])}`, a && `${Math.round(bestNm)} nm ${side} of ${best}`, center].filter(Boolean).join(', ');
}

/** What is wrong with a rule, in words. Empty means it can be used. */
export function ruleProblems(rule: FlowRule, nav: NavData): string[] {
  const out: string[] = [];
  const center = (c: string): void => {
    if (!nav.centers || !Object.hasOwn(nav.centers, c)) out.push(`${c || 'A blank'} is not a center we have a boundary for`);
  };
  const point = (name: string, chosen?: LatLon): void => {
    const all = placesNamed(name, nav);
    if (all.length === 0) out.push(`${name || 'A blank'} is not a fix in the FAA data`);
    else if (!pointOf(name, chosen, nav)) out.push(`There are ${all.length} places called ${name}. Choose the one you mean`);
  };
  if (rule.destinations.length === 0) out.push('Give at least one destination');
  for (const a of [...rule.destinations, ...rule.departures]) if (!airportPosition(nav, a)) out.push(`${a} is not an airport we know. Use the four-letter code`);
  rule.centers.forEach(center);
  if (rule.place.kind === 'fix') point(rule.place.fix, rule.place.at);
  else if (rule.place.kind === 'line') {
    point(rule.place.from, rule.place.fromAt);
    point(rule.place.to, rule.place.toAt);
  }
  else [rule.place.leaving, rule.place.entering].forEach(center);
  if (!(rule.miles > 0 && rule.miles <= 200)) out.push('Miles in trail must be from 1 to 200');
  if (!(rule.extraSec >= 0) || !(rule.pastNm >= 0)) out.push('Extra time and distance cannot be negative');
  if (!(rule.assumeNm >= 0 && rule.assumeNm <= 100)) out.push('Keeping space for unclear flights works from 0 to 100 miles');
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
  const points = route.origin ? [route.origin, ...route.points] : route.points;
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
  const maybe = (reason: string): MatchResult => ({ unclear: reason, perhaps: perhapsAt(rule, f, nav) });
  const wanted = rule.types.map((t) => t.toUpperCase());
  if (wanted.length > 0 && !wanted.includes(plan.aircraftType) && !(f.engine && wanted.includes(f.engine.toUpperCase()))) {
    return f.engine === null ? maybe(`Aircraft type ${plan.aircraftType || 'missing'} is not known`) : null;
  }
  const why = [`To ${plan.arrival}`];

  if (rule.centers.length > 0) {
    const home = Object.hasOwn(nav.airports, plan.departure) ? nav.airports[plan.departure] : undefined;
    const boundaries = nav.centers;
    if (!boundaries) return maybe('Center boundaries have not loaded');
    const from = home && rule.centers.find((c) => inCenter({ lat: home[0], lon: home[1] }, 0, c, boundaries));
    const through = from ?? flownThrough(route, plan, rule.centers, nav);
    if (!through) return route.complete ? null : nearPlace(rule, f, nav, `Route not fully understood: ${route.notes.join('. ')}`);
    if (rule.centerUse === 'departs' && !from) return null;
    if (rule.centerUse === 'transits' && from) return null;
    why.push(from ? `departs ${plan.departure} in ${from}` : `transits ${through}`);
  }
  if (!motion || motion.at.length < 2) return maybe(route.notes.join('. ') || 'No predicted path');

  const found = reaches(rule.place, motion, nav);
  if (!found) {
    const filed = f.airborne && filedAhead(f);
    if (filed && reaches(rule.place, filed, nav)) return maybe(`Filed over ${placeName(rule.place)}, but it is heading for ${motion.names.find((n) => n !== '') ?? 'its destination'}`);
    return nearPlace(rule, f, nav, route.complete ? null : `Route not fully understood: ${route.notes.join('. ')}`);
  }
  const at = timeAt(motion, found.nm);
  if ((rule.from !== null && at < rule.from) || (rule.to !== null && at >= rule.to)) return null;
  if (!covers(rule, altitudeAt(motion, found.nm))) return null;
  return { match: { ...crossingAt(rule, f, motion, found.nm), why: [...why, found.why] } };
}

const covers = (rule: FlowRule, ft: number): boolean => (rule.lowestFt === null || ft >= rule.lowestFt) && (rule.highestFt === null || ft <= rule.highestFt);

function crossingAt(rule: FlowRule, f: FlowSubject, motion: Motion, nm: number): Omit<FlowMatch, 'why'> {
  const ft = altitudeAt(motion, nm);
  return {
    rule: rule.id, nm, at: timeAt(motion, nm), altitudeFt: ft, groundspeedKt: speedAt(motion, nm), position: placeAt(motion, nm),
    streams: streamsOf(rule, f, motion, nm, ft), exempt: rule.exempt.includes(f.callsign), assumed: false,
  };
}

/**
 * Where an unclear flight would count as crossing: the point of its predicted path nearest the
 * place. Null if it never comes near, or crosses at a height or time the rule does not cover.
 * VATSIM approximation: PROMPT.md says to list unclear flights, not how to keep space for them.
 */
function perhapsAt(rule: FlowRule, f: FlowSubject, nav: NavData): PerhapsMatch | null {
  const { motion } = f;
  if (!motion || motion.at.length < 2) return null;
  const near = passes(rule.place, motion, nav);
  // Nearest at the very start means that it is already past.
  if (!near || near.nm <= 0) return null;
  const at = timeAt(motion, near.nm);
  if ((rule.from !== null && at < rule.from) || (rule.to !== null && at >= rule.to) || !covers(rule, altitudeAt(motion, near.nm))) return null;
  return { ...crossingAt(rule, f, motion, near.nm), offNm: near.offNm, why: [`passes ${near.offNm.toFixed(1)} nm from ${placeName(rule.place)}`] };
}

/** The point of a path nearest to the place, within `unclearNm`. */
function passes(place: FlowPlace, m: Motion, nav: NavData): { nm: number; offNm: number } | null {
  const over = reaches(place, m, nav);
  if (over) return { nm: over.nm, offNm: over.offNm };
  if (place.kind === 'fix') {
    const p = pointOf(place.fix, place.at, nav);
    return p && nearestOn(m, p, FLOW.unclearNm);
  }
  let best: { nm: number; offNm: number } | null = null;
  const take = (nm: number, offNm: number): void => {
    if (offNm < (best?.offNm ?? FLOW.unclearNm)) best = { nm, offNm };
  };
  if (place.kind === 'line') {
    const [a, b] = [pointOf(place.from, place.fromAt, nav), pointOf(place.to, place.toAt, nav)];
    if (!a || !b) return null;
    // The path does not cross the line, so the nearest approach is at an end of one or the other.
    const line: Motion = { nm: [0, distanceNm(a, b)], at: [a, b], time: [0, 0], kt: [0, 0], ft: [0, 0], names: ['', ''] };
    for (const end of [a, b]) {
      const near = nearestOn(m, end, FLOW.unclearNm);
      if (near) take(near.nm, near.offNm);
    }
    m.at.forEach((p, i) => {
      const near = nearestOn(line, p, FLOW.unclearNm);
      if (near) take(m.nm[i] ?? 0, near.offNm);
    });
    return best;
  }
  const { centers } = nav;
  if (!centers) return null;
  // Near where the two centers meet: inside one, with the other a few miles away.
  const other = (p: LatLon, ft: number): string | null => (inCenter(p, ft, place.leaving, centers) ? place.entering : inCenter(p, ft, place.entering, centers) ? place.leaving : null);
  m.at.forEach((p, i) => {
    const ft = m.ft[i] ?? 0;
    const across = other(p, ft);
    if (!across) return;
    for (const off of [2.5, 5, 10, 20, 30, 50]) {
      if (off >= (best?.offNm ?? Infinity)) break;
      if ([0, 45, 90, 135, 180, 225, 270, 315].some((course) => inCenter(destination(p, course, off), ft, across, centers))) take(m.nm[i] ?? 0, off);
    }
  });
  return best;
}

/** Where a path reaches the place, in miles along it, and why we say so. */
function reaches(place: FlowPlace, m: Motion, nav: NavData): { nm: number; offNm: number; why: string } | null {
  if (place.kind === 'fix') {
    const position = pointOf(place.fix, place.at, nav);
    if (!position) return null;
    // The name alone is not enough: the route may mean another place with the same name.
    const named = m.names.findLastIndex((n, i) => n === place.fix && distanceNm(m.at[i] ?? position, position) < SAME_PLACE_NM);
    if (named >= 0) return { nm: m.nm[named] ?? 0, offNm: 0, why: `route has ${place.fix}` };
    const near = nearestOn(m, position, FLOW.overNm);
    // Nearest at the very start means it is behind, or it began beside the fix.
    return near && near.nm > 0 ? { ...near, why: `passes ${near.offNm.toFixed(1)} nm from ${place.fix}` } : null;
  }
  if (place.kind === 'line') {
    const [a, b] = [pointOf(place.from, place.fromAt, nav), pointOf(place.to, place.toAt, nav)];
    const nm = a && b ? crossesLine(m, a, b) : null;
    return nm === null ? null : { nm, offNm: 0, why: `crosses the line ${placeName(place)}` };
  }
  const nm = crossesBoundary(m, place.leaving, place.entering, nav);
  return nm === null ? null : { nm, offNm: 0, why: `goes from ${place.leaving} into ${place.entering}` };
}

/**
 * The filed route still ahead of an airborne flight, at one height and without times. The
 * predicted path leaves points out when a flight heads straight for a later one. That is a
 * guess, so a flight must not vanish from a flow because of it. VATSIM approximation: a
 * point is ahead if it is nearer the destination than the flight is.
 */
function filedAhead(f: FlowSubject): Motion | null {
  const [start, ft] = [f.motion?.at[0], f.motion?.ft[0] ?? 0];
  const goal = f.route.points.at(-1)?.position;
  if (!start || !goal) return null;
  const left = distanceNm(start, goal);
  const m: Motion = { nm: [0], at: [start], time: [0], kt: [0], ft: [ft], names: [''] };
  for (const p of f.route.points) {
    if (p.cleared || distanceNm(p.position, goal) >= left) continue;
    const from = m.at.at(-1) ?? start;
    const leg = distanceNm(from, p.position);
    const course = bearingDeg(from, p.position);
    const steps = Math.max(1, Math.ceil(leg / 10));
    const before = m.nm.at(-1) ?? 0;
    for (let i = 1; i <= steps; i++) {
      m.nm.push(before + (leg * i) / steps);
      m.at.push(i === steps ? p.position : destination(from, course, (leg * i) / steps));
      m.names.push(i === steps ? p.name : '');
      for (const [list, value] of [[m.time, 0], [m.kt, 0], [m.ft, ft]] as const) list.push(value);
    }
  }
  return m;
}

/** A flight that does not match, but might if its route were clearer. */
function nearPlace(rule: FlowRule, f: FlowSubject, nav: NavData, doubt: string | null): MatchResult {
  const { place } = rule;
  // A route that is understood and does not cross a line or boundary is not in doubt.
  if (!doubt && place.kind !== 'fix') return null;
  const perhaps = perhapsAt(rule, f, nav);
  if (!f.motion) return { unclear: doubt ?? 'No predicted path', perhaps };
  const near = passes(place, f.motion, nav);
  if (!near || near.nm <= 0) return doubt && place.kind !== 'fix' ? { unclear: doubt, perhaps } : null;
  if (!doubt && near.offNm > FLOW.perhapsNm) return null;
  const text = `Passes ${Math.round(near.offNm)} nm from ${placeName(place)}`;
  return { unclear: doubt ? `${text}. ${doubt}` : text, perhaps };
}

/** What a flow is called if nobody names it. */
export const flowName = (r: Pick<FlowRule, 'destinations' | 'place'>): string => `${r.destinations.join(' ')} over ${placeText(r.place)}`;

/** A flow that was named after its destinations and then given others, such as "KDFW over BLH" for flights to KSFO, gets its new name. */
export function renamed<T extends FlowRule>(r: T): T {
  const [, to] = /^([A-Z0-9]{4}(?: [A-Z0-9]{4})*) over \S/.exec(r.name) ?? [];
  return to !== undefined && to !== r.destinations.join(' ') ? { ...r, name: flowName(r) } : r;
}
