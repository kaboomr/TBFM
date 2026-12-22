import { describe, expect, test } from 'vitest';
import {
  checkFlows, distanceAt, emptyFlowState, fitsFor, issue, planReleases, setRelease, stopAndGo, timeAt, tryMove,
  type FlowContext, type FlowFlight, type FlowState, type Neighbour, type Range,
} from '../src/index.ts';
import { flowContext, real, rule, T0 } from '../../../tools/sim/flows.ts';

/** Miles in trail are measured at the fix only: 20 miles at GLAZR for flights to KORD, on the real routes and with no cushion. */
const EXACT = { earlySec: 0, lateSec: 0 };
const R = rule({ destinations: ['KORD'], centers: ['ZTL'], place: { kind: 'fix', fix: 'GLAZR' }, miles: 20, extraSec: 0, pastNm: 50 });
const known = (f: FlowFlight | null): FlowFlight => {
  if (!f) throw new Error('not flying');
  return f;
};
const dep = (id: string, type = 'B738'): FlowFlight => known(real({ id, type, departure: 'KATL', arrival: 'KORD', route: 'VARNM2 GLAZR Q118 BONNT VEECK5' }, [R], T0));
const over = (id: string, ago: number, type = 'B738'): FlowFlight => known(real({ id, type, departure: 'KMCO', arrival: 'KORD', route: 'JINOS Q118 BONNT VEECK5', tookOff: T0 - ago }, [R], T0));
const ctx: FlowContext = { ...flowContext([R], T0, { window: EXACT, taxiMin: { default: 0 } }), alertSec: 20 };
const give = (state: FlowState, f: FlowFlight, all: FlowFlight[], at: number): FlowState => {
  const row = planReleases(state, all, ctx).departures.find((d) => d.id === f.id);
  if (!row) throw new Error('no row');
  return issue(state, row, at, EXACT, T0);
};
const gaps = (state: FlowState, all: FlowFlight[], id: string): Range[] => fitsFor(state, all, ctx, id, [EXACT])[0]?.ranges ?? [];
const beside = (state: FlowState, all: FlowFlight[], id: string): { ahead: Neighbour | null; behind: Neighbour | null } => {
  const c = planReleases(state, all, ctx).departures.find((d) => d.id === id)?.crossings[0];
  if (!c) throw new Error('no crossing');
  return c;
};
const nmOf = (f: FlowFlight): number => f.matches[0]?.nm ?? 0;
/** Two departures as close as allowed, the first one at T0 + 1 h. */
const pair = (first: string, second: string) => {
  const [a, b] = [dep('A', first), dep('B', second)];
  const all = [a, b];
  const one = give(emptyFlowState(), a, all, T0 + 3600);
  const at = gaps(one, all, 'B').at(-1)?.[0] ?? 0;
  const state = give(one, b, all, at);
  const [ahead, behind] = [a.path(T0 + 3600), b.path(at)];
  /** Miles behind when the one ahead is this far from KATL. */
  const milesAt = (nm: number): number => nm - distanceAt(behind, timeAt(ahead, nm));
  return { a, b, all, state, at, ahead, behind, milesAt, takeoffGap: at - T0 - 3600, atFix: beside(state, all, 'B').ahead?.nm ?? 0 };
};

describe('20 miles at the fix, and nowhere before it', () => {
  test('two identical jets: 20 at GLAZR and about 2:40 apart at takeoff, though closer on the climb', () => {
    const p = pair('B738', 'B738');
    expect(p.atFix).toBeGreaterThanOrEqual(20);
    expect(p.atFix).toBeLessThan(20.3);
    expect(p.takeoffGap).toBeGreaterThanOrEqual(160);
    expect(p.takeoffGap).toBeLessThanOrEqual(162);
    expect(p.milesAt(20)).toBeLessThan(15);
    // Closer on the way there is not a problem, not a warning, and not a reason for a new time.
    const plan = planReleases(p.state, p.all, ctx);
    expect(plan.departures.map((d) => [d.holds, d.problems, d.cautions])).toEqual([['yes', [], []], ['yes', [], []]]);
    expect(checkFlows(plan, p.state, p.all, ctx)).toEqual([]);
  });
  test('ten seconds sooner is refused by the planner, and 30 s sooner is found by the separate check', () => {
    const p = pair('B738', 'B738');
    const one = give(emptyFlowState(), p.a, p.all, T0 + 3600);
    expect(tryMove(one, p.all, ctx, 'B', p.at, true).exact).toBe(true);
    expect(tryMove(one, p.all, ctx, 'B', p.at - 10, true).exact).toBe(false);
    const close = give(one, p.b, p.all, p.at - 30);
    expect(checkFlows(planReleases(close, p.all, ctx), close, p.all, ctx).map((x) => x.rule)).toContain('spacing');
    expect(planReleases(close, p.all, ctx).departures.some((d) => d.holds === 'broken')).toBe(true);
  });
  test('a fast jet behind a slow turboprop waits long enough to have 20 at the fix, and 50 nm past it', () => {
    const p = pair('DH8D', 'B738');
    expect(p.takeoffGap).toBeGreaterThan(15 * 60);
    expect(p.atFix).toBeGreaterThanOrEqual(20);
    for (const past of [0, 10, 30, 50]) {
      // How far on the slow one is when the fast one gets there.
      const on = distanceAt(p.ahead, timeAt(p.behind, nmOf(p.b) + past)) - nmOf(p.a) - past;
      expect(on, `${past} past`).toBeGreaterThanOrEqual(19.9);
    }
    // And no more than that: at 50 past it is down to the 20.
    expect(distanceAt(p.ahead, timeAt(p.behind, nmOf(p.b) + 50)) - nmOf(p.a) - 50).toBeLessThan(20.5);
    expect(checkFlows(planReleases(p.state, p.all, ctx), p.state, p.all, ctx)).toEqual([]);
  });
  test('a slow turboprop behind a fast jet only waits for the runway, because the jet draws away', () => {
    const p = pair('B738', 'DH8D');
    expect(p.takeoffGap).toBe(ctx.wake.takeoffSec);
    expect(p.milesAt(20)).toBeLessThan(20);
    expect(p.atFix).toBeGreaterThan(20);
    expect(checkFlows(planReleases(p.state, p.all, ctx), p.state, p.all, ctx)).toEqual([]);
  });
  test('the wake minimum at the fix still counts when it is more than the miles', () => {
    const small = { ...R, miles: 3 };
    const own = { ...ctx, rules: [small] };
    const [a, b] = [dep('A', 'B738'), dep('B', 'B738')];
    const need = (lead: string | null): number => {
      const all = [{ ...a, cwt: lead }, { ...b, cwt: 'F' }];
      const row = planReleases(emptyFlowState(), all, own).departures.find((d) => d.id === 'A');
      if (!row) throw new Error('no row');
      const both = planReleases(issue(emptyFlowState(), row, T0 + 3600, EXACT, T0), all, own).departures.find((d) => d.id === 'B');
      return both?.crossings[0]?.behind?.needNm ?? both?.crossings[0]?.ahead?.needNm ?? 0;
    };
    expect(need('F')).toBe(3);
    const trailing = planReleases(setRelease(emptyFlowState(), 'B', { notBefore: T0 + 3700 }), [{ ...a, airborne: true, cwt: 'A' }, { ...b, cwt: 'F' }], own).departures[0];
    expect(trailing?.crossings[0]?.ahead?.needNm).toBe(ctx.wake.directlyBehind.A?.F);
    expect(trailing?.crossings[0]?.ahead?.needNm).toBeGreaterThan(3);
  });
});

describe('with overflights', () => {
  test('a departure between two overflights has 20 behind the first and 20 ahead of the second', () => {
    const all = [over('O1', 1700), over('O2', 1100), dep('D')];
    const [o1, o2] = all as [FlowFlight, FlowFlight, FlowFlight];
    const cross = (f: FlowFlight): number => timeAt(f.path(T0), nmOf(f));
    const travel = timeAt(dep('D').path(T0), nmOf(dep('D'))) - T0;
    const gap = gaps(emptyFlowState(), all, 'D').find(([low]) => low + travel > cross(o1) && low + travel < cross(o2));
    if (!gap) throw new Error('no gap between them');
    const early = beside(give(emptyFlowState(), dep('D'), all, gap[0]), all, 'D');
    expect(early.ahead?.id).toBe('O1');
    expect(early.ahead?.nm).toBeGreaterThanOrEqual(20);
    expect(early.ahead?.nm).toBeLessThan(20.3);
    const late = beside(give(emptyFlowState(), dep('D'), all, gap[1]), all, 'D');
    expect(late.behind?.id).toBe('O2');
    expect(late.behind?.nm).toBeGreaterThanOrEqual(20);
    expect(late.behind?.nm).toBeLessThan(20.3);
    for (const at of gap) {
      const state = give(emptyFlowState(), dep('D'), all, at);
      expect(checkFlows(planReleases(state, all, ctx), state, all, ctx)).toEqual([]);
    }
  });
  test('30 departures and 3 overflights: one about every 2:40, and all 30 within an hour and a half or so', () => {
    const fleet = Array.from({ length: 30 }, (_, i) => dep(`D${String(i).padStart(2, '0')}`, ['B738', 'A321', 'B739', 'CRJ9'][i % 4]));
    const all = [...fleet, over('O1', 1700), over('O2', 900), over('O3', 500)];
    const plan = stopAndGo(emptyFlowState(), all, ctx, 'r1', 'KATL');
    const times = plan.line.map((d) => d.release ?? 0).sort((a, b) => a - b);
    expect(times).toHaveLength(30);
    expect(plan.everySec).toBeGreaterThanOrEqual(160);
    expect(plan.everySec).toBeLessThanOrEqual(162);
    expect(((times.at(-1) ?? 0) - (times[0] ?? 0)) / 60).toBeLessThan(95);
    let state = emptyFlowState();
    for (const d of plan.line) state = issue(state, d, d.release ?? 0, EXACT, T0);
    const final = planReleases(state, all, ctx);
    expect(checkFlows(final, state, all, ctx)).toEqual([]);
    for (const c of [...final.departures, ...final.airborne].flatMap((x) => x.crossings)) if (c.ahead) expect(c.ahead.nm).toBeGreaterThan(19.9);
  });
});
