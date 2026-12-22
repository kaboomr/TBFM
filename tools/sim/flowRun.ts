/**
 * Flies made-up flows from start to finish, with pilots who are not on time. The scheduler
 * only sees what it would see on the network. All errors here are made up, so this tests the
 * logic and compares settings. It says nothing about accuracy on VATSIM.
 *
 *   node tools/sim/flowRun.ts [flows] [0, 1 or 2: one level of error only]
 */
import {
  checkFlows, emptyFlowState, issue, planReleases, sharedPath, shortage, takeoffGap, trackReleases,
  type FlowFlight, type FlowRule, type FlowState, type Motion, type Sec, type Window,
} from '../../packages/engine/src/index.ts';
import { DEPARTURES, flowContext, OVER, real, realPath, rule, secondsTo, T0, WAKE, type Real } from './flows.ts';
import { random } from './traffic.ts';

export interface FlowErrors {
  /** Largest error in speed, as a share. */
  speed: number;
  /** A release is flown up to this many seconds early or late. */
  takeoffSec: number;
  /** Share of pilots who miss the window altogether. */
  missed: number;
}
export interface FlowResult {
  flights: number;
  /** Neighbours over the fix with at least one departure. */
  pairs: number;
  /** Too close by more than a second, and by more than 30, at the worst place they share. */
  short: number;
  short30: number;
  /** Mean wait between being able to go and going. */
  waitSec: number;
  checkFailures: number;
  movedReleases: number;
  /** Issued releases that a change elsewhere broke, and were given a new time. */
  replaced: number;
}

export const FLOW_RULE: FlowRule = rule({ place: { kind: 'fix', fix: 'CNTLR' }, centers: ['ZTL'], miles: 20, extraSec: 20, pastNm: 50 });
const STEP = 60;

export function flyFlow(seed: number, errors: FlowErrors, window: Window, options: { released: boolean; extraSec?: number }): FlowResult {
  const r = random(seed);
  const rules = [{ ...FLOW_RULE, extraSec: options.extraSec ?? FLOW_RULE.extraSec }];
  const [main] = rules as [FlowRule];
  const pick = <T,>(list: T[]): T => list[Math.floor(r() * list.length)] as T;
  const factor = (): number => 1 + (r() * 2 - 1) * errors.speed;
  const over: Real[] = Array.from({ length: 14 }, (_, i) => {
    const way = pick(OVER);
    const type = pick(['B738', 'A320', 'E75L']);
    return { ...way, id: `OV${i}`, type, tookOff: Math.round(T0 + 600 + r() * 7200 - secondsTo(way, type, main)), factor: factor() };
  });
  const waiting = Array.from({ length: 10 }, (_, i) => ({
    x: { ...pick(DEPARTURES), id: `DP${i}`, type: pick(['B738', 'A320', 'CRJ9', 'DH8D']), factor: factor() } as Real,
    readyAt: Math.round(T0 + r() * 4000),
    goes: null as Sec | null,
  }));

  let state: FlowState = emptyFlowState();
  const result: FlowResult = { flights: 24, pairs: 0, short: 0, short30: 0, waitSec: 0, checkFailures: 0, movedReleases: 0, replaced: 0 };
  const last = new Map<string, Sec>();
  if (options.released) {
    for (let now = T0; now < T0 + 4 * 3600 && waiting.some((w) => w.goes === null || w.goes > now); now += STEP) {
      const flights: FlowFlight[] = [];
      for (const x of over) {
        if ((x.tookOff ?? 0) > now) continue;
        const f = real(x, rules, now);
        if (f) flights.push(f);
      }
      for (const w of waiting) {
        const f = w.goes !== null && w.goes <= now ? real({ ...w.x, tookOff: w.goes }, rules, now) : real(w.x, rules, now);
        if (f) flights.push(f);
      }
      state = trackReleases(state, flights, now);
      for (const w of waiting) if (now >= w.readyAt && !state.controls[w.x.id]?.readyAt) state = { ...state, controls: { ...state.controls, [w.x.id]: { readyAt: w.readyAt } } };
      const ctx = flowContext(rules, now, { window });
      let plan = planReleases(state, flights, ctx);
      const known = new Set(plan.departures.filter((d) => d.holds === 'broken').map((d) => d.id));
      result.checkFailures += checkFlows(plan, state, flights, ctx).filter((p) => !p.ids.some((id) => known.has(id) || state.issued[id])).length;
      for (const w of waiting) {
        const row = plan.departures.find((d) => d.id === w.x.id);
        if (!row || (w.goes !== null && w.goes <= now)) continue;
        if (row.stage === 'issued') {
          if (last.has(row.id) && last.get(row.id) !== row.release) result.movedReleases++;
          // The controller accepts a new time when the old one stops working.
          if (row.holds === 'broken' && row.offer !== null) {
            state = issue(state, row, row.offer, window, now);
            result.replaced++;
            w.goes = null;
          }
        } else if (row.stage === 'ready' && row.release !== null && row.release - now <= 600) {
          state = issue(state, row, row.release, window, now);
        } else continue;
        const release = state.issued[row.id]?.at ?? 0;
        last.set(row.id, release);
        if (w.goes === null) {
          const off = r() < errors.missed ? window.lateSec + 90 : Math.max(-window.earlySec, Math.min(window.lateSec, (r() * 2 - 1) * errors.takeoffSec));
          w.goes = Math.max(now + 1, Math.round(release + off));
        }
        plan = planReleases(state, flights, ctx);
      }
      for (const w of waiting) {
        const missed = w.goes !== null && w.goes > now && state.missed[w.x.id] !== undefined && !state.issued[w.x.id];
        if (missed) {
          // It asks again from the runway.
          w.goes = null;
          last.delete(w.x.id);
          state = { ...state, controls: { ...state.controls, [w.x.id]: { readyAt: now } } };
        }
      }
    }
  } else {
    // Everyone goes when ready, spaced only on the runway.
    const byAirport = new Map<string, Sec>();
    for (const w of waiting.toSorted((a, b) => a.readyAt - b.readyAt)) {
      const free = (byAirport.get(w.x.departure) ?? 0) + takeoffGap('F', 'F', WAKE);
      w.goes = Math.max(w.readyAt, free);
      byAirport.set(w.x.departure, w.goes);
    }
  }

  // What really happened, at every place each pair shares.
  const truth = [...over.map((x) => ({ x, at: x.tookOff ?? 0, ground: false })), ...waiting.map((w) => ({ x: w.x, at: w.goes ?? 0, ground: true }))].map(({ x, at, ground }) => {
    const { motion } = realPath(x, x.type);
    const flown: Motion = { ...motion, time: motion.time.map((t) => at + t / (x.factor ?? 1)), kt: motion.kt.map((v) => v * (x.factor ?? 1)) };
    const f = real(x.tookOff === undefined ? x : { departure: x.departure, route: x.route, id: x.id, type: x.type }, rules, at);
    return { flown, ground, f, nm: f?.matches[0]?.nm ?? 0, cross: at + secondsTo(x, x.type, main) / (x.factor ?? 1) };
  }).sort((a, b) => a.cross - b.cross);
  for (let i = 1; i < truth.length; i++) {
    const [a, b] = [truth[i - 1], truth[i]];
    if (!a?.f || !b?.f || (!a.ground && !b.ground)) continue;
    result.pairs++;
    const lose = shortage(a.flown, b.flown, sharedPath(a.flown, b.flown, a.nm, b.nm, main.pastNm, [a.f.home, b.f.home], [a.f.goal, b.f.goal]), false, main.miles).sec;
    if (lose > 1) result.short++;
    if (lose > 30) result.short30++;
  }
  result.waitSec = waiting.reduce((sum, w) => sum + (w.goes ?? 0) - w.readyAt, 0) / waiting.length;
  return result;
}

export function flyFlows(count: number, errors: FlowErrors, window: Window, options: { released: boolean; extraSec?: number }): FlowResult {
  const all = Array.from({ length: count }, (_, i) => flyFlow(i + 1, errors, window, options));
  const sum = (k: keyof FlowResult): number => all.reduce((n, x) => n + x[k], 0);
  return { flights: sum('flights'), pairs: sum('pairs'), short: sum('short'), short30: sum('short30'), waitSec: sum('waitSec') / count, checkFailures: sum('checkFailures'), movedReleases: sum('movedReleases'), replaced: sum('replaced') };
}

if (process.argv[1]?.endsWith('flowRun.ts')) {
  const count = Number(process.argv[2] ?? 20);
  const windows: [string, Window][] = [['±30 s', { earlySec: 30, lateSec: 30 }], ['±1 min', { earlySec: 60, lateSec: 60 }], ['-2/+1 min', { earlySec: 120, lateSec: 60 }]];
  const levels: [string, FlowErrors][] = [['none', { speed: 0, takeoffSec: 0, missed: 0 }], ['takeoff only', { speed: 0, takeoffSec: 120, missed: 0.1 }], ['takeoff and 2% speed', { speed: 0.02, takeoffSec: 120, missed: 0.1 }]];
  const show = (name: string, x: FlowResult): void => {
    const share = (n: number): string => `${((100 * n) / x.pairs).toFixed(1)}%`;
    console.log(`${name.padEnd(42)} pairs ${x.pairs}  too close ${share(x.short)}  by >30 s ${share(x.short30)}  mean wait ${(x.waitSec / 60).toFixed(1)} min  replaced ${x.replaced}  check failures ${x.checkFailures}  moved ${x.movedReleases}`);
  };
  const only = process.argv[3];
  for (const [level, errors] of only === undefined ? levels : levels.slice(Number(only), Number(only) + 1)) {
    show(`${level}, no releases`, flyFlows(count, errors, { earlySec: 0, lateSec: 0 }, { released: false }));
    for (const [name, window] of windows) show(`${level}, ${name}`, flyFlows(count, errors, window, { released: true }));
  }
}
