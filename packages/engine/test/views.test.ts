import { describe, expect, test } from 'vitest';
import {
  absorbOf, buildNetwork, check, checkFlows, emptyFlowState, issue, loadBins, planReleases, setRelease, spread, streamAt, tryMove, tuned, whyChain,
  type FlowFlight, type FlowState, type Settings, type Slot,
} from '../src/index.ts';
import { EAST, flowContext, NAV, rule, T0, toy, WEST } from '../../../tools/sim/flows.ts';
import { context, first, KATL, KDFW, random, rush } from '../../../tools/sim/traffic.ts';

const READY = (...ids: string[]): FlowState => ({ ...emptyFlowState(), controls: Object.fromEntries(ids.map((id) => [id, { readyAt: T0 }])) });

describe('labels that do not overlap', () => {
  test('far apart: nothing moves', () => expect(spread([0, 50, 100], 20)).toEqual([0, 50, 100]));
  test('two on the same spot move by the same amount', () => expect(spread([100, 100], 20)).toEqual([90, 110]));
  test('a pushed group pushes the next one', () => expect(spread([10, 10, 25], 20)).toEqual([-5, 15, 35]));
  test('labels stay inside the limits, and run over at the top if there is no room', () => {
    expect(spread([0, 0, 0], 20, 5, 100)).toEqual([5, 25, 45]);
    expect(spread([95, 95, 95], 20, 5, 100)).toEqual([60, 80, 100]);
    expect(spread([50, 50, 50], 20, 0, 30)).toEqual([0, 20, 40]);
  });
  test('5,000 random lists: apart, in order, and no single label can move closer to its place', () => {
    const r = random(7);
    for (let n = 0; n < 5000; n++) {
      const at = Array.from({ length: 1 + Math.floor(r() * 12) }, () => r() * 200).sort((a, b) => a - b);
      const out = spread(at, 15);
      out.forEach((y, i) => { if (i > 0) expect(y - (out[i - 1] ?? 0)).toBeGreaterThanOrEqual(15 - 1e-9); });
      // Labels that touch move as one block, whose shifts cancel out.
      expect(out.reduce((s, y, i) => s + y - (at[i] ?? 0), 0)).toBeCloseTo(0, 6);
    }
  });
});

describe('spacing and freeze settings', () => {
  test('wider spacing is used by the schedule and by the independent check', () => {
    const flights = rush(KATL, random(3), 35, 2400, context(KATL).settings);
    const plain = context(KATL);
    const airport = tuned(KATL, { fixNm: 12, runwayNm: 5, staMin: 30 });
    const wide = { ...plain, airport, network: buildNetwork(airport, NAV) };
    const s = first(flights, wide);
    expect(check(s, flights, wide).schedule).toEqual([]);
    expect(check(first(flights, plain), flights, wide).schedule.length).toBeGreaterThan(0);
    const last = (x: { slots: Slot[] }): number => x.slots.at(-1)?.stops.at(-1)?.sta ?? 0;
    expect(last(s)).toBeGreaterThan(last(first(flights, plain)));
    expect(s.slots.filter((x) => x.state === 'frozen').length).toBeGreaterThanOrEqual(first(flights, plain).slots.filter((x) => x.state === 'frozen').length);
  });
  test('a changed value is marked as set by the controller, the rest keep their source', () => {
    const t = tuned(KDFW, { fixNm: 7 });
    expect(t.spacing.fixNm).toEqual({ value: 7, label: 'ASSUMPTION', source: 'Set by the controller' });
    expect(t.spacing.runwayNm).toBe(KDFW.spacing.runwayNm);
    expect(tuned(KDFW, { fixNm: KDFW.spacing.fixNm.value }).spacing.fixNm).toBe(KDFW.spacing.fixNm);
  });
});

describe('load graph', () => {
  const start = Math.ceil(T0 / 900) * 900;
  const at = (min: number): number => start + min * 60;
  const settings = (over: Partial<Settings> = {}): Settings => ({ landings: [{ id: KDFW.landings[0]?.id ?? '', rate: 60, from: null }], blocked: [], extraSec: 0, ...over });

  test('counts demand, schedule and flights left waiting', () => {
    const bins = loadBins([{ eta: at(1), sta: at(2) }, { eta: at(14), sta: at(16) }, { eta: at(14), sta: at(31) }, { eta: at(20), sta: null }], KDFW, settings(), start, 3);
    expect(bins.map((b) => [b.expected, b.scheduled, b.waiting, b.capacity])).toEqual([[3, 1, 2, 15], [1, 1, 1, 15], [0, 1, 0, 15]]);
  });
  test('the first bin only has the capacity still ahead, and keeps a flight that is late', () => {
    const [bin] = loadBins([{ eta: at(9), sta: at(4) }], KDFW, settings(), at(10), 1);
    expect(bin).toMatchObject({ expected: 1, scheduled: 1, capacity: 5 });
  });
  test('closing every runway for 5 minutes takes 5 landings away, closing one does not', () => {
    const blocked = [{ point: '*', from: at(15), to: at(20) }];
    expect(loadBins([], KDFW, settings({ blocked }), start, 2).map((b) => b.capacity)).toEqual([15, 10]);
    expect(loadBins([], KDFW, settings({ blocked: [{ point: `RWY ${KDFW.landings[0]?.runways[0]}`, from: at(15), to: at(20) }] }), start, 2).map((b) => b.capacity)).toEqual([15, 15]);
  });
  test('a change of direction stops landings for the gap, then uses the new rate', () => {
    const other = KDFW.landings.find((l) => l.flow !== KDFW.landings[0]?.flow);
    const landings = [...settings().landings, { id: other?.id ?? '', rate: 40, from: at(15) }];
    const [a, b, c] = loadBins([], KDFW, settings({ landings }), start, 3);
    expect([a?.capacity, c?.capacity]).toEqual([15, 10]);
    expect(b?.capacity).toBeCloseTo((40 * (15 - KDFW.flowChangeGapMin.value)) / 60, 0);
  });
});

describe('why a flight has its time', () => {
  test('follows the leaders to a flight that is not waiting for anyone', () => {
    const ctx = context(KATL);
    const flights = rush(KATL, random(11), 45, 1800, ctx.settings);
    const s = first(flights, ctx);
    for (const slot of s.slots) {
      const chain = whyChain(s, slot.id);
      expect(chain[0]?.callsign).toBe(slot.callsign);
      chain.forEach((link, i) => {
        if (chain[i + 1]) expect(link.leader).toBe(chain[i + 1]?.callsign);
        const delayed = (s.slots.find((x) => x.id === link.id)?.stops ?? []).some((x) => x.sta - x.eta > 1);
        if (!delayed) expect(link.why).toBeNull();
      });
    }
    expect(s.slots.some((x) => whyChain(s, x.id).length > 2)).toBe(true);
  });
  test('the way to lose the delay follows its size', () => {
    const slot = (delay: number, speedSec: number, toGo = 3600): Slot => ({ speedSec, stops: [{ eta: T0 + toGo, sta: T0 + toGo + delay }] }) as unknown as Slot;
    expect([slot(5, 60), slot(60, 60), slot(61, 60), slot(241, 60), slot(200, 300, 100)].map((s) => absorbOf(s, T0))).toEqual(['none', 'speed', 'vectors', 'hold', 'hold']);
  });
});

describe('the stream at the place of a flow', () => {
  const window = { earlySec: 60, lateSec: 60 };
  test('lists required and predicted spacing for each pair, in order', () => {
    const flights = [toy({ id: 'A', crosses: 1000 }), toy({ id: 'B', crosses: 1200 }), toy({ id: 'C', crosses: 2400 }), toy({ id: 'D', from: WEST })];
    const { flights: list, pairs } = streamAt(planReleases(emptyFlowState(), flights, flowContext([rule()])), rule(), window);
    expect(list.map((f) => [f.id, f.held])).toContainEqual(['D', false]);
    expect(pairs.map((p) => `${p.lead.id}${p.trail.id}`)).toEqual(['AB', 'BC']);
    expect(pairs[0]).toMatchObject({ needNm: 20, sec: 200, needSec: 160, spareSec: 40, room: 0 });
    expect(pairs[0]?.nm).toBeCloseTo(25, 0);
    expect(pairs[0]?.nowNm).toBeCloseTo(25, 0);
    // 1,200 s: 160 to the last one, and 160 + 120 for each new departure and its window.
    expect(pairs[1]?.room).toBe(3);
  });
  test('spacing now is only shown when one flight follows the other', () => {
    const east = { ...toy({ id: 'E', from: EAST }), airborne: true };
    const joining: FlowFlight = { ...east, path: () => east.path(T0 - 60) };
    const { pairs } = streamAt(planReleases(emptyFlowState(), [toy({ id: 'A', crosses: 3000 }), joining], flowContext([rule()])), rule(), window);
    expect(pairs.map((p) => p.lead.id)).toEqual(['E']);
    expect(pairs[0]?.nowNm).toBeNull();
  });
  test('the room shown is really there: that many departures fit', () => {
    const deps = ['D1', 'D2', 'D3', 'D4'].map((id) => toy({ id, from: WEST }));
    const flights = [toy({ id: 'B', crosses: 1800 }), toy({ id: 'C', crosses: 3000 }), ...deps];
    const ctx = flowContext([rule()], T0, { window });
    const plan = planReleases(READY('D1', 'D2', 'D3', 'D4'), flights, ctx);
    const empty = streamAt(planReleases(emptyFlowState(), flights, ctx), rule(), window).pairs[0]?.room ?? 0;
    const inside = plan.departures.filter((d) => (d.crossings[0]?.at ?? 0) > T0 + 1800 && (d.crossings[0]?.at ?? 0) < T0 + 3000);
    expect(inside.length).toBe(empty);
  });
});

describe('moving a departure to another gap', () => {
  const ctx = flowContext([rule()]);
  const flying = (f: FlowFlight): number => (f.path(0).time[f.path(0).names.indexOf('FIX')] ?? 0);
  const dep = toy({ id: 'DEP', from: WEST });
  const first = Math.ceil(flying(dep)) + 500;

  test('an open gap is taken exactly', () => {
    const flights = [toy({ id: 'A', crosses: first }), toy({ id: 'B', crosses: first + 900 }), dep];
    const t = tryMove(READY('DEP'), flights, ctx, 'DEP', T0 + 950);
    expect(t).toMatchObject({ exact: true, problems: [], moved: [], row: { release: T0 + 950 } });
  });
  test('on top of an overflight: refused, with the reason and the next time that fits', () => {
    const flights = [toy({ id: 'A', crosses: first }), dep];
    const t = tryMove(READY('DEP'), flights, ctx, 'DEP', T0 + 500);
    expect(t.exact).toBe(false);
    expect(t.problems[0]).toMatch(/DEP cannot have .*20 nm behind A.*next time that fits is/);
    expect((t.row?.release ?? 0) - T0).toBeGreaterThanOrEqual(659);
  });
  test('before it can be ready: refused, and the reason says so', () => {
    const t = tryMove(setRelease(READY('DEP'), 'DEP', { taxiMin: 20 }), [dep], ctx, 'DEP', T0 + 300);
    expect(t.exact).toBe(false);
    expect(t.problems[0]).toMatch(/cannot take off before/);
  });
  test('names the flights that would move, and never moves an issued one', () => {
    const other = toy({ id: 'E', from: EAST });
    const flights = [dep, other];
    const d = planReleases(READY('DEP', 'E'), flights, ctx).departures.find((x) => x.id === 'DEP');
    if (!d) throw new Error('no DEP');
    // E would be over the place at the same time as DEP.
    const at = Math.round((d.release ?? 0) + flying(dep) - flying(other));
    const t = tryMove(READY('DEP', 'E'), flights, ctx, 'E', at);
    expect(t.exact).toBe(true);
    expect(t.moved.map((m) => m.callsign)).toEqual(['DEP']);
    const u = tryMove(issue(READY('DEP', 'E'), d, d.release ?? 0, ctx.window, T0), flights, ctx, 'E', at);
    expect(u.exact).toBe(false);
    expect(u.moved).toEqual([]);
  });
  test('500 random moves: whatever is asked for, the result keeps the spacing', () => {
    const r = random(99);
    for (let n = 0; n < 500; n++) {
      const flights = [
        ...Array.from({ length: 1 + Math.floor(r() * 5) }, (_, i) => toy({ id: `O${i}`, crosses: Math.round(r() * 5000), kt: 400 + Math.round(r() * 100) })),
        ...Array.from({ length: 1 + Math.floor(r() * 3) }, (_, i) => toy({ id: `D${i}`, from: r() < 0.5 ? WEST : EAST })),
      ];
      const c = flowContext([rule({ extraSec: Math.floor(r() * 30) })], T0, { window: { earlySec: 60, lateSec: 60 } });
      const wanted = T0 + Math.round(r() * 5000);
      const t = tryMove(READY('D0', 'D1', 'D2'), flights, c, 'D0', wanted);
      const plan = planReleases(t.state, flights, c);
      expect(checkFlows(plan, t.state, flights, c), `case ${n}`).toEqual([]);
      expect(t.row?.release ?? Infinity, `case ${n}`).toBeGreaterThanOrEqual(wanted);
      expect(t.exact, `case ${n}`).toBe(t.problems.length === 0);
    }
  }, 60_000);
});
