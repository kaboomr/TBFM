import { describe, expect, test } from 'vitest';
import {
  check, checkFlows, distanceAt, emptyFlowState, issue, planReleases, schedule, setControl, sharedPath, speedAt, takeoffGap, timeAt,
  type FlowContext, type FlowFlight, type FlowPlan, type FlowRule, type FlowState, type Motion, type Sec, type SharedPath,
} from '../src/index.ts';
import {
  DEPARTURES, DFW_DEPARTURES, DFW_OVER, flowContext, landingOf, OVER, real, realPath, rule, secondsTo, T0, WAKE, type Real,
} from '../../../tools/sim/flows.ts';
import { context, first, KDFW, NONE, random, rush } from '../../../tools/sim/traffic.ts';

/** Random flows. Set FLOWS=5000 for a longer run. */
const FLOWS = Number(process.env.FLOWS ?? 250);
const TYPES = ['B738', 'A320', 'B738', 'E75L', 'CRJ9', 'B763', 'DH8D', 'C172', 'ZZZZ'];
const pick = <T,>(r: () => number, list: T[]): T => list[Math.floor(r() * list.length)] as T;

interface Scene {
  flights: FlowFlight[];
  reals: Real[];
  state: FlowState;
  ctx: FlowContext;
}

/** Overflights already in the air, spread over the next `overSec`, and departures ready at random times. */
function scene(r: () => number, use: { over: typeof OVER; departures: typeof DEPARTURES; rules: FlowRule[] }, flying: number, waiting: number, overSec: number, over: Partial<FlowContext> = {}): Scene {
  const [main] = use.rules;
  if (!main) throw new Error('No rule');
  const reals: Real[] = [];
  for (let i = 0; i < flying; i++) {
    const way = pick(r, use.over);
    const type = pick(r, TYPES.slice(0, 6));
    reals.push({ ...way, id: `OV${i}`, type, tookOff: Math.round(T0 + r() * overSec - secondsTo(way, type, main)) });
  }
  const state = emptyFlowState();
  for (let i = 0; i < waiting; i++) {
    const id = `DP${i}`;
    reals.push({ ...pick(r, use.departures), id, type: pick(r, TYPES) });
    state.controls[id] = { readyAt: Math.round(T0 + r() * 3000) };
  }
  const flights = reals.flatMap((x) => real(x, use.rules, T0) ?? []).filter((f) => f.airborne ? (f.path(T0).time[0] ?? 0) >= T0 && f.matches.length > 0 : true);
  return { flights, reals, state, ctx: flowContext(use.rules, T0, { window: { earlySec: pick(r, [0, 30, 60, 120]), lateSec: pick(r, [0, 30, 60]) }, ...over }) };
}

const texts = (p: FlowPlan, s: Scene): string[] => checkFlows(p, s.state, s.flights, s.ctx).map((x) => x.text);

const shares = new WeakMap<Motion, Map<string, SharedPath>>();
/**
 * A slow second opinion for one departure at one takeoff time, written out from PROMPT.md:
 * try the time, move the aircraft, and look at the place of the flow and what they share past it.
 */
function legal(me: FlowFlight, at: Sec, others: { f: FlowFlight; motion: Motion; early: number; late: number; takeoff: Sec | null }[], ctx: FlowContext, base: Motion, baseAt: Sec): boolean {
  const mine: Motion = { ...base, time: base.time.map((t) => t + at - baseAt) };
  return others.every(({ f, motion, early, late, takeoff }) => {
    if (takeoff !== null && f.departure === me.departure) {
      const [lead, trail] = takeoff <= at ? [f, me] : [me, f];
      if (Math.abs(at - takeoff) < takeoffGap(lead.cwt, trail.cwt, WAKE)) return false;
    }
    return ctx.rules.every((x) => {
      const [a, b] = [me.matches.find((m) => m.rule === x.id), f.matches.find((m) => m.rule === x.id)];
      if (!a || !b) return true;
      // Which places are shared does not depend on the time, so find them once.
      const known = shares.get(motion) ?? new Map<string, SharedPath>();
      shares.set(motion, known);
      const shared = known.get(me.id + x.id) ?? sharedPath(mine, motion, a.nm, b.nm, x.pastNm, [me.goal, f.goal]);
      known.set(me.id + x.id, shared);
      const inOrder = (leads: boolean): boolean => {
        const [L, T, i, j] = leads ? [mine, motion, 0, 1] as const : [motion, mine, 1, 0] as const;
        const [lead, trail] = leads ? [me, f] : [f, me];
        const wake = lead.cwt && trail.cwt ? (WAKE.directlyBehind[lead.cwt]?.[trail.cwt] ?? 0) : WAKE.unknownNm;
        const miles = Math.max(x.miles, wake);
        const spare = x.extraSec + (leads ? ctx.window.lateSec + early : late + ctx.window.earlySec);
        const { fix } = shared;
        const need = (p: readonly [number, number]): number => (3600 * miles) / Math.min(speedAt(L, p[i]), speedAt(T, p[j]));
        const gap = (p: readonly [number, number]): number => timeAt(T, p[j]) - timeAt(L, p[i]) - spare;
        const back = fix[j] >= miles ? timeAt(T, fix[j] - miles) - spare >= timeAt(L, fix[i]) - 1e-6 : timeAt(T, fix[j]) - spare >= timeAt(L, fix[i] + miles) - 1e-6;
        return gap(fix) >= need(fix) - 1e-6 && back
          && shared.after.every((p) => gap(p) >= need(fix) - 1e-6);
      };
      return inOrder(true) || inOrder(false);
    });
  });
}

const CLT = { over: OVER, departures: DEPARTURES, rules: [rule({ place: { kind: 'fix', fix: 'CNTLR' }, centers: ['ZTL'] })] };

describe('random flows on real routes', () => {
  test(`${FLOWS} plans pass the final check, with the miles at the place and every flight in them`, () => {
    let closer = 0;
    for (let seed = 1; seed <= FLOWS; seed++) {
      const r = random(seed);
      const place = { kind: 'fix' as const, fix: pick(r, ['CNTLR', 'KUPPP', 'JONZE']) };
      const rules = [rule({ place, miles: pick(r, [10, 15, 20, 30, 40]), pastNm: pick(r, [0, 0, 50, 100]), extraSec: pick(r, [0, 20]) })];
      if (r() < 0.3) rules.push(rule({ id: 'r2', place: { kind: 'fix', fix: 'CNTLR' }, miles: pick(r, [10, 25]), departures: ['KATL', 'KBHM'] }));
      const s = scene(r, { ...CLT, rules }, Math.floor(r() * 25), 1 + Math.floor(r() * 10), 1800 + r() * 6000);
      const plan = planReleases(s.state, s.flights, s.ctx);
      expect(texts(plan, s), `seed ${seed}`).toEqual([]);
      expect(plan.departures.length + plan.airborne.length, `seed ${seed}`).toBe(s.flights.filter((f) => f.matches.length > 0).length);
      for (const d of plan.departures) {
        for (const c of d.crossings) {
          const n = c.ahead;
          // Pairs that a release decides have the miles at the place, however close they are before it.
          if (n) expect(n.nm, `seed ${seed} ${d.id}`).toBeGreaterThan(n.needNm - 0.2);
          const [me, lead] = [s.flights.find((f) => f.id === d.id), s.flights.find((f) => f.id === n?.id)];
          const [a, b] = [me?.matches.find((m) => m.rule === c.rule), lead?.matches.find((m) => m.rule === c.rule)];
          if (!n || !me || !a || !b || !lead?.airborne || a.nm < 60 || b.nm < 60) continue;
          const [mine, theirs] = [me.path(d.release ?? 0), lead.path(s.ctx.now)];
          const then = timeAt(theirs, b.nm - 40);
          if ((mine.time[0] ?? 0) < then && b.nm - 40 > 0 && a.nm - 40 - distanceAt(mine, then) < n.needNm - 1) closer++;
        }
      }
    }
    // Some must really be closer on the way there, or this tests nothing.
    expect(closer).toBeGreaterThan(0);
  }, 120_000);

  test('each release is the earliest legal one, compared with trying every second', () => {
    let compared = 0;
    for (let seed = 1; seed <= Math.min(FLOWS, 60); seed++) {
      const r = random(seed + 10_000);
      const s = scene(r, { ...CLT, rules: [rule({ place: { kind: 'fix', fix: 'CNTLR' }, miles: pick(r, [10, 20, 30]), pastNm: pick(r, [0, 50]), extraSec: pick(r, [0, 20]) })] }, Math.floor(r() * 20), 1, 1800 + r() * 4000);
      const [me] = s.flights.filter((f) => !f.airborne);
      const [row] = planReleases(s.state, s.flights, s.ctx).departures;
      if (!me || !row) throw new Error('No departure');
      const others = s.flights.filter((f) => f.airborne).map((f) => ({ f, motion: f.path(T0), early: 0, late: 0, takeoff: null }));
      const base = me.path(row.earliest);
      let at = row.earliest;
      while (!legal(me, at, others, s.ctx, base, row.earliest)) at++;
      expect(row.release, `seed ${seed}`).toBe(at);
      if (at > row.earliest) compared++;
    }
    expect(compared).toBeGreaterThan(10);
  }, 120_000);

  test('two departure airports feeding one flow: never the same slot, and each release is as early as it can be', () => {
    for (let seed = 1; seed <= Math.min(FLOWS, 60); seed++) {
      const r = random(seed + 20_000);
      const two = DEPARTURES.filter((d) => d.departure === 'KATL' || d.departure === 'KBHM');
      const s = scene(r, { ...CLT, departures: two }, 0, 8, 3600);
      const plan = planReleases(s.state, s.flights, s.ctx);
      expect(texts(plan, s), `seed ${seed}`).toEqual([]);
      const times = plan.departures.map((d) => d.crossings[0]?.at ?? 0).sort((a, b) => a - b);
      for (let i = 1; i < times.length; i++) expect((times[i] ?? 0) - (times[i - 1] ?? 0)).toBeGreaterThan(120);
      // In the order they were placed, nobody could have gone a second sooner.
      const order = plan.departures.toSorted((a, b) => (a.crossings[0]?.earliest ?? 0) - (b.crossings[0]?.earliest ?? 0) || (a.id < b.id ? -1 : 1));
      const others: Parameters<typeof legal>[2] = [];
      for (const d of order) {
        const me = s.flights.find((f) => f.id === d.id);
        if (!me || d.release === null) throw new Error('No release');
        for (const early of [1, 2, 5, 30, 120]) {
          if (d.release - early >= d.earliest) expect(legal(me, d.release - early, others, s.ctx, me.path(d.earliest), d.earliest), `seed ${seed} ${d.id} ${early} s sooner`).toBe(false);
        }
        others.push({ f: me, motion: me.path(d.release), early: s.ctx.window.earlySec, late: s.ctx.window.lateSec, takeoff: d.release });
      }
    }
  }, 120_000);

  test('busy overflights with few gaps: departures wait for a real gap, and never squeeze in', () => {
    let used = 0;
    for (let seed = 1; seed <= Math.min(FLOWS, 60); seed++) {
      const r = random(seed + 30_000);
      const rules = [rule({ place: { kind: 'fix', fix: 'CNTLR' }, miles: 15 })];
      const reals: Real[] = [];
      const at: number[] = [];
      // One every 2 to 3 minutes, which is never enough for one more, and a hole now and then.
      for (let t = T0 + 600, i = 0; t < T0 + 4800; i++) {
        const way = pick(r, OVER.filter((o) => o.departure !== 'KMSY'));
        const type = pick(r, ['B738', 'A320']);
        const tookOff = Math.round(t - secondsTo(way, type, rules[0] as FlowRule));
        reals.push({ ...way, id: `OV${i}`, type, tookOff });
        at.push(t);
        t += r() < 0.12 ? 420 : 125 + r() * 60;
      }
      const state = emptyFlowState();
      for (let i = 0; i < 4; i++) {
        reals.push({ ...pick(r, DEPARTURES), id: `DP${i}`, type: 'B738' });
        state.controls[`DP${i}`] = { readyAt: T0 + i * 200 };
      }
      const s: Scene = { reals, state, flights: reals.flatMap((x) => real(x, rules, T0) ?? []), ctx: flowContext(rules, T0, { window: { earlySec: 30, lateSec: 30 } }) };
      const plan = planReleases(state, s.flights, s.ctx);
      expect(texts(plan, s), `seed ${seed}`).toEqual([]);
      for (const d of plan.departures) {
        const c = d.crossings[0]?.at ?? 0;
        const hole = at.findIndex((t, i) => t < c && (at[i + 1] ?? Infinity) > c);
        if (hole >= 0 && hole + 1 < at.length) {
          expect((at[hole + 1] ?? 0) - (at[hole] ?? 0), `seed ${seed} ${d.id}`).toBe(420);
          used++;
        }
      }
    }
    expect(used).toBeGreaterThan(20);
  }, 120_000);

  test('the same input always gives the same plan, whatever order flights are listed in', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const s = scene(random(seed), CLT, 15, 6, 4000);
      expect(planReleases(s.state, s.flights.toReversed(), s.ctx)).toEqual(planReleases(s.state, s.flights, s.ctx));
    }
  });
});

describe('a flight under a flow and arrival metering', () => {
  const flow = { over: DFW_OVER, departures: DFW_DEPARTURES, rules: [rule({ destinations: ['KDFW'], place: { kind: 'fix', fix: 'YUYUN' }, miles: 15 })] };

  test('takeoff, flow fix, meter fix and runway are all legal together', () => {
    let heldByArrivals = 0;
    for (let seed = 1; seed <= Math.min(FLOWS, 40); seed++) {
      const r = random(seed + 40_000);
      const use = context(KDFW, T0, { extraSec: 20 });
      const inbound = rush(KDFW, r, 60, 4 * 3600, use.settings);
      const before = first(inbound, use);
      expect(check(before, inbound, use).schedule).toEqual([]);
      const s = scene(r, flow, 8, 4, 5400, { arrivals: { KDFW: { schedule: before, context: use } } });
      s.flights = s.flights.map((f) => {
        const x = s.reals.find((q) => q.id === f.id) as Real;
        return f.airborne ? f : { ...f, landing: (takeoff: Sec) => landingOf(x, use, takeoff) };
      });
      const alone = planReleases(s.state, s.flights, { ...s.ctx, arrivals: {} });
      const plan = planReleases(s.state, s.flights, s.ctx);
      expect(texts(plan, s), `seed ${seed}`).toEqual([]);

      // Issue them all, give them to the arrival scheduler, and let its own checker decide.
      let state = s.state;
      let arrivals = before;
      const more = [...inbound];
      for (const d of plan.departures) {
        if (d.release === null || !d.landing) throw new Error(`No time for ${d.id}`);
        if (d.release > (alone.departures.find((x) => x.id === d.id)?.release ?? 0)) heldByArrivals++;
        state = issue(state, d, d.release, s.ctx.window, T0);
        more.push(landingOf(s.reals.find((q) => q.id === d.id) as Real, use, d.release));
        arrivals = setControl(arrivals, d.id, { landAt: d.landing.at, runway: d.landing.runway });
      }
      const after = schedule(arrivals, more, NONE, use);
      expect(check(after, more, use).schedule.map((p) => p.text), `seed ${seed}`).toEqual([]);
      for (const d of plan.departures) {
        const slot = after.slots.find((x) => x.id === d.id);
        expect(slot).toMatchObject({ state: 'frozen', runway: d.landing?.runway });
        expect(slot?.stops.at(-1)?.sta).toBe(d.landing?.at);
      }
      // And the flow still holds once they are issued.
      const again = planReleases(state, s.flights, { ...s.ctx, arrivals: { KDFW: { schedule: after, context: use } } });
      expect(again.departures.map((d) => [d.stage, d.holds, d.problems])).toEqual(plan.departures.map(() => ['issued', 'yes', []]));
    }
    expect(heldByArrivals).toBeGreaterThan(10);
  }, 120_000);
});

test('one update of a busy flow is quick', () => {
  const s = scene(random(7), CLT, 60, 25, 9000);
  for (const x of s.reals) realPath(x, x.type);
  const start = performance.now();
  planReleases(s.state, s.flights, s.ctx);
  expect(performance.now() - start).toBeLessThan(1500);
});
