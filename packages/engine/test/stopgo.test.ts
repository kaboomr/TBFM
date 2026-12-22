import { describe, expect, test } from 'vitest';
import { checkFlows, emptyFlowState, fitsFor, issue, ladderAt, planReleases, renamed, setRelease, stopAndGo, trackReleases, tryMove, type DepartureRow, type FlowFlight, type FlowState, type Range } from '../src/index.ts';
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
  test('a ladder for all airports has each release at its own takeoff time', () => {
    const near: FlowFlight = { ...far, path: (at) => { const m = dep.path(at); return { ...m, time: m.time.map((t, i) => (i === 0 ? t : t - 600)) }; } };
    const two = issue(issue(emptyFlowState(), row, T0 + 1200, window, T0), { ...row, id: 'E', callsign: 'E' }, T0 + 1500, window, T0);
    const { flights, pairs } = ladderAt(planReleases(two, [dep, near], ctx), rule(), window, null, travel);
    expect(flights.map((f) => [f.id, f.own, f.wheelsUp - T0])).toEqual([['D', true, 1200], ['E', true, 1500]]);
    // E takes off later but crosses first, so it is the one ahead.
    expect(pairs).toMatchObject([{ lead: { id: 'E' }, trail: { id: 'D' }, from: T0 + 1200, to: T0 + 1500 }]);
  });
  test('pairs run between the same two places on the ladder', () => {
    const state = issue(emptyFlowState(), row, T0 + 1200, window, T0);
    const { pairs } = ladderAt(planReleases(state, [dep, over], ctx), rule(), window, 'KWWW', travel);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({ from: T0 + 1200, lead: { id: 'D' }, trail: { id: 'O' } });
    expect(pairs[0]?.to).toBeCloseTo(T0 + 5400 - travel, 6);
  });
});

describe('releases outside the flow of the ladder', () => {
  const exact = { earlySec: 0, lateSec: 0 };
  // Same airport, but going somewhere this flow does not cover. The picked flight is an A319 (F).
  const mine = { ...toy({ id: 'MINE', from: WEST }), cwt: 'F' };
  const out = (id: string, cwt: string): FlowFlight => ({ ...toy({ id, from: WEST }), cwt, arrival: 'KXXX', matches: toy({ id, from: WEST }).matches.map((m) => ({ ...m, rule: 'r2' })) });
  const [b777, b757] = [out('B777', 'B'), out('B757', 'E')];
  const all = [mine, b777, b757];
  const both = flowContext([rule()], T0, { window: exact });
  const two = { ...both, rules: [...both.rules, rule({ id: 'r2' })] };
  const row = (id: string): DepartureRow => {
    const found = planReleases(emptyFlowState(), all, two).departures.find((d) => d.id === id);
    if (!found) throw new Error('no row');
    return found;
  };
  const state = issue(issue(emptyFlowState(), row('B777'), T0 + 1200, exact, T0), row('B757'), T0 + 1800, exact, T0);
  const breaks = (s: FlowState): number[][] => {
    const ranges = fitsFor(s, all, both, 'MINE', [exact])[0]?.ranges ?? [];
    return ranges.slice(1).map(([low], i) => [(ranges[i]?.[1] ?? 0) - T0, low - T0]);
  };

  test('they only keep the runway: 1 minute before, and 2 after a heavy or 1 after a 757', () => {
    expect(breaks(state)).toEqual([[1140, 1320], [1740, 1860]]);
  });
  test('the ladder shows them, so that the breaks are explained', () => {
    const { flights, others } = ladderAt(planReleases(state, [b777, b757], both), rule(), exact, 'KWWW', 1000);
    expect(flights).toEqual([]);
    expect(others.map((x) => [x.id, x.arrival, x.wheelsUp - T0])).toEqual([['B777', 'KXXX', 1200], ['B757', 'KXXX', 1800]]);
    expect(ladderAt(planReleases(state, all, both), rule(), exact, 'KEEE', 1000).others).toEqual([]);
  });
  test('on another runway they are not in the way', () => {
    const apart = { ...state, controls: { ...state.controls, MINE: { runway: '24L' }, B777: { runway: '25R' }, B757: { runway: '25R' } } };
    expect(breaks(apart)).toEqual([]);
  });
});

describe('the name of a flow', () => {
  const place = { kind: 'fix', fix: 'STOKD' } as const;
  test('follows the destination if it was only named after it', () => {
    expect(renamed(rule({ name: 'KDFW over BLH', destinations: ['KSFO'], place })).name).toBe('KSFO over STOKD');
    expect(renamed(rule({ name: 'KSFO over the bay', destinations: ['KSFO'], place })).name).toBe('KSFO over the bay');
    expect(renamed(rule({ name: 'Evening push', destinations: ['KSFO'], place })).name).toBe('Evening push');
  });
});

describe('no cushion: exactly the miles set', () => {
  const exact = { earlySec: 0, lateSec: 0 };
  const ctx = (now = T0): ReturnType<typeof flowContext> => ({ ...flowContext([rule()], now, { window: exact }), alertSec: 20 });
  const [a, b] = [toy({ id: 'A', from: WEST }), toy({ id: 'B', from: WEST })];
  const travel = a.path(0).time[a.path(0).names.indexOf('FIX')] ?? 0;
  const give = (state: FlowState, f: FlowFlight, all: FlowFlight[], at: number): FlowState => {
    const row = planReleases(state, all, ctx()).departures.find((d) => d.id === f.id);
    if (!row) throw new Error('no row');
    return issue(state, row, at, exact, T0);
  };
  test('20 miles at 450 kt is 160 s and no more, before and after', () => {
    const state = give(emptyFlowState(), a, [a, b], T0 + 900);
    const ranges = fitsFor(state, [a, b], ctx(), 'B', [exact])[0]?.ranges;
    // Rounded to whole seconds, on the safe side.
    expect(Math.abs((ranges?.[0]?.[1] ?? 0) - (T0 + 740))).toBeLessThanOrEqual(1);
    expect(Math.abs((ranges?.[1]?.[0] ?? 0) - (T0 + 1060))).toBeLessThanOrEqual(1);
    const both = give(state, b, [a, b], ranges?.[1]?.[0] ?? 0);
    const plan = planReleases(both, [a, b], ctx());
    const pair = ladderAt(plan, rule(), exact, 'KWWW', travel).pairs[0];
    expect(pair?.nm).toBeGreaterThanOrEqual(20);
    expect(pair?.nm).toBeLessThan(20.2);
    expect(plan.departures.map((d) => d.holds)).toEqual(['yes', 'yes']);
    expect(checkFlows(plan, both, [a, b], ctx())).toEqual([]);
  });
  test('a release is flagged once it is over 20 s short, and is still planned with nothing extra', () => {
    const meet = 5400;
    const over = (shift: number): FlowFlight => toy({ id: 'O', crosses: meet + shift });
    const at = T0 + meet - travel + 160;
    const state = give(emptyFlowState(), a, [a, over(0)], at);
    const seen = (shift: number): [string | undefined, number] => {
      const plan = planReleases(state, [a, over(shift)], ctx());
      return [plan.departures[0]?.holds, checkFlows(plan, state, [a, over(shift)], ctx()).length];
    };
    expect(seen(0)).toEqual(['yes', 0]);
    expect(seen(15)).toEqual(['yes', 0]);
    expect(seen(30)[0]).toBe('broken');
    expect(seen(30)[1]).toBeGreaterThan(0);
    expect(planReleases(state, [a, over(30)], ctx()).departures[0]?.problems[0]).toMatch(/Too close behind O: (29|30|31) s short/);
    expect(fitsFor(state, [a, over(15)], ctx(), 'A', [exact])[0]?.ranges.some(([low, high]) => low <= at && at <= high)).toBe(false);
  });
  test('a late pilot keeps the slot for 2 minutes after the release', () => {
    const state = give(emptyFlowState(), a, [a], T0 + 300);
    expect(trackReleases(state, [a], T0 + 420).issued.A).toBeDefined();
    expect(trackReleases(state, [a], T0 + 421).missed.A).toBe(T0 + 300);
  });
});
