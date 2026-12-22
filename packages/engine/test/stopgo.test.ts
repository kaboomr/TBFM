import { describe, expect, test } from 'vitest';
import { checkFlows, emptyFlowState, fitsFor, gapBands, issue, ladderAt, planReleases, setRelease, stopAndGo, tryMove, type FlowFlight, type FlowState, type Range } from '../src/index.ts';
import { flowContext, real, rule, T0, toy, WEST } from '../../../tools/sim/flows.ts';

const window = { earlySec: 60, lateSec: 60 };

describe('a plain case worked by hand', () => {
  // 450 kt all the way, so 20 nm is 160 s. Then 60 s for the window. No extra spacing.
  const dep = toy({ id: 'D', from: WEST });
  const travel = dep.path(0).time[dep.path(0).names.indexOf('FIX')] ?? 0;
  const ctx = flowContext([rule()], T0, { window });
  test('stops 220 s before and after the time that would meet the overflight', () => {
    const { stops, line } = stopAndGo(emptyFlowState(), [dep, toy({ id: 'O', crosses: 5400 })], ctx, 'r1', 'KWWW');
    const meet = T0 + 5400 - travel;
    expect(stops).toHaveLength(1);
    expect(Math.abs((stops[0]?.from ?? 0) - (meet - 220))).toBeLessThanOrEqual(2);
    expect(Math.abs((stops[0]?.to ?? 0) - (meet + 220))).toBeLessThanOrEqual(2);
    expect(stops[0]?.because).toMatchObject([{ id: 'O', callsign: 'O' }]);
    expect(line.map((d) => d.id)).toEqual(['D']);
  });
  test('two overflights with no usable gap make one stop, and two far apart make two', () => {
    const stops = (second: number): number => stopAndGo(emptyFlowState(), [dep, toy({ id: 'O', crosses: 5400 }), toy({ id: 'P', crosses: second })], ctx, 'r1', 'KWWW').stops.length;
    expect(stops(5700)).toBe(1);
    expect(stops(6300)).toBe(2);
  });
  test('no overflight, no stop', () => {
    expect(stopAndGo(emptyFlowState(), [dep], ctx, 'r1', 'KWWW').stops).toEqual([]);
  });
  test('an issued release from another airport also makes a stop, but one from here does not', () => {
    const other: FlowFlight = { ...dep, id: 'X', callsign: 'X', departure: 'KELS' };
    const mate: FlowFlight = { ...dep, id: 'M', callsign: 'M' };
    const given = (f: FlowFlight): FlowState => {
      const row = planReleases(setRelease(emptyFlowState(), f.id, { readyAt: T0 + 1800 }), [f], ctx).departures[0];
      if (!row) throw new Error('no row');
      return issue(emptyFlowState(), row, row.release ?? 0, window, T0);
    };
    expect(stopAndGo(given(other), [dep, other], ctx, 'r1', 'KWWW').stops).toHaveLength(1);
    expect(stopAndGo(given(mate), [dep, mate], ctx, 'r1', 'KWWW').stops).toEqual([]);
  });
});

describe('30 departures from KATL to KORD over GLAZR, with 3 overflights on Q118', () => {
  const R = rule({ destinations: ['KORD'], centers: ['ZTL'], place: { kind: 'fix', fix: 'GLAZR' }, extraSec: 20, pastNm: 50 });
  const known = (f: FlowFlight | null): FlowFlight => {
    if (!f) throw new Error('not flying');
    return f;
  };
  const fleet = (types: string[]): FlowFlight[] => Array.from({ length: 30 }, (_, i) => known(real({
    id: `D${String(i).padStart(2, '0')}`, type: types[i % types.length] ?? 'B738', departure: 'KATL', arrival: 'KORD', route: 'VARNM2 GLAZR Q118 BONNT VEECK5',
  }, [R], T0)));
  const overs = [1700, 900, 500].map((ago, i) => known(real({ id: `O${i + 1}`, type: 'B738', departure: 'KMCO', arrival: 'KORD', route: 'JINOS Q118 BONNT VEECK5', tookOff: T0 - ago }, [R], T0)));
  const ctx = flowContext([R], T0, { window, taxiMin: { default: 10 } });
  const mixed = [...fleet(['B738', 'A321', 'B739', 'CRJ9']), ...overs];
  const plan = stopAndGo(emptyFlowState(), mixed, ctx, 'r1', 'KATL');

  test('every flight is matched, and each overflight is in a stop', () => {
    expect(mixed.every((f) => f.matches.length === 1)).toBe(true);
    expect(plan.stops.flatMap((s) => s.because.map((b) => b.id)).sort()).toEqual(['O1', 'O2', 'O3']);
  });
  test('all 30 get a time, one after another, and the separate check finds nothing wrong', () => {
    expect(plan.line).toHaveLength(30);
    expect(new Set(plan.line.map((d) => d.release)).size).toBe(30);
    let state = emptyFlowState();
    for (const d of plan.line) state = issue(state, d, d.release ?? 0, window, T0);
    expect(checkFlows(planReleases(state, mixed, ctx), state, mixed, ctx)).toEqual([]);
  });
  test('the stops are the widest that any one of them needs alone', () => {
    const alone = mixed.filter((f) => !f.airborne).slice(0, 4).map((f) => stopAndGo(emptyFlowState(), [f, ...overs], ctx, 'r1', 'KATL').stops);
    expect(plan.stops[0]?.from).toBe(Math.min(...alone.map((x) => x[0]?.from ?? 0)));
    expect(plan.stops[0]?.to).toBe(Math.max(...alone.map((x) => x[0]?.to ?? 0)));
  });
  test('departures use the gaps before and between the stops, not only the time after them', () => {
    const [first] = plan.stops;
    expect(plan.line.filter((d) => (d.release ?? 0) <= (first?.from ?? 0)).length).toBeGreaterThan(0);
    expect(plan.everySec).toBeGreaterThan(160 + 20 + 120);
  });
  test('with one type, the last time before a stop and the first after it work, and one second inside does not', () => {
    const all = [...fleet(['B738']), ...overs];
    const { stops, line } = stopAndGo(emptyFlowState(), all, ctx, 'r1', 'KATL');
    expect(stops.length).toBeGreaterThan(1);
    for (const s of stops) {
      expect(line.filter((d) => (d.release ?? 0) > s.from && (d.release ?? 0) < s.to)).toEqual([]);
      for (const at of [s.from, s.to]) if (at > T0 + 600) expect(tryMove(emptyFlowState(), all, ctx, 'D05', at).exact).toBe(true);
      for (const at of [s.from + 1, s.to - 1]) if (at > T0 + 600) expect(tryMove(emptyFlowState(), all, ctx, 'D05', at).exact).toBe(false);
    }
  });
  test('whoever is ready goes ahead of those who are not, and planning the line holds nothing', () => {
    const state = setRelease(emptyFlowState(), 'D20', { readyAt: T0 });
    const { line } = stopAndGo(state, mixed, ctx, 'r1', 'KATL');
    expect(line[0]?.id).toBe('D20');
    expect(line.filter((d) => d.stage === 'notReady')).toHaveLength(29);
    const parked = planReleases(state, mixed, ctx).departures.filter((d) => d.stage === 'notReady' && d.openings.length > 0);
    expect(new Set(parked.map((d) => d.release)).size).toBeLessThan(6);
  });
});

describe('where a flight can go on the ladder', () => {
  // 160 s for 20 nm. With 1 minute each way, two departures need 280 s between them. With 30 s, 220 s.
  const at = (id: string): FlowFlight => ({ ...toy({ id, from: WEST }) });
  const flights = ['A', 'B', 'C', 'D'].map(at);
  const ctx = flowContext([rule()], T0, { window, taxiMin: { default: 10 } });
  const tight = { earlySec: 30, lateSec: 30 };
  const released = (times: Record<string, number>): FlowState => Object.entries(times).reduce((state, [id, t]) => {
    const row = planReleases(state, flights, ctx).departures.find((d) => d.id === id);
    if (!row) throw new Error('no row');
    return issue(state, row, T0 + t, window, T0);
  }, emptyFlowState());
  const near = (found: Range[] | undefined, wanted: Range[]): void => {
    expect(found).toHaveLength(wanted.length);
    found?.forEach(([a, b], i) => {
      expect(Math.abs(a - T0 - (wanted[i]?.[0] ?? 0))).toBeLessThanOrEqual(2);
      if (wanted[i]?.[1] === Infinity) expect(b).toBe(Infinity);
      else expect(Math.abs(b - T0 - (wanted[i]?.[1] ?? 0))).toBeLessThanOrEqual(2);
    });
  };

  test('gaps before, between and after the released flights are all found, from now on and not from the taxi guess', () => {
    near(fitsFor(released({ A: 900, B: 2700 }), flights, ctx, 'C', [window])[0]?.ranges, [[60, 620], [1180, 2420], [2980, Infinity]]);
  });
  test('a released flight can move to an earlier gap, a later one, or a little within its own', () => {
    near(fitsFor(released({ A: 900, B: 2700 }), flights, ctx, 'B', [window])[0]?.ranges, [[60, 620], [1180, Infinity]]);
  });
  test('having been moved once does not hide the earlier gaps', () => {
    const state = setRelease(released({ A: 900 }), 'C', { notBefore: T0 + 3600, first: true });
    near(fitsFor(state, flights, ctx, 'C', [window])[0]?.ranges, [[60, 620], [1180, Infinity]]);
  });
  test('a flight that only holds a slot does not close a gap, because it can move', () => {
    const state = setRelease(released({ A: 900 }), 'D', { readyAt: T0 });
    expect(fitsFor(state, flights, ctx, 'C', [window])).toEqual(fitsFor(released({ A: 900 }), flights, ctx, 'C', [window]));
  });
  test('a gap too small for the usual window opens with a tighter one', () => {
    // 500 s apart: 560 s are needed with 1 minute each way, 500 s with 30 s for the new one (160 + 60 + 30 each side).
    const state = released({ A: 900, B: 900 + 510 });
    const [usual, less] = fitsFor(state, flights, ctx, 'C', [window, tight]);
    near(usual?.ranges, [[60, 620], [1690, Infinity]]);
    near(less?.ranges, [[60, 650], [1150, 1160], [1660, Infinity]]);
  });
  test('any time shown can be released, sooner than taxi too, and the separate check agrees', () => {
    const state = released({ A: 900, B: 1410 });
    for (const w of [window, tight]) {
      const own = { ...ctx, window: w };
      for (const [low, high] of fitsFor(state, flights, ctx, 'C', [w])[0]?.ranges ?? []) {
        for (const t of [low, Math.min(high, low + 5000)]) {
          const trial = tryMove(state, flights, own, 'C', t, true);
          expect(trial.exact).toBe(true);
          if (!trial.row) throw new Error('no row');
          const next = issue(state, trial.row, t, w, T0);
          const plan = planReleases(next, flights, ctx);
          expect(checkFlows(plan, next, flights, ctx)).toEqual([]);
          expect(plan.departures.filter((d) => d.stage === 'issued').map((d) => d.holds)).toEqual(['yes', 'yes', 'yes']);
        }
        if (low > T0 + 60) expect(tryMove(state, flights, own, 'C', low - 3, true).exact).toBe(false);
      }
    }
  });
  test('nothing for a flight in the air or one that is not there', () => {
    expect(fitsFor(emptyFlowState(), [toy({ id: 'O', crosses: 900 })], ctx, 'O', [window])).toEqual([]);
    expect(fitsFor(emptyFlowState(), flights, ctx, 'Z', [window])).toEqual([]);
  });
});

describe('the ladder by wheels-up time', () => {
  const dep = toy({ id: 'D', from: WEST });
  const far: FlowFlight = { ...toy({ id: 'E', from: WEST }), departure: 'KELS' };
  const over = toy({ id: 'O', crosses: 5400 });
  const ctx = flowContext([rule()], T0, { window });
  const travel = dep.path(0).time[dep.path(0).names.indexOf('FIX')] ?? 0;
  const row = planReleases(emptyFlowState(), [dep], ctx).departures[0];
  if (!row) throw new Error('no row');
  test('a departure is at its release, not at its time over the place', () => {
    const state = issue(emptyFlowState(), row, T0 + 1200, window, T0);
    const { flights } = ladderAt(planReleases(state, [dep, over], ctx), rule(), window, 'KWWW', travel);
    expect(flights.map((f) => [f.id, f.own])).toEqual([['D', true], ['O', false]]);
    expect(flights[0]?.wheelsUp).toBe(T0 + 1200);
    expect(flights[0]?.at).toBeCloseTo(T0 + 1200 + travel, 6);
  });
  test('an overflight is in the middle of the stop it causes, where a takeoff would meet it', () => {
    const { flights } = ladderAt(planReleases(emptyFlowState(), [over], ctx), rule(), window, 'KWWW', travel);
    const [stop] = stopAndGo(emptyFlowState(), [dep, over], ctx, 'r1', 'KWWW').stops;
    expect(flights[0]?.wheelsUp).toBeCloseTo(T0 + 5400 - travel, 6);
    expect(Math.abs((flights[0]?.wheelsUp ?? 0) - ((stop?.from ?? 0) + (stop?.to ?? 0)) / 2)).toBeLessThanOrEqual(1);
  });
  test('a release from another airport is placed like an overflight', () => {
    const state = issue(emptyFlowState(), { ...row, id: 'E', callsign: 'E' }, T0 + 1200, window, T0);
    const { flights } = ladderAt(planReleases(state, [far], ctx), rule(), window, 'KWWW', travel - 300);
    expect(flights).toMatchObject([{ id: 'E', own: false }]);
    expect(flights[0]?.wheelsUp).toBeCloseTo(T0 + 1500, 6);
  });
  test('pairs run between the same two places on the ladder', () => {
    const state = issue(emptyFlowState(), row, T0 + 1200, window, T0);
    const { pairs } = ladderAt(planReleases(state, [dep, over], ctx), rule(), window, 'KWWW', travel);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({ from: T0 + 1200, lead: { id: 'D' }, trail: { id: 'O' } });
    expect(pairs[0]?.to).toBeCloseTo(T0 + 5400 - travel, 6);
  });
});

describe('the gaps drawn on the ladder', () => {
  const faa = { earlySec: 120, lateSec: 60 };
  const half = { earlySec: 30, lateSec: 30 };
  const beside = {};
  test('all of it is for the usual window if nothing is in the way, however many smaller ones there are', () => {
    const f = toy({ id: 'D', from: WEST });
    const fits = fitsFor(emptyFlowState(), [f], flowContext([rule()], T0, { window: faa }), 'D', [faa, window, half]);
    expect(gapBands(fits)).toEqual([{ window: faa, tight: false, from: T0 + 60, to: Infinity }]);
  });
  test('smaller windows only get the edges, and none overlap', () => {
    const bands = gapBands([{ window: faa, ranges: [[300, 400]], beside }, { window, ranges: [[250, 420]], beside }, { window: half, ranges: [[200, 450], [600, 610]], beside }]);
    expect(bands.map((b) => [b.from, b.to, b.tight, b.window.earlySec])).toEqual([
      [200, 250, true, 30], [250, 300, true, 60], [300, 400, false, 120], [400, 420, true, 60], [420, 450, true, 30], [600, 610, true, 30],
    ]);
  });
});
