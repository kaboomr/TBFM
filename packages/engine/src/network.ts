import { distanceNm } from './geo.ts';
import type { NavData, Procedure } from './navdata.ts';
import type { AirportConfig, LatLon } from './types.ts';

/** Fixes this close are one place. SITTH and JJEDI are 67 ft apart. Ours. */
const SAME_PLACE_NM = 0.25;

/** A place where every flight must be spaced from every other. */
export interface FixPoint {
  /** Every name for this place, joined by "+". */
  id: string;
  names: string[];
  position: LatLon;
  /** `terminal` joins are close in, and are matched by name only. */
  kind: 'meterFix' | 'check' | 'join' | 'terminal';
  spacingNm: number;
}

export interface Network {
  points: Record<string, FixPoint>;
  /** Fix name to point id. */
  byName: Record<string, string>;
}

/** The place with this name that is nearest the airport. */
export function placeOf(name: string, nav: NavData, near: LatLon): LatLon | null {
  const list = nav.points[name] ?? [];
  let best: LatLon | null = null;
  for (let i = 0; i + 1 < list.length; i += 2) {
    const p = { lat: list[i] ?? 0, lon: list[i + 1] ?? 0 };
    if (!best || distanceNm(p, near) < distanceNm(best, near)) best = p;
  }
  return best;
}

export interface Join {
  fix: string;
  /** Previous fix, and the transitions that come from it. */
  legs: Record<string, string[]>;
}

/** Every fix reached from two or more different fixes, given lists of fixes in flying order. */
export function joins(paths: { name: string; points: string[] }[]): Join[] {
  const into = new Map<string, Map<string, Set<string>>>();
  for (const { name, points } of paths) {
    for (let i = 1; i < points.length; i++) {
      const [from, to] = [points[i - 1] ?? '', points[i] ?? ''];
      const legs = into.get(to) ?? new Map<string, Set<string>>();
      into.set(to, legs.set(from, (legs.get(from) ?? new Set()).add(name)));
    }
  }
  return [...into].flatMap(([fix, legs]) =>
    legs.size < 2 ? [] : [{ fix, legs: Object.fromEntries([...legs].map(([from, names]) => [from, [...names]])) }],
  );
}

/** Every complete way of flying a STAR: each transition with each runway branch. */
export function starPaths(star: Procedure): { name: string; points: string[] }[] {
  const starts = Object.entries(star.transitions);
  return star.bodies.flatMap((body) =>
    (starts.length > 0 ? starts : ([['', []]] as [string, string[]][])).map(([name, points]) => ({
      name,
      points: [...points, ...body.points.slice(points.at(-1) === body.points[0] ? 1 : 0)],
    })),
  );
}

/**
 * All the places at an airport where flights come together, found from the FAA data, plus
 * the meter fixes and checks named in the airport file. VATSIM approximation: real TBFM
 * adaptation is not public.
 */
export function buildNetwork(airport: AirportConfig, nav: NavData): Network {
  const field = airport.position.value;
  const stars = nav.procedures[airport.icao]?.stars ?? {};
  const kinds = new Map<string, FixPoint['kind']>();
  const names = Object.keys(airport.stars);
  for (const { fix } of joins(names.flatMap((n) => (stars[n] ? starPaths(stars[n]) : [])))) {
    const at = placeOf(fix, nav, field);
    if (at) kinds.set(fix, distanceNm(at, field) < airport.terminalRadiusNm.value ? 'terminal' : 'join');
  }
  for (const s of Object.values(airport.stars)) for (const c of s.check ?? []) kinds.set(c, 'check');
  for (const s of Object.values(airport.stars)) kinds.set(s.meterFix, 'meterFix');

  const rank = ['meterFix', 'check', 'join', 'terminal'];
  const network: Network = { points: {}, byName: {} };
  const placed: { names: string[]; position: LatLon; kind: FixPoint['kind'] }[] = [];
  for (const [name, kind] of [...kinds].sort(([a, x], [b, y]) => rank.indexOf(x) - rank.indexOf(y) || (a < b ? -1 : 1))) {
    const position = placeOf(name, nav, field);
    if (!position) continue;
    const same = placed.find((p) => distanceNm(p.position, position) <= SAME_PLACE_NM);
    if (same) same.names.push(name);
    else placed.push({ names: [name], position, kind });
  }
  const { spacing } = airport;
  for (const p of placed) {
    const id = p.names.join('+');
    const own = p.names.map((n) => spacing.byPoint[n]).filter((v) => v !== undefined);
    const spacingNm = own.length > 0 ? Math.max(...own) : p.kind === 'terminal' ? spacing.terminalNm.value : spacing.fixNm.value;
    network.points[id] = { id, ...p, spacingNm };
    for (const n of p.names) network.byName[n] = id;
  }
  return network;
}
