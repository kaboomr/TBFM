/**
 * Measures ETA error against what flights actually did:
 *   node tools/eval/measure.ts --set tuning|test [data/recordings]
 * Needs Python for the winds: pip install -r tools/winds/requirements.txt
 *
 * No figure is printed for fewer than MIN_FLIGHTS flights. Each flight counts once
 * per row. The baseline is the one named in PROMPT.md: distance / groundspeed.
 */
import { parseArgs } from 'node:util';
import {
  distanceNm, parseRoute, phaseOf, predict, predictFromTakeoff, simpleEta, TRACKING, type Prediction, type Route, type Sec,
} from '../../packages/engine/src/index.ts';
import { loadNav, loadPerformance } from '../navdata/load.ts';
import { crossedAt, flownNm, landedAt, seenAt, tookOffAt, type History } from './history.ts';
import { load, windsFor } from './load.ts';
import { cell, MIN_FLIGHTS, verdict } from './stats.ts';

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: { set: { type: 'string' }, winds: { type: 'string', default: 'data/winds' } },
});
if (args.set !== 'tuning' && args.set !== 'test') throw new Error('Choose --set tuning or --set test');

const HORIZONS_MIN = [60, 40, 20, 19, 10];
/** Flown distance within this share of the predicted distance counts as "no apparent ATC delay". Ours. */
const UNDELAYED = 1.05;
const AIRPORTS = ['KDFW', 'KATL'];
/** The provisional margins being checked. */
const EXTRA_SEC = 20;
const WINDOW_SEC = 60;

const nav = loadNav();
const data = loadPerformance();
const { flights, hours, copies } = load(positionals.length > 0 ? positionals : ['data/recordings'], args.set);
const winds = windsFor(args.winds);

/** Errors by row and column. */
const table = new Map<string, Map<string, { model: number[]; baseline: number[] }>>();
function add(section: string, row: string, model: number, baseline: number): void {
  const rows = table.get(section) ?? new Map<string, { model: number[]; baseline: number[] }>();
  table.set(section, rows);
  const c = rows.get(row) ?? { model: [], baseline: [] };
  rows.set(row, c);
  c.model.push(model);
  c.baseline.push(baseline);
}

interface Target {
  kind: string;
  name: string;
  actual: Sec;
}

/**
 * What to score for a flight: its landing, and the last STAR point 35-60 nm out. That
 * ring is where meter fixes will be, but it does not depend on the unapproved list.
 */
function targets(h: History, route: Route, arrival: string): Target[] {
  const list: Target[] = [];
  const field = route.points.at(-1);
  const elevation = nav.airports[arrival]?.[2] ?? 0;
  if (!field) return list;
  const landing = landedAt(h.reports, field.position, elevation);
  if (landing !== null) list.push({ kind: 'landing', name: field.name, actual: landing });
  const fix = route.points.slice(0, -1).findLast((p) => {
    const nm = distanceNm(p.position, field.position);
    return nm >= 35 && nm <= 60;
  });
  const crossing = fix && crossedAt(h.reports, fix.position);
  if (fix && crossing) list.push({ kind: 'fix 35-60 nm out', name: fix.name, actual: crossing });
  return list;
}

const pad = (s: string, n: number): string => s.padEnd(n);
const neighbours = new Map<string, { actual: Sec; predict: (at: Sec) => { model: Sec; baseline: Sec } | null }[]>();
let missed = 0;

for (const h of flights) {
  const plan = h.reports.at(-1)?.plan;
  if (!plan) continue;
  const route = parseRoute(plan, nav);
  const end = route.points.at(-1);
  if (!end) continue;
  const elevation = nav.airports[plan.arrival]?.[2] ?? 0;
  const eta = (p: Prediction | null, name: string): Sec | null => p?.crossings.find((c) => c.name === name)?.eta ?? null;

  if (AIRPORTS.includes(plan.arrival)) {
    for (const target of targets(h, route, plan.arrival)) {
      const place = route.points.find((p) => p.name === target.name)?.position ?? end.position;
      const at = (t: Sec): { model: Sec; baseline: Sec; distance: number; from: Sec; phase: string } | null => {
        const s = seenAt(h, t);
        if (!s?.track.report.plan || s.track.report.groundspeedKt < TRACKING.flyingKt) return null;
        // The route as filed then, not as it later became.
        const p = predict(s.track, parseRoute(s.track.report.plan, nav), data, elevation, winds(s.now), s.now);
        const model = eta(p, target.name);
        const baseline = simpleEta(s.track.report.position, s.track.report.groundspeedKt, place, s.track.report.reportedAt);
        if (model === null || baseline === null) {
          missed++;
          return null;
        }
        const distance = p?.crossings.find((c) => c.name === target.name)?.distanceNm ?? 0;
        return { model, baseline, distance, from: s.now, phase: phaseOf(s.track) };
      };
      for (const minutes of HORIZONS_MIN) {
        const x = at(target.actual - minutes * 60);
        if (!x) continue;
        const [model, baseline] = [x.model - target.actual, x.baseline - target.actual];
        const row = `${pad(plan.arrival, 5)} ${pad(target.kind, 17)} ${String(minutes).padStart(2)} min`;
        add('All flights', row, model, baseline);
        add('By phase when predicted', `${row} ${x.phase}`, model, baseline);
        if (flownNm(h.reports, x.from, target.actual) <= x.distance * UNDELAYED) add('No apparent ATC delay', row, model, baseline);
      }
      const key = `${plan.arrival} ${target.kind}|${target.name}`;
      neighbours.set(key, [...(neighbours.get(key) ?? []), { actual: target.actual, predict: at }]);
    }
  }

  // Take-off to a point 15-40 minutes away, from the real take-off time.
  const departure = route.points[0];
  const wheelsUp = departure && !route.startsLate ? tookOffAt(h.reports, departure.position) : null;
  if (wheelsUp !== null && departure) {
    const crossed = route.points.slice(1, -1).map((p) => ({ p, at: crossedAt(h.reports, p.position) }));
    const goal = crossed.find((c) => c.at !== null && c.at - wheelsUp >= 15 * 60 && c.at - wheelsUp <= 40 * 60);
    const p = predictFromTakeoff(plan, route, data, nav.airports[plan.departure]?.[2] ?? 0, elevation, winds(wheelsUp), wheelsUp);
    const model = goal && eta(p, goal.p.name);
    if (goal?.at && model) {
      // The baseline has no groundspeed yet, so it uses the filed airspeed.
      const kt = plan.cruiseTasKt ?? 450;
      const baseline = wheelsUp + (3600 * distanceNm(departure.position, goal.p.position)) / kt;
      add('Take-off to a fix 15-40 min away', 'all types', model - goal.at, baseline - goal.at);
      add('Take-off to a fix 15-40 min away', plan.aircraftType || 'no type', model - goal.at, baseline - goal.at);
    }
  }
}

// Spacing between neighbours, as predicted 20 minutes before the second one crosses.
for (const [key, list] of neighbours) {
  list.sort((a, b) => a.actual - b.actual);
  list.forEach((b, i) => {
    const a = list[i - 1];
    if (!a || b.actual - a.actual > 600) return;
    const when = b.actual - 1200;
    const [pa, pb] = [a.predict(when), b.predict(when)];
    if (!pa || !pb) return;
    const actual = b.actual - a.actual;
    add('Error in predicted spacing between neighbours, 20 min out', key.split('|')[0] ?? key, pb.model - pa.model - actual, pb.baseline - pa.baseline - actual);
  });
}

console.log(`Set: ${args.set}. ${hours.toFixed(1)} h recorded, ${copies} feed copies, ${flights.length} flights.`);
console.log(`Errors are predicted minus actual. At least ${MIN_FLIGHTS} flights are needed for a figure. ${missed} predictions were not possible.`);
if (table.size === 0) console.log('\nNo flight in these recordings can be scored yet.');
for (const [section, rows] of table) {
  console.log(`\n${section}`);
  for (const [row, c] of [...rows].sort(([a], [b]) => (a < b ? -1 : 1))) {
    console.log(`  ${pad(row, 46)} model    ${cell(c.model)}`);
    if (c.model.length >= MIN_FLIGHTS) console.log(`  ${pad('', 46)} baseline ${cell(c.baseline)}`);
  }
}

// The margins. Rules were written in docs/eta.md before any test result was seen.
const model = (section: string): [string, number[]][] => [...(table.get(section) ?? [])].map(([row, c]) => [row, c.model]);
console.log(`\n${EXTRA_SEC} s extra spacing: pairs that closed up by no more than ${EXTRA_SEC} s, against the spacing predicted 20 min out`);
const pairs = model('Error in predicted spacing between neighbours, 20 min out').sort(([a], [b]) => (a < b ? -1 : 1));
if (pairs.length === 0) console.log('  not enough data (n=0)');
for (const [row, errors] of pairs) console.log(`  ${pad(row, 46)} ${verdict(errors.filter((e) => e <= EXTRA_SEC).length, errors.length)}`);
console.log(`\nRelease window: take-off to a fix 15-40 min away, from the real take-off time`);
const climbs = model('Take-off to a fix 15-40 min away').find(([row]) => row === 'all types')?.[1] ?? [];
for (const sec of [EXTRA_SEC, WINDOW_SEC]) console.log(`  ${pad(`within ${sec} s either way`, 46)} ${verdict(climbs.filter((e) => Math.abs(e) <= sec).length, climbs.length)}`);
console.log('  Whether pilots can take off within the window cannot be measured here: nobody was given a release.');
