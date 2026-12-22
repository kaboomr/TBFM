import { distanceNm } from './geo.ts';
import { magneticVariation } from './magnetic.ts';
import { airportPosition, type NavData } from './navdata.ts';
import { JOIN, offLeg } from './predict.ts';
import { filedSid } from './route.ts';
import { positionAt, type Track, type TrackerState } from './tracker.ts';
import type { FlightPlan, LatLon, Sec } from './types.ts';
import type { WeatherAt } from './wind.ts';

/** Which way an airport is departing. All ours: VATSIM has no field for it. */
export const DEPARTING = {
  /** A takeoff seen this long ago still says which way the airport is going. */
  takeoffSec: 45 * 60,
  /** With less wind than this the forecast says nothing. */
  leastWindKt: 5,
  /** Runways this close in number point the same way. */
  sameWay: 3,
  /** Beyond this distance a flight is well past the runway part of its SID. */
  climbNm: 100,
  /** This soon after takeoff, the way it took off is enough to know its path. */
  justOffNm: 15,
};

export interface InUse {
  runways: string[];
  from: 'you' | 'ATIS' | 'takeoffs' | 'wind';
}

const numberOf = (runway: string): number => Number(/^\d+/.exec(runway)?.[0] ?? 0);
/** 01 and 36 are one apart. */
const apart = (a: number, b: number): number => Math.abs(((a - b + 54) % 36) - 18);
const pad = (runway: string): string => (/^\d(\D|$)/.test(runway) ? `0${runway}` : runway);

const DIGITS: Record<string, string> = { ZERO: '0', ONE: '1', TWO: '2', THREE: '3', TREE: '3', FOUR: '4', FIVE: '5', FIFE: '5', SIX: '6', SEVEN: '7', EIGHT: '8', NINE: '9', NINER: '9' };
const RUNWAY = String.raw`(?:0?[1-9]|[12]\d|3[0-6])(?!\d|\.\d)\s?(?:LEFT|RIGHT|CENTER|[LRC])?(?:\s?\/\s?[LRC])*\b`;
const LIST = String.raw`${RUNWAY}(?:(?:\s|,|&|\/|\bAND\b|\bOR\b|\bRWYS?\b|\bRUNWAYS?\b)+${RUNWAY})*`;
const DEPARTING_FROM = new RegExp(String.raw`\bDEP(?:G|TG|S|TS|ARTING|ARTURES?)?\s+(?:IN\s+(?:PROG(?:RESS)?|USE)\s+)?(?:FROM\s+)?(?:RWYS?\b|RUNWAYS?\b)[\s,]*((?:RWYS?\s+)?${LIST})`, 'g');

/**
 * The departure runways in the words of an ATIS, such as "DEPG RWYS 26L AND 27R". VATSIM
 * approximation: controllers write these by hand, so only the usual wordings are read.
 */
export function atisDepartures(text: string): string[] {
  const words = text.toUpperCase().replace(/\b(ZERO|ONE|TWO|THREE|TREE|FOUR|FIVE|FIFE|SIX|SEVEN|EIGHT|NINER?)\b\s?(?=(ZERO|ONE|TWO|THREE|TREE|FOUR|FIVE|FIFE|SIX|SEVEN|EIGHT|NINER?)?)/g, (_, d: string, next?: string) => `${DIGITS[d] ?? ''}${next ? '' : ' '}`);
  const out = new Set<string>();
  for (const [, list = ''] of words.matchAll(DEPARTING_FROM)) {
    for (const [one] of list.matchAll(new RegExp(RUNWAY, 'g'))) {
      const number = pad(/^\d+/.exec(one)?.[0] ?? '');
      const sides = one.replace(/LEFT/g, 'L').replace(/RIGHT/g, 'R').replace(/CENTER/g, 'C').match(/[LRC]/g) ?? [''];
      for (const side of sides) out.add(number + side);
    }
  }
  return [...out].sort();
}

/** Runways whose SIDs start differently, or none if the direction makes no difference to any SID. */
function runwaysOf(nav: NavData, icao: string): string[] {
  const sids = Object.hasOwn(nav.procedures, icao) ? Object.values(nav.procedures[icao]?.sids ?? {}) : [];
  const split = sids.filter((s) => new Set(s.bodies.map((b) => b.points.join(' '))).size > 1);
  return [...new Set(split.flatMap((s) => s.bodies.flatMap((b) => b.runways)))].sort();
}

export interface DepartureGroup {
  /** Such as "East: 08, 09, 10". */
  name: string;
  runways: string[];
}

const COMPASS = ['North', 'Northeast', 'East', 'Southeast', 'South', 'Southwest', 'West', 'Northwest'];

const variationAt = (at: LatLon, nav: NavData): number => magneticVariation(at, Number(nav.effective.slice(0, 4)) || 2025);

/** The directions an airport can depart in, for a controller to choose from. Fewer than two means there is nothing to choose. */
export function departureGroups(nav: NavData, icao: string): DepartureGroup[] {
  const at = airportPosition(nav, icao);
  if (!at) return [];
  const groups: string[][] = [];
  for (const r of runwaysOf(nav, icao)) {
    const group = groups.find((g) => g.some((x) => apart(numberOf(x), numberOf(r)) <= DEPARTING.sameWay));
    if (group) group.push(r);
    else groups.push([r]);
  }
  const east = variationAt(at, nav);
  return groups.map((runways) => {
    const deg = numberOf(runways[0] ?? '') * 10 + east;
    const numbers = [...new Set(runways.map(numberOf))];
    return { runways, name: `${COMPASS[Math.round(((deg + 360) % 360) / 45) % 8] ?? ''}: ${numbers.join(', ')}` };
  });
}

/** Of the runways the SIDs know, those meant by a list that may say "24" for both 24L and 24R. */
export function meant(wanted: string[], known: string[]): string[] {
  const exact = known.filter((r) => wanted.some((w) => pad(w) === r || (/^\d+$/.test(w) && numberOf(w) === numberOf(r))));
  return exact.length > 0 ? exact : known.filter((r) => wanted.some((w) => apart(numberOf(w), numberOf(r)) <= DEPARTING.sameWay));
}

/**
 * The runways an airport is departing from now. A controller's choice counts first, then the ATIS,
 * then the last takeoff seen, then the forecast wind. Null if none of them says, or it makes no difference.
 */
export function runwaysInUse(icao: string, nav: NavData, tracker: TrackerState, chosen: string[] | undefined, wind: WeatherAt | null, now: Sec): InUse | null {
  const known = runwaysOf(nav, icao);
  const at = airportPosition(nav, icao);
  if (known.length === 0 || !at) return null;
  const result = (runways: string[], from: InUse['from']): InUse | null => (runways.length > 0 ? { runways, from } : null);
  const picked = chosen && result(meant(chosen, known), 'you');
  if (picked) return picked;
  const told = result(meant(tracker.departing?.[icao] ?? [], known), 'ATIS');
  if (told) return told;

  const east = variationAt(at, nav);
  /** Degrees between a runway and a true direction. */
  const off = (runway: string, deg: number): number => Math.abs(((numberOf(runway) * 10 + east - deg + 900) % 360) - 180);
  let last: { deg: number; at: Sec } | null = null;
  for (const t of Object.values(tracker.tracks)) {
    if (t.report.plan?.departure === icao && t.tookOff && t.tookOff.at > now - DEPARTING.takeoffSec && t.tookOff.at > (last?.at ?? 0)) last = t.tookOff;
  }
  const deg = last?.deg;
  const seen = deg === undefined ? null : result(known.filter((r) => off(r, deg) <= DEPARTING.sameWay * 10), 'takeoffs');
  if (seen) return seen;

  const w = wind?.(at, elevationOf(nav, icao), now);
  if (!w || Math.hypot(w.u, w.v) < DEPARTING.leastWindKt) return null;
  const from = ((Math.atan2(-w.u, -w.v) * 180) / Math.PI + 360) % 360;
  const best = Math.min(...known.map((r) => off(r, from)));
  const lead = known.find((r) => off(r, from) === best) ?? '';
  return result(known.filter((r) => apart(numberOf(r), numberOf(lead)) <= DEPARTING.sameWay), 'wind');
}

export const elevationOf = (nav: NavData, icao: string): number => (nav.airports[icao] ?? nav.world?.[icao])?.[2] ?? 0;

/**
 * The runways of the SID branch that a climbing flight is on, from where it is and which way it is
 * going. Undefined if it is on none of them, for example because it was turned off the SID.
 */
export function climbingOn(plan: FlightPlan, track: Track, nav: NavData, now: Sec): string[] | undefined {
  const sid = filedSid(plan, nav);
  const home = airportPosition(nav, plan.departure);
  if (!sid || sid.bodies.length < 2 || !home) return undefined;
  const at = positionAt(track, now);
  const out = distanceNm(home, at);
  if (out > DEPARTING.climbNm) return undefined;
  const east = variationAt(home, nav);
  const { tookOff, trackDeg } = track;
  const bodies = sid.bodies.filter((b) => b.runways.length > 0 && (!tookOff || b.runways.some((r) => Math.abs(((numberOf(r) * 10 + east - tookOff.deg + 900) % 360) - 180) <= DEPARTING.sameWay * 10)));
  let best: string[] | undefined;
  let bestNm: number = JOIN.onRouteNm;
  for (const b of bodies) {
    let from = home;
    for (const name of b.points) {
      const to = nearestTo(nav.points[name], from);
      if (!to) continue;
      const { nm, bearing } = offLeg(at, from, to);
      if (nm < bestNm && trackDeg !== null && Math.abs(((bearing - trackDeg + 540) % 360) - 180) <= 60) [best, bestNm] = [b.runways, nm];
      from = to;
    }
  }
  return best ?? (tookOff && out <= DEPARTING.justOffNm ? bodies[0]?.runways : undefined);
}

function nearestTo(list: number[] | undefined, to: LatLon): LatLon | null {
  let best: LatLon | null = null;
  for (let i = 0; list && i + 1 < list.length; i += 2) {
    const p = { lat: list[i] ?? 0, lon: list[i + 1] ?? 0 };
    if (!best || distanceNm(p, to) < distanceNm(best, to)) best = p;
  }
  return best;
}
