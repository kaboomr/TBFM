import { bearingDeg, destination, distanceNm } from './geo.ts';
import { magneticVariation } from './magnetic.ts';
import { airportPosition, inFaaData, type Limit, type NavData, type Procedure } from './navdata.ts';
import type { FlightPlan, LatLon } from './types.ts';

export interface RoutePoint {
  name: string;
  position: LatLon;
  /** STAR limit, if any. */
  limit?: Limit;
  /** Where the flight was when it was cleared direct to the next point. */
  cleared?: boolean;
}

export interface Route {
  /** From the first usable point to the destination airport. Empty if there is no destination. */
  points: RoutePoint[];
  /** Name of the STAR used, as published now. */
  star: string | null;
  /** False if any part had to be guessed or skipped. */
  complete: boolean;
  /** Plain-language reasons why the route is not fully understood. */
  notes: string[];
  /** The route starts outside US data, so the part before `points[0]` is not known. */
  startsLate: boolean;
  /** With `startsLate`, the departure airport if its place is known. The path from there is a straight line. */
  origin?: RoutePoint;
  /** The SID branch used, if the departure runways were given and matter. */
  sid?: { code: string; runways: string[] };
}

/** How to fly the STAR, once the landing direction is known. */
export interface StarChoice {
  /** Use this STAR, by name without its number, in place of the one filed. */
  star?: string;
  runway?: string;
  /** Take the branch through this fix. */
  via?: string;
  /** Departure runways, any of which may be used. */
  departing?: string[];
}

/** A point this far out of the way is taken as a wrong match. Ours. */
const DETOUR = { factor: 3, slackNm: 200 };
/** A route from abroad whose first known leg is followed by a turn sharper than this starts with a wrong match. Ours. */
const REVERSAL_DEG = 120;

const signed = (value: number, hemisphere: string | undefined): number =>
  hemisphere === 'S' || hemisphere === 'W' ? -value : value;

/** "4030" -> 40.5, "40" -> 40, "403015" -> 40.504. `width` is digits in the degrees. */
function dms(s: string, width: number): number {
  return Number(s.slice(0, width)) + Number(s.slice(width, width + 2) || 0) / 60 + Number(s.slice(width + 2) || 0) / 3600;
}

/** Latitude/longitude as pilots file it, including the five-character ARINC 424 short form. */
export function parseLatLon(token: string): LatLon | null {
  const t = token.replace('/', '');
  let lat: number;
  let lon: number;
  let m = /^(\d{2}|\d{4}|\d{6})([NS])(\d{3}|\d{5}|\d{7})([EW])$/.exec(t);
  if (m) {
    lat = signed(dms(m[1] ?? '', 2), m[2]);
    lon = signed(dms(m[3] ?? '', 3), m[4]);
  } else if ((m = /^([NS])(\d{2}|\d{4}|\d{6})([EW])(\d{3}|\d{5}|\d{7})$/.exec(t))) {
    lat = signed(dms(m[2] ?? '', 2), m[1]);
    lon = signed(dms(m[4] ?? '', 3), m[3]);
  } else if ((m = /^(\d{2})(\d{2})([NESW])$/.exec(t) ?? /^(\d{2})([NESW])(\d{2})$/.exec(t))) {
    const late = /\d/.test(m[3] ?? ''); // letter in the middle means longitude 100 or more
    const letter = (late ? m[2] : m[3]) ?? '';
    lat = signed(Number(m[1]), letter === 'S' || letter === 'W' ? 'S' : 'N');
    lon = signed(Number(late ? m[3] : m[2]) + (late ? 100 : 0), letter === 'N' || letter === 'W' ? 'W' : 'E');
  } else return null;
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

export interface FixRadial {
  fix: string;
  /** Magnetic bearing from the fix. */
  radialDeg: number;
  nm: number;
}

/**
 * Fix, radial and distance, such as MCN032120: 120 nm from MCN on the 032 radial. When a
 * controller clears a flight direct, its route is changed to start at such a place, which is where
 * it was then. FAA JO 7110.10, chapter 6 section 2: two to five characters for the fix, three
 * for the azimuth in degrees magnetic, three for the distance in nautical miles.
 */
export function parseFixRadial(token: string): FixRadial | null {
  const m = /^([A-Z]{2,5})(\d{3})(\d{3})$/.exec(token);
  const radialDeg = Number(m?.[2]);
  return m && radialDeg <= 360 ? { fix: m[1] ?? '', radialDeg, nm: Number(m[3]) } : null;
}

/**
 * Every place it can mean, since one name can be used twice. A VOR's radials follow the variation
 * it was set to, which the FAA publishes. Anything else has none, so today's variation there is used.
 */
function radialPlaces({ fix, radialDeg, nm }: FixRadial, nav: NavData): number[] {
  const airport = airportPosition(nav, fix);
  const list = Object.hasOwn(nav.points, fix) ? nav.points[fix] : airport && [airport.lat, airport.lon];
  const set = nav.variation && Object.hasOwn(nav.variation, fix) ? nav.variation[fix] : undefined;
  const year = Number(nav.effective.slice(0, 4)) + (Number(nav.effective.slice(5, 7)) - 1) / 12;
  const out: number[] = [];
  for (let i = 0; list && i + 1 < list.length; i += 2) {
    const from = { lat: list[i] ?? 0, lon: list[i + 1] ?? 0 };
    const p = destination(from, radialDeg + (set?.[i / 2] ?? magneticVariation(from, year)), nm);
    out.push(p.lat, p.lon);
  }
  return out;
}

function nearest(list: number[] | undefined, to: LatLon): LatLon | null {
  let best: LatLon | null = null;
  let bestNm = Infinity;
  for (let i = 0; list && i + 1 < list.length; i += 2) {
    const p = { lat: list[i] ?? 0, lon: list[i + 1] ?? 0 };
    const d = distanceNm(p, to);
    if (d < bestNm) [best, bestNm] = [p, d];
  }
  return best;
}

type Token =
  | { kind: 'point'; name: string }
  | { kind: 'latlon'; name: string; position: LatLon }
  | { kind: 'radial'; name: string; radial: FixRadial }
  | { kind: 'airway'; name: string }
  | { kind: 'foreignAirway'; name: string }
  | { kind: 'unknown'; name: string };

const IGNORED = /^(DCT|SID|STAR|IFR|VFR|DIRECT|\.+)$/;
const SPEED_LEVEL = /^[NKM]\d{3,4}([FAS]\d{3,4}|VFR)?$/;
const PROCEDURE = /^([A-Z]{2,6})\d[A-Z]?$/;

function readToken(raw: string, nav: NavData): Token | null {
  const position = parseLatLon(raw);
  if (position) return { kind: 'latlon', name: raw, position };
  // "WETFI/N0489F340" is a point with a speed and level. "CORRS1/34" is a runway.
  const name = raw.split('/')[0] ?? '';
  if (!name || IGNORED.test(name) || SPEED_LEVEL.test(name)) return null;
  const alone = parseLatLon(name);
  if (alone) return { kind: 'latlon', name, position: alone };
  const radial = parseFixRadial(name);
  if (radial) return { kind: 'radial', name, radial };
  if (Object.hasOwn(nav.airways, name)) return { kind: 'airway', name };
  if (Object.hasOwn(nav.points, name)) return { kind: 'point', name };
  return { kind: /^([A-Z]{1,2}\d{1,3}[A-Z]?|NAT[A-Z]|TRACK)$/.test(name) ? 'foreignAirway' : 'unknown', name };
}

function findProcedure(list: Record<string, Procedure> | undefined, token: string | undefined): Procedure | null {
  const name = PROCEDURE.exec(token?.split('/')[0] ?? '')?.[1];
  return (name && list && Object.hasOwn(list, name) && list[name]) || null;
}

/** Longest run shared by every list, from the start or from the end. */
function shared(lists: string[][], end: 'start' | 'end'): string[] {
  const [first = [], ...rest] = end === 'start' ? lists : lists.map((l) => l.toReversed());
  let n = 0;
  while (n < first.length && rest.every((l) => l[n] === first[n])) n++;
  const run = first.slice(0, n);
  return end === 'start' ? run : run.reverse();
}

/** Names from `from` to `to` along an airway, in either direction. Excludes both ends. */
function along(pieces: string[][] | undefined, from: string, to: string): string[] | null {
  for (const p of pieces ?? []) {
    const a = p.indexOf(from);
    const b = p.indexOf(to);
    if (a < 0 || b < 0) continue;
    return a < b ? p.slice(a + 1, b) : p.slice(b + 1, a).reverse();
  }
  return null;
}

/** Point where two airways cross, for routes such as "J4 J86". */
const crossing = (a: string[][] = [], b: string[][] = []): string | undefined => {
  const on = new Set(b.flat());
  return a.flat().find((p) => on.has(p));
};

const wordsOf = (plan: FlightPlan): string[] => {
  // "BEREE3.CRIED" and "AKUNA9.MLC" are two names joined by a dot.
  const words = plan.route.split(/[\s.]+/).filter(Boolean);
  // KATL045012 is a place near KATL, not KATL itself.
  const isAirport = (w: string | undefined, icao: string): boolean => w !== undefined && w.startsWith(icao) && !parseFixRadial(w.split('/')[0] ?? '');
  if (isAirport(words[0], plan.departure)) words.shift();
  if (isAirport(words.at(-1), plan.arrival)) words.pop();
  return words;
};

/** The SID in a route, and which word it is. */
function sidIn(words: string[], plan: FlightPlan, nav: NavData): { sid: Procedure | null; at: number } {
  const list = nav.procedures[plan.departure]?.sids;
  const at = words.slice(0, 3).findIndex((w) => findProcedure(list, w));
  return { sid: findProcedure(list, words[at]), at };
}
export const filedSid = (plan: FlightPlan, nav: NavData): Procedure | null => sidIn(wordsOf(plan), plan, nav).sid;

/**
 * The part of a SID flown from the runways in use, such as east or west at KATL. If they have
 * different paths, the middle one by length. Without runways, only the part that all of them share.
 */
function sidBody(sid: Procedure, runways: string[] | undefined, from: LatLon | null, nav: NavData): { points: string[]; runways: string[] } {
  const paths = new Set(sid.bodies.map((b) => b.points.join(' ')));
  if (paths.size > 1 && from) {
    const fits = sid.bodies.filter((b) => b.runways.some((x) => runways?.includes(x))).map((b) => {
      let [at, nm] = [from, 0];
      for (const name of b.points) {
        const p = nearest(nav.points[name], at);
        if (p) [at, nm] = [p, nm + distanceNm(at, p)];
      }
      return { b, nm };
    }).sort((x, y) => x.nm - y.nm);
    const middle = fits[Math.floor((fits.length - 1) / 2)];
    if (middle) return middle.b;
  }
  return { points: shared(sid.bodies.map((b) => b.points), 'end'), runways: [] };
}

/**
 * Turn a filed route into a path. VATSIM approximation: pilots type these by hand,
 * so anything unclear is skipped and noted rather than rejected. Unless a runway is
 * given, only the part of a STAR shared by every runway is used.
 */
export function parseRoute(plan: FlightPlan, nav: NavData, choice: StarChoice = {}): Route {
  const notes: string[] = [];
  const destination = airportPosition(nav, plan.arrival);
  if (!destination) return { points: [], star: null, complete: false, notes: ['Destination airport not known'], startsLate: false };
  // Fixes and procedures end at the edge of the FAA data. Beyond it only the airports are known.
  const [homeKnown, abroad] = [inFaaData(nav, plan.departure), !inFaaData(nav, plan.arrival)];
  const home = airportPosition(nav, plan.departure);
  const departure = homeKnown ? home : null;

  const words = wordsOf(plan);
  // Procedures come off each end first.
  const starList = nav.procedures[plan.arrival]?.stars;
  const starAt = words.findLastIndex((w) => findProcedure(starList, w));
  const filedStar = findProcedure(starList, words[starAt]);
  const star = (filedStar && choice.star && starList?.[choice.star]) || filedStar;
  if (filedStar && star) {
    const filed = words[starAt]?.split('/')[0] ?? '';
    if (star !== filedStar) notes.push(`Filed ${filed}, using ${star.code} for this landing direction`);
    else if (filed !== star.code) notes.push(`Filed ${filed}, current is ${star.code}`);
    // After the STAR there may be a transition written the other way round, or an approach fix.
    const after = words[starAt + 1];
    words.length = starAt;
    if (after && Object.hasOwn(star.transitions, after) && !words.includes(after)) words.push(after);
  }
  const { sid, at: sidAt } = sidIn(words, plan, nav);
  const first = sid && sidBody(sid, choice.departing, departure, nav);
  if (sid) words.splice(0, sidAt + 1);

  let complete = true;
  const doubt = (note: string): void => {
    complete = false;
    if (!notes.includes(note)) notes.push(note);
  };

  const tokens: Token[] = [];
  for (const w of words) {
    const t = readToken(w, nav);
    if (t) tokens.push(t);
  }
  // A procedure we do not have is a different problem from a fix we do not have.
  const last = tokens.at(-1);
  if (!star && !abroad && last && (last.kind === 'unknown' || last.kind === 'foreignAirway') && PROCEDURE.test(last.name)) {
    tokens.pop();
    doubt(`${last.name} is not a current STAR for ${plan.arrival}`);
  }

  // Fill in the names along airways.
  const names: Token[] = [];
  tokens.forEach((t, i) => {
    if (t.kind === 'foreignAirway') return; // its end points still count
    if (t.kind !== 'airway') {
      names.push(t);
      return;
    }
    const before = names.at(-1);
    const next = tokens[i + 1];
    let target = next?.kind === 'point' ? next.name : undefined;
    if (next?.kind === 'airway') target = crossing(nav.airways[t.name], nav.airways[next.name]);
    if (!target && !next && star) {
      const on = new Set((nav.airways[t.name] ?? []).flat());
      target = Object.keys(star.transitions).find((n) => on.has(n)) ?? star.bodies[0]?.points.find((n) => on.has(n));
    }
    const between = before && target ? along(nav.airways[t.name], before.name, target) : null;
    if (between) {
      names.push(...between.map((name): Token => ({ kind: 'point', name })));
      if (next?.kind !== 'point' && target) names.push({ kind: 'point', name: target });
    } else if (before && next) doubt(`Could not follow ${t.name}`);
  });

  // Join the SID to the first point and the STAR to the last.
  if (sid && first) {
    const joins = names[0]?.name ?? '';
    const exit = sid.transitions[joins] ?? Object.values(sid.transitions).find((t) => t.includes(joins));
    let chain = [...first.points, ...(exit ?? [])];
    if (chain.includes(joins)) chain = chain.slice(0, chain.indexOf(joins));
    names.unshift(...chain.map((name): Token => ({ kind: 'point', name })));
  }
  const limits = new Map<Token, Limit>();
  if (star) {
    const branches = star.bodies.filter(
      (b) =>
        (!choice.runway || b.runways.length === 0 || b.runways.includes(choice.runway)) &&
        (!choice.via || b.points.includes(choice.via)),
    );
    const body = shared((choice.runway && branches.length > 0 ? branches : star.bodies).map((b) => b.points), 'start');
    const joined = [...Object.entries(star.transitions).map(([, t]) => [...t, ...body]), body];
    let chain = body;
    const entry = names.at(-1)?.name ?? '';
    const from = star.transitions[entry] ? [...(star.transitions[entry] ?? []), ...body] : joined.find((c) => c.includes(entry));
    if (from) chain = from.slice(from.indexOf(entry));
    else if (names.length > 0) doubt(`Route does not join ${star.code}`);
    if (names.at(-1)?.name === chain[0]) names.pop();
    for (const name of chain) {
      const t: Token = { kind: 'point', name };
      const limit = star.limits?.[name];
      if (limit) limits.set(t, limit);
      names.push(t);
    }
  } else if (complete && !abroad) doubt('No STAR filed');

  // Work backwards from the destination, choosing the nearest place with each name.
  const points: RoutePoint[] = [{ name: plan.arrival, position: destination }];
  let next = destination;
  let startsLate = !departure;
  if (abroad) startsLate = outbound(points, names, homeKnown, home, nav, notes, doubt);
  else for (const t of names.toReversed()) {
    if (points[0]?.name === t.name) continue;
    const position = t.kind === 'latlon' ? t.position
      : t.kind === 'radial' ? nearest(radialPlaces(t.radial, nav), next)
        : t.kind === 'point' ? nearest(nav.points[t.name], next) : null;
    if (!position) {
      // Beyond US data a familiar name may be a different place, so trust nothing earlier.
      if (!departure) {
        startsLate = true;
        break;
      }
      doubt(`Unknown point ${t.name}`);
      continue;
    }
    const limit = limits.get(t);
    points.unshift({ name: t.name, position, ...(limit && { limit }), ...(t.kind === 'radial' && t === names[0] && { cleared: true }) });
    next = position;
  }
  if (departure) points.unshift({ name: plan.departure, position: departure });
  // JORDY is in Australia and in Iowa. Only the one in Iowa is in the FAA data.
  while (startsLate) {
    const [a, b, c] = points;
    if (!a || !b || !c) break;
    const turn = Math.abs(((bearingDeg(b.position, c.position) - bearingDeg(b.position, a.position) + 540) % 360) - 180);
    if (180 - turn <= REVERSAL_DEG) break;
    points.shift();
  }

  for (let i = points.length - 2; i > 0; i--) {
    const [a, p, b] = [points[i - 1], points[i], points[i + 1]];
    if (!a || !p || !b) continue;
    const via = distanceNm(a.position, p.position) + distanceNm(p.position, b.position);
    if (via > DETOUR.factor * distanceNm(a.position, b.position) + DETOUR.slackNm) {
      points.splice(i, 1);
      doubt(`${p.name} is far off the route`);
    }
  }
  return {
    points, star: star?.code ?? null, complete, notes, startsLate, ...(startsLate && home && { origin: { name: plan.departure, position: home } }),
    ...(sid && first && first.runways.length > 0 && { sid: { code: sid.code, runways: first.runways } }),
  };
}

/** On a route that leaves US data, a point may add this much to the way there. Ours. */
const ONWARD = { factor: 1.15, slackNm: 50 };

/**
 * Fill in `points`, which holds only a foreign destination, from the departure on. After a name we
 * do not know, or before the first one we do, a familiar name counts only if it is on the way.
 * Returns whether the start of the route is unknown.
 */
function outbound(points: RoutePoint[], names: Token[], homeKnown: boolean, home: LatLon | null, nav: NavData, notes: string[], doubt: (note: string) => void): boolean {
  const goal = points[0];
  if (!goal || !home) return true;
  let at = home;
  let sure = homeKnown;
  let unknown: string[] = [];
  const found: RoutePoint[] = [];
  for (const t of names) {
    const p = t.kind === 'latlon' ? t.position : t.kind === 'radial' ? nearest(radialPlaces(t.radial, nav), at) : t.kind === 'point' ? nearest(nav.points[t.name], at) : null;
    const onward = p && distanceNm(at, p) + distanceNm(p, goal.position) <= ONWARD.factor * distanceNm(at, goal.position) + ONWARD.slackNm;
    if (!p || (!sure && !onward)) {
      unknown.push(t.name);
      sure = false;
      continue;
    }
    // Both sides of it are known, so this is a mistake in the route and not the edge of the data.
    if (found.length > 0 || homeKnown) for (const n of unknown) doubt(`Unknown point ${n}`);
    unknown = [];
    if (found.at(-1)?.name !== t.name) found.push({ name: t.name, position: p, ...(t.kind === 'radial' && t === names[0] && { cleared: true }) });
    at = p;
  }
  const last = found.at(-1)?.name;
  if (unknown.length > 0) notes.push(last ? `Route not known after ${last}` : 'Route not known');
  points.unshift(...found);
  return !homeKnown;
}
