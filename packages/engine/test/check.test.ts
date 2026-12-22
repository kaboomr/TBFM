import { describe, expect, test } from 'vitest';
import { check, rateForbidden, runwayGroups, type Schedule } from '../src/index.ts';
import { context, first, KATL, KDFW, random, rush, T0, WAKE } from '../../../tools/sim/traffic.ts';

describe('the checker catches faults put in on purpose', () => {
  const ctx = context(KATL);
  const flights = rush(KATL, random(77), 45, 3000, ctx.settings);
  const good = first(flights, ctx);
  const edit = (id: string, change: (s: Schedule['slots'][number]) => void): Schedule => {
    const copy = structuredClone(good);
    const slot = copy.slots.find((s) => s.id === id);
    if (slot) change(slot);
    return copy;
  };
  const rules = (s: Schedule, c = ctx): string[] => [...new Set(check(s, flights, c).schedule.map((p) => p.rule))];

  test('the untouched schedule is valid', () => expect(rules(good)).toEqual([]));

  test('one second less than the minimum, at every place in turn', () => {
    let tried = 0;
    for (const slot of good.slots) {
      slot.stops.forEach((stop, i) => {
        if (stop.why === null || !stop.whyId) return;
        tried++;
        const bad = edit(slot.id, (s) => {
          const x = s.stops[i];
          if (x) x.sta -= 1;
        });
        expect(rules(bad), `${slot.id} at ${stop.point}`).toContain('spacing');
      });
    }
    expect(tried).toBeGreaterThan(20);
  });

  test('a time before the flight can be there, too much delay after the fix, a closed runway, a missing flight', () => {
    const planned = good.slots.find((s) => s.state === 'planned' && s.stops.length > 2 && s.meterFix);
    const id = planned?.id ?? '';
    expect(rules(edit(id, (s) => s.stops.forEach((x) => (x.sta = x.eta - 1))))).toContain('speed');
    expect(rules(edit(id, (s) => { const x = s.stops.at(-1); if (x) x.sta += 400; }))).toContain('delay');
    expect(rules(edit(id, (s) => (s.runway = '08L')))).toContain('runway');
    expect(rules({ ...good, slots: good.slots.filter((s) => s.id !== id) })).toContain('missing');
  });

  test('too many landings, and a closure', () => {
    expect(rules(good, context(KATL, T0, { landings: [{ id: 'W3', rate: 20, from: null }] }))).toContain('rate');
    expect(rules(good, context(KATL, T0, { blocked: [{ point: '*', from: T0, to: T0 + 7200 }] }))).toContain('blocked');
  });
});

test('using up the extra time is not reported as too close, but going under the minimum is', () => {
  const ctx = context(KATL, T0, { extraSec: 20 });
  const flights = rush(KATL, random(77), 45, 3000, ctx.settings);
  const good = first(flights, ctx);
  // A pair with exactly the least planned gap at the runway, and nothing else in doubt.
  const slot = good.slots.find((s) => s.stops.at(-1)?.whyId && s.stops.at(-1)?.why?.includes('nm behind'));
  const live = (early: number): number => {
    const copy = structuredClone(good);
    for (const s of copy.slots) {
      s.stops = s.stops.slice(-1).map((x) => ({ ...x, eta: x.sta - (s.id === slot?.id ? early : 0) }));
    }
    const last = slot?.stops.at(-1)?.sta ?? 0;
    return check(copy, [], { ...ctx, now: last - 200 }).live.filter((p) => p.ids[1] === slot?.id).length;
  };
  expect(slot).toBeDefined();
  expect(live(0)).toBe(0);
  expect(live(18)).toBe(0);
  expect(live(30)).toBeGreaterThan(0);
});

test('schedules also pass the 30-second bins of Wong 2000 pp. 36-38', () => {
  for (let seed = 1; seed <= 100; seed++) {
    const ctx = context(KDFW, T0, { landings: [{ id: 'S3', rate: 60, from: null }] });
    const s = first(rush(KDFW, random(seed), 40, 1800, ctx.settings), ctx);
    const bins = new Map<number, number>();
    for (const x of s.slots) {
      const b = Math.floor(((x.stops.at(-1)?.sta ?? 0) - T0) / 30);
      bins.set(b, (bins.get(b) ?? 0) + 1);
    }
    for (const b of bins.keys()) {
      let n = 0;
      for (let i = b; i < b + 20; i++) n += bins.get(i) ?? 0;
      expect(n).toBeLessThanOrEqual(10);
    }
  }
});

test('close parallel runways share wake: 26R with 26L, 27L with 27R, and 28 alone', () => {
  const g = runwayGroups(KATL.runways.value, WAKE);
  expect(g['26R']).toBe(g['26L']);
  expect(g['27L']).toBe(g['27R']);
  expect(new Set([g['26R'], g['27L'], g['28']]).size).toBe(3);
  const d = runwayGroups(KDFW.runways.value, WAKE);
  expect(d['17C']).toBe(d['17R']);
  expect(d['17C']).not.toBe(d['17L']);
  expect(d['18L']).toBe(d['18R']);
  expect(rateForbidden([], 10, 600)).toEqual([]);
});
