/**
 * Builds compact navigation data from two public FAA products of the same cycle:
 *   node tools/navdata/build.ts --nasr DIR --cifp FILE --out apps/web/public/nav
 * DIR holds the NASR CSV files (APT, FIX, NAV, AWY, ARB, STAR and DP groups), FILE is
 * FAACIFP18. See tools/navdata/README.md for the downloads.
 *
 * Routes come from NASR, because it also lists conventional procedures that the
 * CIFP leaves out. Altitude and speed limits come from the CIFP.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Procedure, ProcedureShard, Limit } from '../../packages/engine/src/index.ts';
import { parseCsv } from './csv.ts';

const { values: args } = parseArgs({
  options: { nasr: { type: 'string' }, cifp: { type: 'string' }, out: { type: 'string' } },
});
if (!args.nasr || !args.cifp || !args.out) throw new Error('Needs --nasr, --cifp and --out');
const nasr = args.nasr;
const out = args.out;

const table = (name: string): Record<string, string>[] =>
  parseCsv(readFileSync(join(nasr, `${name}.csv`), 'latin1'));
const degrees = (s: string | undefined): number => {
  const n = Number(s);
  if (!s || !Number.isFinite(n)) throw new Error(`Bad coordinate "${s ?? ''}"`);
  return Math.round(n * 1e5) / 1e5; // about 1 m
};
const get = (r: Record<string, string>, k: string): string => (r[k] ?? '').trim();

// Points. One name can exist in several places, so each holds a flat list of pairs.
const points: Record<string, number[]> = {};
/** By VOR, one for each pair in `points`. VORs are added first, so the rest of a list has none. */
const variation: Record<string, (number | null)[]> = {};
const addPoint = (id: string, lat: number, lon: number, eastDeg?: number | null): void => {
  const list = (points[id] ??= []);
  for (let i = 0; i < list.length; i += 2) {
    if (Math.abs((list[i] ?? 0) - lat) < 0.05 && Math.abs((list[i + 1] ?? 0) - lon) < 0.05) return;
  }
  list.push(lat, lon);
  if (eastDeg !== undefined) (variation[id] ??= [])[list.length / 2 - 1] = eastDeg;
};
const effective = new Set<string>();
// Navaids first: a VOR and an NDB can share a name, and routes nearly always mean the VOR.
const navaids = table('NAV_BASE').filter((r) => !/SHUTDOWN/.test(get(r, 'NAV_STATUS')));
const isVor = (r: Record<string, string>): boolean => /VOR|TACAN|DME/.test(get(r, 'NAV_TYPE'));
for (const r of [...navaids.filter(isVor), ...navaids.filter((n) => !isVor(n) && /NDB/.test(get(n, 'NAV_TYPE')))]) {
  const deg = get(r, 'MAG_VARN');
  const east = deg ? Number(deg) * (get(r, 'MAG_VARN_HEMIS') === 'W' ? -1 : 1) : null;
  addPoint(get(r, 'NAV_ID'), degrees(r.LAT_DECIMAL), degrees(r.LONG_DECIMAL), isVor(r) ? east : undefined);
}
for (const r of table('FIX_BASE')) {
  effective.add(get(r, 'EFF_DATE'));
  addPoint(get(r, 'FIX_ID'), degrees(r.LAT_DECIMAL), degrees(r.LONG_DECIMAL));
}

// Airports with an ICAO code: [lat, lon, elevation ft].
const airports: Record<string, [number, number, number]> = {};
const icaoOf = new Map<string, string>();
for (const r of table('APT_BASE')) {
  const icao = get(r, 'ICAO_ID');
  if (!icao) continue;
  airports[icao] = [degrees(r.LAT_DECIMAL), degrees(r.LONG_DECIMAL), Math.round(Number(r.ELEV))];
  icaoOf.set(get(r, 'ARPT_ID'), icao);
}

// Airways, cut where the FAA marks a gap. A stretch through Canada is marked as a gap too,
// but the airway carries on, so the two sides are joined and the border itself is left out.
const isBorder = (name: string): boolean => name.includes('BORDER');
const airways: Record<string, string[][]> = {};
const segments = Map.groupBy(table('AWY_SEG_ALT'), (r) => `${get(r, 'AWY_LOCATION')} ${get(r, 'AWY_ID')}`);
for (const rows of segments.values()) {
  rows.sort((a, b) => Number(a.POINT_SEQ) - Number(b.POINT_SEQ));
  const id = get(rows[0] ?? {}, 'AWY_ID');
  let piece: string[] = [];
  const pieces: string[][] = [];
  for (const r of rows) {
    const [from, to] = [get(r, 'FROM_POINT'), get(r, 'TO_POINT')];
    if (piece.at(-1) !== from && !isBorder(from)) piece.push(from);
    if (isBorder(to) || (isBorder(from) && !to)) continue;
    if (get(r, 'AWY_SEG_GAP_FLAG') === 'Y' || !to) {
      pieces.push(piece);
      piece = [];
    } else piece.push(to);
  }
  pieces.push(piece);
  (airways[id] ??= []).push(...pieces.filter((p) => p.length > 1));
}

// Altitude and speed limits from the CIFP, ARINC 424-18 procedure records.
const limits = new Map<string, Record<string, Limit>>(); // "KDFW STAR BEREE3"
const altitude = (s: string): number | null => {
  const t = s.trim();
  if (!t) return null;
  return t.startsWith('FL') ? Number(t.slice(2)) * 100 : Number(t);
};
for (const line of readFileSync(args.cifp, 'latin1').split('\n')) {
  if (!line.startsWith('SUSAP ') || (line[12] !== 'E' && line[12] !== 'D') || !'01'.includes(line[38] ?? '')) continue;
  const fix = line.slice(29, 34).trim();
  const one = altitude(line.slice(84, 89));
  const two = altitude(line.slice(89, 94));
  const speed = line.slice(99, 102).trim() ? Number(line.slice(99, 102)) : null;
  if (!fix || (one === null && speed === null)) continue;
  // Column 83: blank = at, + at or above, - at or below, B = between, others are glide path codes.
  let low: number | null = null;
  let high: number | null = null;
  const how = line[82];
  if (how === ' ') low = high = one;
  else if (how === '+') low = one;
  else if (how === '-') high = one;
  else if (how === 'B') [high, low] = [one, two];
  const key = `${line.slice(6, 10)} ${line[12] === 'E' ? 'STAR' : 'SID'} ${line.slice(13, 19).trim()}`;
  const map = limits.get(key) ?? {};
  limits.set(key, map);
  const old = map[fix];
  // Runway routes can differ at one fix. Keep only what is true of all of them.
  map[fix] = !old
    ? [low, high, speed]
    : [
        old[0] === null || low === null ? null : Math.min(old[0], low),
        old[1] === null || high === null ? null : Math.max(old[1], high),
        old[2] === null || speed === null ? null : Math.max(old[2], speed),
      ];
}

// SIDs and STARs, by airport.
const byAirport = new Map<string, { sids: Record<string, Procedure>; stars: Record<string, Procedure> }>();
function addProcedures(file: string, codeColumn: string, kind: 'sids' | 'stars'): void {
  for (const [code, rows] of Map.groupBy(table(file), (r) => get(r, codeColumn))) {
    // STAR codes read ENTRY.NAME1, SID codes read NAME1.EXIT. Pilots file NAME1.
    const name = (kind === 'stars' ? code.split('.')[1] : code.split('.')[0]) ?? '';
    if (!/^[A-Z]+\d$/.test(name)) continue; // not assigned a computer code
    // A route restarts whenever its sequence number stops rising.
    const routes: { type: string; transition: string; runways: string; points: string[] }[] = [];
    let lastSeq = Infinity;
    let lastKey = '';
    for (const r of rows) {
      const seq = Number(r.POINT_SEQ);
      const key = [r.ROUTE_PORTION_TYPE, r.ROUTE_NAME, r.BODY_SEQ, r.TRANSITION_COMPUTER_CODE, r.ARPT_RWY_ASSOC].join('|');
      if (seq <= lastSeq || key !== lastKey) {
        routes.push({
          type: get(r, 'ROUTE_PORTION_TYPE'),
          transition: get(r, 'TRANSITION_COMPUTER_CODE'),
          runways: get(r, 'ARPT_RWY_ASSOC'),
          points: [],
        });
      }
      lastSeq = seq;
      lastKey = key;
      routes.at(-1)?.points.push(get(r, 'POINT'));
    }
    const transitions: Record<string, string[]> = {};
    for (const r of routes) {
      if (r.type !== 'TRANSITION') continue;
      const id = (kind === 'stars' ? r.transition.split('.')[0] : r.transition.split('.')[1]) ?? '';
      if (id) transitions[id] = r.points;
    }
    const served = new Map<string, { runways: string[]; points: string[] }[]>();
    for (const r of routes) {
      if (r.type !== 'BODY') continue;
      for (const [airport, uses] of Map.groupBy(r.runways.split(',').map((s) => s.trim()), (s) => s.split('/')[0] ?? '')) {
        const icao = icaoOf.get(airport);
        if (!icao) continue;
        const runways = uses.map((u) => u.split('/')[1] ?? '').filter(Boolean).sort();
        const list = served.get(icao) ?? [];
        served.set(icao, list);
        const same = list.find((b) => b.points.join() === r.points.join());
        if (same) same.runways = [...new Set([...same.runways, ...runways])].sort();
        else list.push({ runways, points: r.points });
      }
    }
    for (const [icao, bodies] of served) {
      const entry = byAirport.get(icao) ?? { sids: {}, stars: {} };
      byAirport.set(icao, entry);
      const limit = limits.get(`${icao} ${kind === 'stars' ? 'STAR' : 'SID'} ${name}`);
      entry[kind][name.slice(0, -1)] = { code: name, bodies, transitions, ...(limit && { limits: limit }) };
    }
  }
}
addProcedures('STAR_RTE', 'STAR_COMPUTER_CODE', 'stars');
addProcedures('DP_RTE', 'DP_COMPUTER_CODE', 'sids');

// Center (ARTCC) boundaries. In this data each is one ring, for high and for low altitudes.
const centers: Record<string, { high: number[]; low: number[] }> = {};
for (const [key, rows] of Map.groupBy(table('ARB_SEG').filter((r) => get(r, 'TYPE') === 'ARTCC'), (r) => `${get(r, 'LOCATION_ID')} ${get(r, 'ALTITUDE')}`)) {
  const [id = '', level] = key.split(' ');
  if (level !== 'HIGH' && level !== 'LOW') continue;
  rows.sort((a, b) => Number(a.POINT_SEQ) - Number(b.POINT_SEQ));
  const ends = rows.filter((r) => get(r, 'BNDRY_PT_DESCRIP').includes('POINT OF BEGINNING')).length;
  if (ends > 1) throw new Error(`${key} has more than one ring`);
  for (const r of rows) effective.add(get(r, 'EFF_DATE'));
  (centers[id] ??= { high: [], low: [] })[level === 'HIGH' ? 'high' : 'low'] = rows.flatMap((r) => [degrees(r.LAT_DECIMAL), degrees(r.LONG_DECIMAL)]);
}

if (effective.size !== 1) throw new Error(`Mixed effective dates: ${[...effective].join(', ')}`);
const date = [...effective][0]?.replaceAll('/', '-') ?? '';

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'procedures'), { recursive: true });
const save = (name: string, data: unknown): number => {
  const text = JSON.stringify(data);
  writeFileSync(join(out, name), text);
  return text.length;
};
const sorted = <T>(o: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));

let bytes = save('meta.json', { effective: date, source: 'FAA NASR subscription and FAA CIFP' });
bytes += save('points.json', sorted(points));
bytes += save('variation.json', sorted(variation));
bytes += save('airways.json', sorted(airways));
bytes += save('airports.json', sorted(airports));
bytes += save('centers.json', sorted(centers));
// Split by the first two letters, so the app loads only the airports it needs.
for (const [prefix, list] of Map.groupBy([...byAirport.keys()].sort(), (k) => k.slice(0, 2))) {
  const shard: ProcedureShard = Object.fromEntries(list.flatMap((k) => { const p = byAirport.get(k); return p ? [[k, p]] : []; }));
  bytes += save(`procedures/${prefix}.json`, shard);
}
console.log(
  `Effective ${date}: ${Object.keys(points).length} points, ${Object.keys(airways).length} airways, ` +
    `${Object.keys(airports).length} airports, procedures at ${byAirport.size} airports, ${(bytes / 1e6).toFixed(1)} MB`,
);
