import { describe, expect, test } from 'vitest';
import {
  airborneTime, cancelRelease, checkFlows, emptyFlowState, issue, planReleases, RELEASE, setRelease, timeAt, trackReleases, trailGap,
  type DepartureRow, type FlowContext, type FlowFlight, type FlowPlan, type FlowState,
} from '../src/index.ts';
import { EAST, flowContext, rule, T0, toy, WEST } from '../../../tools/sim/flows.ts';

const READY = (...ids: string[]): FlowState => ({ ...emptyFlowState(), controls: Object.fromEntries(ids.map((id) => [id, { readyAt: T0 }])) });
const row = (p: FlowPlan, id: string): DepartureRow => {
  const found = p.departures.find((r) => r.id === id);
  if (!found) throw new Error(`No row for ${id}`);
  return found;
};
/** Seconds after T0 that a departure is over the fix. */
const crossing = (p: FlowPlan, id: string): number => (row(p, id).crossings[0]?.at ?? NaN) - T0;
/** Seconds from takeoff to the fix. */
const flying = (f: FlowFlight): number => timeAt(f.path(0), f.matches[0]?.nm ?? 0);
const valid = (p: FlowPlan, s: FlowState, f: FlowFlight[], c: FlowContext): void => expect(checkFlows(p, s, f, c)).toEqual([]);

describe('miles in trail as time', () => {
  test('the brief: 20 miles, 100 past, 420 then 460 kt is about 246 s', () => {
    expect(trailGap(20, 420, 460, 100)).toBeCloseTo(246, 0);
  });
  test('a slower follower never needs more than the plain gap', () => {
    expect(trailGap(20, 460, 420, 100)).toBeCloseTo((3600 * 20) / 420, 6);
  });
});

describe('worked cases: 20 miles at 450 kt is 160 s', () => {
  const dep = toy({ id: 'DEP', from: WEST });
  const first = Math.ceil(flying(dep)) + 500;

  test('a gap that fits exactly is used', () => {
    const flights = [toy({ id: 'A', crosses: first }), toy({ id: 'B', crosses: first + 321 }), dep];
    const state = setRelease(READY('DEP'), 'DEP', { notBefore: T0 + 400 });
    const plan = planReleases(state, flights, flowContext([rule()]));
    expect(crossing(plan, 'DEP') - first).toBeGreaterThanOrEqual(160);
    expect(crossing(plan, 'DEP') - first).toBeLessThanOrEqual(161);
    valid(plan, state, flights, flowContext([rule()]));
  });

  test('a gap one second too small is not', () => {
    const flights = [toy({ id: 'A', crosses: first }), toy({ id: 'B', crosses: first + 319 }), dep];
    const state = setRelease(READY('DEP'), 'DEP', { notBefore: T0 + 400 });
    const plan = planReleases(state, flights, flowContext([rule()]));
    expect(crossing(plan, 'DEP') - first).toBeGreaterThanOrEqual(319 + 160);
    expect(crossing(plan, 'DEP') - first).toBeLessThanOrEqual(319 + 161);
    expect(row(plan, 'DEP').why).toContain('B');
  });

  test('with room ahead and none behind, it does not squeeze the one behind', () => {
    const flights = [toy({ id: 'B', crosses: Math.ceil(flying(dep)) + 100 }), dep];
    const plan = planReleases(READY('DEP'), flights, flowContext([rule()]));
    expect(crossing(plan, 'DEP')).toBeGreaterThan(Math.ceil(flying(dep)) + 100 + 159);
  });

  test('a faster follower needs the overtaking distance too', () => {
    const slow = toy({ id: 'A', kt: 420, crosses: first });
    const fast = toy({ id: 'DEP', kt: 460, from: WEST });
    const state = setRelease(READY('DEP'), 'DEP', { notBefore: T0 + 400 });
    const gapWith = (pastNm: number): number => crossing(planReleases(state, [slow, fast], flowContext([rule({ pastNm })])), 'DEP') - first;
    expect(gapWith(0)).toBeGreaterThanOrEqual(171);
    expect(gapWith(0)).toBeLessThan(173);
    expect(gapWith(100)).toBeGreaterThanOrEqual(245);
    expect(gapWith(100)).toBeLessThan(248);
  });

  test('the window adds late ahead and early behind, and nothing beside an overflight that cannot move', () => {
    const window = { earlySec: 120, lateSec: 60 };
    const two = toy({ id: 'DEQ', from: EAST });
    const ctx = flowContext([rule()], T0, { window });
    const state = READY('DEP', 'DEQ');
    const plan = planReleases(state, [dep, two], ctx);
    const gap = Math.abs(crossing(plan, 'DEP') - crossing(plan, 'DEQ'));
    expect(gap).toBeGreaterThanOrEqual(340);
    expect(gap).toBeLessThan(343);
    valid(plan, state, [dep, two], ctx);
    const behind = planReleases(setRelease(READY('DEP'), 'DEP', { notBefore: T0 + 400 }), [toy({ id: 'A', crosses: first }), dep], ctx);
    expect(crossing(behind, 'DEP') - first).toBeGreaterThanOrEqual(280);
    expect(crossing(behind, 'DEP') - first).toBeLessThan(282);
  });
});

describe('where departures join the stream', () => {
  /** Climbs out slowly and only reaches 450 kt near the fix. */
  const climber = toy({ id: 'DEP', from: WEST, kt: (nm) => Math.min(450, 200 + nm * 1.5) });

  test('spacing that is right at the fix can be wrong at the join, so the join decides', () => {
    const at = Math.ceil(flying(climber));
    const flights = [toy({ id: 'A', crosses: at - 165 }), climber];
    const plan = planReleases(READY('DEP'), flights, flowContext([rule()]));
    // 165 s would do at the fix. The climber would be closing on the stream too early.
    expect(crossing(plan, 'DEP')).toBeGreaterThan(at + 30);
    expect(row(plan, 'DEP').crossings[0]?.ahead?.spareNm).toBeGreaterThan(80);
    valid(plan, READY('DEP'), flights, flowContext([rule()]));
  });

  test('the checker sees a join that is too close even when the fix is fine', () => {
    const at = Math.ceil(flying(climber));
    const flights = [toy({ id: 'A', crosses: at - 165 }), climber];
    const plan = planReleases(READY('DEP'), flights, flowContext([rule()]));
    const forced = { ...plan, departures: plan.departures.map((r) => ({ ...r, release: T0 })) };
    const problems = checkFlows(forced, READY('DEP'), flights, flowContext([rule()]));
    expect(problems.map((p) => p.rule)).toEqual(['early', 'join']);
  });

  test('the overflight behind is protected at the join as well', () => {
    const at = Math.ceil(flying(climber));
    const flights = [toy({ id: 'B', crosses: at + 400, kt: 480 }), climber];
    const ctx = flowContext([rule()]);
    const plan = planReleases(READY('DEP'), flights, ctx);
    valid(plan, READY('DEP'), flights, ctx);
  });
});

describe('several airports and rules', () => {
  test('two airports wanting one slot get two times', () => {
    const [a, b] = [toy({ id: 'A1', from: WEST }), toy({ id: 'B1', from: EAST })];
    const late = Math.ceil(flying(a) - flying(b));
    const state = setRelease(READY('A1', 'B1'), 'B1', { readyAt: T0 + late });
    const plan = planReleases(state, [a, b], flowContext([rule()]));
    expect(Math.abs(crossing(plan, 'A1') - crossing(plan, 'B1'))).toBeGreaterThanOrEqual(160);
    expect(Math.min(row(plan, 'A1').release ?? 0, (row(plan, 'B1').release ?? 0) - late)).toBeLessThanOrEqual(T0 + RELEASE.leadSec);
    valid(plan, state, [a, b], flowContext([rule()]));
  });

  test('a flight under two rules meets both', () => {
    const rules = [rule(), rule({ id: 'r2', name: 'Wider', miles: 40 })];
    const dep = toy({ id: 'DEP', from: WEST, rules: ['r1', 'r2'] });
    const at = Math.ceil(flying(dep)) + 100;
    const flights = [toy({ id: 'A', crosses: at, rules: ['r1'] }), toy({ id: 'B', crosses: at + 500, rules: ['r2'] }), dep];
    const plan = planReleases(READY('DEP'), flights, flowContext(rules));
    // 160 s behind A would be only 340 s ahead of B, which is enough for 40 miles (320 s).
    expect(crossing(plan, 'DEP') - at).toBeGreaterThanOrEqual(160);
    expect(crossing(plan, 'DEP') - at).toBeLessThanOrEqual(180);
    const tighter = [flights[0], toy({ id: 'B', crosses: at + 470, rules: ['r2'] }), dep] as FlowFlight[];
    expect(crossing(planReleases(READY('DEP'), tighter, flowContext(rules)), 'DEP') - at).toBeGreaterThanOrEqual(470 + 320);
  });

  test('flights in different streams of a rule are not spaced from each other', () => {
    const dep = toy({ id: 'DEP', from: WEST });
    const over = toy({ id: 'A', crosses: Math.ceil(flying(dep)) + 60 });
    const band = (f: FlowFlight, name: string): FlowFlight => ({ ...f, matches: f.matches.map((m) => ({ ...m, streams: [name] })) });
    const plan = planReleases(READY('DEP'), [band(dep, 'band 1'), band(over, 'band 2')], flowContext([rule()]));
    expect(row(plan, 'DEP').release).toBe(T0 + RELEASE.leadSec);
  });

  test('takeoffs from one runway are spaced, with wake, and two named runways are not', () => {
    const rules = [rule(), rule({ id: 'r2' })];
    const heavy = toy({ id: 'A1', from: WEST, rules: ['r1'], cwt: 'B' });
    const light = toy({ id: 'B1', from: WEST, rules: ['r2'], cwt: 'F' });
    const state = READY('A1', 'B1');
    const gap = (s: FlowState): number => {
      const plan = planReleases(s, [heavy, light], flowContext(rules));
      return (row(plan, 'B1').release ?? 0) - (row(plan, 'A1').release ?? 0);
    };
    expect(gap(state)).toBe(120);
    expect(gap(setRelease(setRelease(state, 'A1', { runway: '9' }), 'B1', { runway: '27' }))).toBe(0);
  });
});

describe('who goes first', () => {
  const [a, b, c] = [toy({ id: 'A1', from: WEST }), toy({ id: 'B1', from: WEST }), toy({ id: 'C1', from: WEST })];
  const ctx = flowContext([rule()]);

  test('flights nobody has called ready hold nothing', () => {
    const plan = planReleases(READY('C1'), [a, b, c], ctx);
    expect(row(plan, 'C1')).toMatchObject({ stage: 'ready', release: T0 + RELEASE.leadSec });
    expect(row(plan, 'A1')).toMatchObject({ stage: 'notReady', release: row(plan, 'B1').release });
  });
  test('earliest crossing first, unless a controller says otherwise', () => {
    const state = READY('A1', 'B1', 'C1');
    expect(planReleases(state, [a, b, c], ctx).departures.map((r) => r.id)).toEqual(['A1', 'B1', 'C1']);
    expect(planReleases(setRelease(state, 'C1', { first: true }), [a, b, c], ctx).departures.map((r) => r.id)).toEqual(['C1', 'A1', 'B1']);
  });
  test('an exempt flight is never delayed, and others go round it', () => {
    const free = { ...a, matches: a.matches.map((m) => ({ ...m, exempt: true })) };
    const over = toy({ id: 'OV', crosses: Math.ceil(flying(a)) + 100 });
    const plan = planReleases(READY('A1', 'B1'), [free, b, over], ctx);
    expect(row(plan, 'A1')).toMatchObject({ stage: 'exempt', release: T0 + RELEASE.leadSec });
    expect(crossing(plan, 'B1')).toBeGreaterThanOrEqual(Math.ceil(flying(a)) + 260);
  });
  test('the order the feed lists flights in does not matter', () => {
    const state = READY('A1', 'B1', 'C1');
    expect(planReleases(state, [c, a, b], ctx)).toEqual(planReleases(state, [a, b, c], ctx));
  });
});

describe('issued releases', () => {
  const window = { earlySec: 60, lateSec: 60 };
  const ctx = (now = T0): FlowContext => flowContext([rule({ extraSec: 20 })], now, { window });
  const dep = toy({ id: 'DEP', from: WEST });
  const at = Math.ceil(flying(dep));
  const start = (flights: FlowFlight[]): { state: FlowState; release: number } => {
    const plan = planReleases(READY('DEP'), flights, ctx());
    const r = row(plan, 'DEP');
    return { state: issue(READY('DEP'), r, r.release ?? 0, window, T0), release: r.release ?? 0 };
  };

  test('the time never moves by itself, and holds while the spacing does', () => {
    const { state, release } = start([toy({ id: 'A', crosses: at - 200 }), dep]);
    const plan = planReleases(state, [toy({ id: 'A', crosses: at - 190 }), dep], ctx());
    expect(row(plan, 'DEP')).toMatchObject({ stage: 'issued', release, holds: 'yes', problems: [] });
  });

  test('an overflight that speeds up after the release first narrows the window, then breaks it', () => {
    const follower = at + 60 + 160 + 60 + 20 + 10;
    const { state, release } = start([toy({ id: 'B', crosses: follower }), dep]);
    expect(release).toBe(T0 + 60);
    const now = (earlier: number): DepartureRow => row(planReleases(state, [toy({ id: 'B', crosses: follower - earlier }), dep], ctx()), 'DEP');
    expect(now(25).holds).toBe('yes');
    // 1 minute is 7.5 nm at 450 kt. A change of under 2 minutes is enough to break it.
    expect(now(60)).toMatchObject({ holds: 'tight', release });
    expect((now(60).safe?.[1] ?? 0) - release).toBe(30);
    const broken = now(100);
    expect(broken).toMatchObject({ holds: 'broken', release, safe: null });
    expect(broken.problems[0]).toContain('Too close ahead of B');
    expect(broken.offer).toBeGreaterThan(release + 100);
  });

  test('small changes count: 30 s is enough to break a time that only just fits', () => {
    const { state } = start([toy({ id: 'A', crosses: at - 60 }), dep]);
    const moved = planReleases(state, [toy({ id: 'A', crosses: at - 60 + 90 }), dep], ctx());
    expect(row(moved, 'DEP').holds).toBe('broken');
  });

  test('a missed release frees the slot, and no other issued time moves', () => {
    const next = toy({ id: 'NEXT', from: WEST });
    const third = toy({ id: 'OTHER', from: WEST });
    let state = READY('DEP', 'NEXT', 'OTHER');
    for (const id of ['DEP', 'NEXT']) {
      const r = row(planReleases(state, [dep, next, third], ctx()), id);
      state = issue(state, r, r.release ?? 0, window, T0);
    }
    const [mine, theirs] = [state.issued.DEP?.at ?? 0, state.issued.NEXT?.at ?? 0];
    const still = trackReleases(state, [dep, next, third], mine + 60 + RELEASE.graceSec);
    expect(still.issued.DEP).toBeDefined();
    const now = mine + 60 + RELEASE.graceSec + 1;
    const after = trackReleases(state, [dep, next, third], now);
    expect(after.issued.DEP).toBeUndefined();
    expect(after.issued.NEXT?.at).toBe(theirs);
    const plan = planReleases(after, [dep, next, third], ctx(now));
    expect(row(plan, 'NEXT').release).toBe(theirs);
    expect(row(plan, 'DEP')).toMatchObject({ stage: 'notReady', missedAt: mine });
    expect(row(plan, 'DEP').release).toBeGreaterThan(now);
  });

  test('a slot that opens up is offered to an issued flight that can use it, and only offered', () => {
    const over = toy({ id: 'A', crosses: at + 100 });
    const { state, release } = start([over, dep]);
    expect(release).toBeGreaterThan(T0 + 300);
    const plan = planReleases(state, [dep], ctx());
    expect(row(plan, 'DEP')).toMatchObject({ release, holds: 'yes', offer: T0 + RELEASE.leadSec });
  });

  test('a pilot who disconnects and comes back keeps the release', () => {
    const { state, release } = start([dep]);
    const back = { ...dep, id: 'DEP-new' };
    const after = trackReleases(state, [{ ...dep, lost: true }, back], T0 + 30);
    expect(after.issued['DEP-new']?.at).toBe(release);
    expect(after.issued.DEP).toBeUndefined();
  });

  test('after takeoff the live time is used, and a late one shows what the next must lose', () => {
    const { state } = start([dep]);
    const flown = { ...toy({ id: 'DEP', crosses: at + 200 }), departure: 'KWWW', slowestAt: null };
    const tracked = trackReleases(state, [flown], T0 + 200);
    expect(tracked.issued.DEP?.tookOffAt).toBe(T0 + 200);
    const behind = { ...toy({ id: 'B', crosses: at + 300 }), slowestAt: T0 + at + 600 };
    const plan = planReleases(tracked, [flown, behind], ctx(T0 + 200));
    expect(plan.departures).toEqual([]);
    expect(plan.airborne.map((r) => r.id)).toEqual(['DEP', 'B']);
    expect(plan.tooClose[0]).toMatchObject({ lead: { id: 'DEP' }, trail: { id: 'B' }, loseSec: 60 });
    expect(plan.tooClose[0]?.slowTo?.toKt).toBeLessThan(plan.tooClose[0]?.slowTo?.fromKt ?? 0);
  });

  test('taking a release back leaves the flight ready', () => {
    const { state } = start([dep]);
    expect(row(planReleases(cancelRelease(state, 'DEP'), [dep], ctx()), 'DEP').stage).toBe('ready');
  });
});

describe('airborne flights', () => {
  test('two that are already too close are reported, not hidden', () => {
    const plan = planReleases(emptyFlowState(), [toy({ id: 'A', crosses: 3000 }), toy({ id: 'B', crosses: 3100 })], flowContext([rule()]));
    expect(plan.tooClose).toHaveLength(1);
    expect(plan.tooClose[0]).toMatchObject({ loseSec: 60, slowTo: null, sec: 100 });
    expect(plan.tooClose[0]?.nm).toBeCloseTo(12.5, 1);
  });

  test('a controller can give one a time, and departures then use it', () => {
    const flights = [toy({ id: 'A', crosses: 3000 }), toy({ id: 'B', crosses: 3100 })];
    const ctx = flowContext([rule()]);
    const at = airborneTime(emptyFlowState(), flights, ctx, 'B', 'r1');
    expect((at ?? 0) - T0).toBeGreaterThanOrEqual(3160);
    expect((at ?? 0) - T0).toBeLessThanOrEqual(3170);
    const state = setRelease(emptyFlowState(), 'B', { sta: { rule: 'r1', at: at ?? 0 } });
    expect(planReleases(state, flights, ctx).tooClose).toEqual([]);
  });
});
