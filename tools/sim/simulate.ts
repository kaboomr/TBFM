/**
 * Closed-loop simulation: made-up arrivals fly with speed errors, the scheduler sees noisy
 * ETAs, and controllers work each frozen flight towards its time with speed and vectors.
 * The error sizes are assumptions. They are not measurements of VATSIM or of this app.
 */
import {
  check, emptySchedule, fixGap, runwayGap, schedule, smooth,
  type AirportConfig, type Arriving, type Passed, type Schedule, type Smoothing, type Stop,
} from '../../packages/engine/src/index.ts';
import { context, random, rush, T0, WAKE } from './traffic.ts';

export interface ErrorLevel {
  name: string;
  /** Standard deviation of each flight's lasting speed error, as a share. */
  speed: number;
  /** Standard deviation of each ETA, seconds. */
  etaSec: number;
  /** Standard deviation of how well a pilot matches the speed asked for, as a share. */
  pilot: number;
}

export const LEVELS: ErrorLevel[] = [
  { name: 'none', speed: 0, etaSec: 0, pilot: 0 },
  { name: 'small', speed: 0.01, etaSec: 5, pilot: 0.01 },
  { name: 'medium', speed: 0.03, etaSec: 15, pilot: 0.02 },
  { name: 'large', speed: 0.06, etaSec: 30, pilot: 0.04 },
];

/** What a controller can do to a flight's rate of progress. Ours. */
const CONTROL = { slowest: 0.6, fastest: 1.03, everySec: 60 };
const STEP_SEC = 15;

export interface Run {
  /** For each neighbouring pair at each place: miles flown apart, and miles needed. */
  pairs: { point: string; nm: number; need: number; early: boolean }[];
  /** Runs of three or more flights in a row, each too close to the one ahead. */
  stacks: number;
  /** Mean landing delay, seconds. */
  delay: number;
  holds: number;
  flights: number;
  /** Updates whose planned times failed the final check. Must be zero. */
  invalid: number;
  updates: number;
}

const normal = (r: () => number): number => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

export function simulate(airport: AirportConfig, seed: number, level: ErrorLevel, metered: boolean, options = { count: 60, overSec: 5400, extraSec: 0 }): Run {
  const r = random(seed);
  const ctx = context(airport, T0, { extraSec: options.extraSec });
  const traffic = rush(airport, r, options.count, options.overSec, ctx.settings, T0 + 1500);
  interface Aircraft { flight: Arriving; done: number; pace: number; asked: number; appears: number; leaves: number; runway: string; landed: boolean }
  const aircraft: Aircraft[] = traffic.map((flight) => ({
    flight,
    /** How far along its undelayed timeline the flight is. */
    done: T0,
    pace: 1 + normal(r) * level.speed,
    asked: 1,
    appears: r() < 0.1 ? T0 + r() * 3000 : T0,
    leaves: r() < 0.05 ? T0 + r() * 4000 : Infinity,
    runway: flight.options.toSorted((a, b) => (a.stops.at(-1)?.eta ?? 0) - (b.stops.at(-1)?.eta ?? 0))[0]?.runway ?? '',
    landed: false,
  }));
  // A pop-up connects already in flight, close in, with no warning.
  for (const a of aircraft) a.done = a.appears;
  const over = new Map<string, Passed[]>();
  let plan: Schedule = emptySchedule(T0);
  let steady: Smoothing = {};
  const holds = new Set<string>();
  let [invalid, updates, delay, landings] = [0, 0, 0, 0];

  for (let now = T0; now < T0 + 4 * 3600 && aircraft.some((a) => !a.landed && now < a.leaves); now += STEP_SEC) {
    const live = aircraft.filter((a) => !a.landed && now >= a.appears && now < a.leaves);
    if (metered) {
      const seen = live.map((a): Arriving => {
        const error = now - a.done + normal(r) * level.etaSec;
        return {
          ...a.flight,
          options: a.flight.options
            .map((o) => {
              const stops = o.stops.filter((s) => s.eta > a.done).map((s) => ({ ...s, eta: Math.max(now, Math.round(s.eta + error)) }));
              return { ...o, stops, meterFix: stops.some((s) => s.point === o.meterFix) ? o.meterFix : null };
            })
            .filter((o) => o.stops.length > 0),
        };
      });
      const calm = smooth(steady, seen);
      steady = calm.state;
      const at = { ...ctx, now };
      const landed = new Set(aircraft.filter((a) => a.landed).map((a) => a.flight.id));
      const lost = new Set(aircraft.filter((a) => now >= a.leaves).map((a) => a.flight.id));
      plan = schedule(plan, calm.flights, { landed, lost }, at);
      updates++;
      if (check(plan, calm.flights, at).schedule.length > 0) invalid++;
    }
    for (const a of live) {
      const slot = metered ? plan.slots.find((s) => s.id === a.flight.id) : undefined;
      if (slot) a.runway = slot.runway;
      const stops = a.flight.options.find((o) => o.runway === a.runway)?.stops ?? [];
      const next = stops.find((s) => s.eta > a.done);
      if (slot?.state === 'frozen' && next && (now - T0) % CONTROL.everySec === 0) {
        // Work towards the next time from the latest estimate, as a controller would.
        const sta = slot.stops.find((s) => s.point === next.point)?.sta ?? now;
        const left = next.eta - a.done + normal(r) * level.etaSec * 0.5;
        const wanted = sta > now + 1 ? left / (sta - now) : CONTROL.fastest;
        // Speed and vectors can only do so much. Two minutes more than that is a hold.
        const hold = left / CONTROL.slowest < sta - now - 120;
        if (hold) holds.add(a.flight.id);
        a.asked = (Math.min(CONTROL.fastest, hold ? 0.05 : Math.max(wanted, CONTROL.slowest)) / a.pace) * (1 + normal(r) * level.pilot);
      }
      const rate = a.pace * a.asked;
      const from = a.done;
      a.done += STEP_SEC * rate;
      for (const s of stops) {
        if (s.eta <= from || s.eta > a.done) continue;
        const time = now + (s.eta - from) / rate;
        const key = s.point;
        over.set(key, [...(over.get(key) ?? []), { ...crosser(a.flight, s), id: a.flight.id, callsign: a.flight.id, point: s.point, at: time, sta: time }]);
        if (s === stops.at(-1)) {
          a.landed = true;
          delay += time - Math.min(...a.flight.options.map((o) => o.stops.at(-1)?.eta ?? Infinity));
          landings++;
        }
      }
    }
  }

  const pairs: Run['pairs'] = [];
  let stacks = 0;
  for (const [point, list] of over) {
    list.sort((a, b) => a.at - b.at);
    let close = 0;
    // Joins well before the meter fix, mostly crossed before times are frozen.
    const early = ctx.network.points[point]?.kind === 'join';
    for (let i = 1; i < list.length; i++) {
      const [a, b] = [list[i - 1], list[i]];
      if (!a || !b) continue;
      const runway = point.startsWith('RWY ');
      const need = (runway ? runwayGap(a, b, airport.spacing, WAKE, 0) : fixGap(a, b, ctx.network.points[point]?.spacingNm ?? 5, WAKE, 0)).nm;
      const nm = ((b.at - a.at) * (runway ? b.groundspeedKt : Math.min(a.groundspeedKt, b.groundspeedKt))) / 3600;
      pairs.push({ point, nm, need, early });
      if (early) continue;
      // A tenth of a mile is within how finely positions are known.
      close = nm < need - 0.1 ? close + 1 : 0;
      if (close === 2) stacks++;
    }
  }
  return { pairs, stacks, delay: landings > 0 ? delay / landings : 0, holds: holds.size, flights: options.count, invalid, updates };
}

const crosser = (f: Arriving, s: Stop): { cwt: string | null; groundspeedKt: number } => ({ cwt: f.cwt, groundspeedKt: s.groundspeedKt });

export interface Summary {
  /** Share of pairs closer than the minimum by over 0.1 nm, and by over 1 nm. */
  tooClose: number;
  wellShort: number;
  /** The same as `tooClose`, at the joins before the meter fixes. */
  earlyTooClose: number;
  pairs: number;
  /** Mean and spread of miles above the minimum, for pairs under 10 nm above it. */
  spareNm: number;
  spreadNm: number;
  worstNm: number;
  stacksPerRush: number;
  delaySec: number;
  holdsPerRush: number;
  invalid: number;
  updates: number;
}

export function summarise(runs: Run[]): Summary {
  const all = runs.flatMap((x) => x.pairs);
  const pairs = all.filter((p) => !p.early);
  const early = all.filter((p) => p.early);
  const short = (list: Run['pairs'], by: number): number => list.filter((p) => p.nm - p.need < -by).length / Math.max(1, list.length);
  const spare = pairs.map((p) => p.nm - p.need);
  const near = spare.filter((x) => x < 10);
  const mean = near.reduce((a, b) => a + b, 0) / Math.max(1, near.length);
  const sum = (pick: (x: Run) => number): number => runs.reduce((a, x) => a + pick(x), 0);
  return {
    pairs: pairs.length,
    tooClose: short(pairs, 0.1),
    wellShort: short(pairs, 1),
    earlyTooClose: short(early, 0.1),
    spareNm: mean,
    spreadNm: Math.sqrt(near.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, near.length)),
    worstNm: spare.reduce((a, b) => Math.min(a, b), Infinity),
    stacksPerRush: sum((x) => x.stacks) / runs.length,
    delaySec: sum((x) => x.delay) / runs.length,
    holdsPerRush: sum((x) => x.holds) / runs.length,
    invalid: sum((x) => x.invalid),
    updates: sum((x) => x.updates),
  };
}
