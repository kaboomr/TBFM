import { describe, expect, test } from 'vitest';
import {
  check, emptySchedule, schedule,
  type AirportConfig, type Arriving, type Schedule, type Settings,
} from '../src/index.ts';
import { context, first, random, rush, T0 } from '../../../tools/sim/traffic.ts';

/** Random rushes per airport. Set RUSHES=20000 for a longer run. */
const RUSHES = Number(process.env.RUSHES ?? 1500);

/** A random landing direction, rate, and sometimes a change of direction, a closure and extra spacing. */
function randomSettings(airport: AirportConfig, r: () => number): Partial<Settings> {
  const pick = <T>(list: T[]): T => list[Math.floor(r() * list.length)] as T;
  const active = (from: number | null): Settings['landings'][number] => {
    const l = pick(airport.landings);
    return { id: l.id, rate: pick(Object.values(l.rates.value)), from };
  };
  const landings = [active(null)];
  if (r() < 0.4) landings.push(active(Math.round(T0 + r() * 5400)));
  const from = Math.round(T0 + r() * 5400);
  const point = pick(['*', `RWY ${pick(airport.landings.flatMap((l) => l.runways))}`, 'JJEDI+SITTH', 'SEEVR']);
  return {
    landings,
    blocked: r() < 0.3 ? [{ point, from, to: from + Math.round(r() * 1200) }] : [],
    extraSec: r() < 0.2 ? Math.floor(r() * 40) : 0,
  };
}

const problems = (s: Schedule, flights: Arriving[], ctx: ReturnType<typeof context>): string[] => check(s, flights, ctx).schedule.map((p) => p.text);

export const testRushes = (airport: AirportConfig): void => {
  describe(`${airport.icao} random rushes`, () => {
  test(`${RUSHES} first schedules pass the final check, with every flight accounted for`, () => {
    for (let seed = 1; seed <= RUSHES; seed++) {
      const r = random(seed);
      const ctx = context(airport, T0, randomSettings(airport, r));
      const flights = rush(airport, r, 5 + Math.floor(r() * 55), 1200 + r() * 4800, ctx.settings);
      const s = first(flights, ctx);
      expect(problems(s, flights, ctx), `seed ${seed}`).toEqual([]);
      expect(s.slots.length + s.unscheduled.length, `seed ${seed}`).toBe(flights.length);
    }
  }, 120_000);

  test('the same input always gives the same schedule, whatever order flights are listed in', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const ctx = context(airport);
      const flights = rush(airport, random(seed), 40, 3600, ctx.settings);
      expect(first(flights.toReversed(), ctx)).toEqual(first(flights, ctx));
    }
  });

  test('40 minutes of updates with noise, pop-ups, disconnects and rate changes: valid every time, frozen times never move', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const r = random(seed + 5000);
      const settings = randomSettings(airport, r);
      settings.landings = settings.landings?.slice(0, 1) ?? [];
      settings.blocked = [];
      let ctx = context(airport, T0, settings);
      const all = rush(airport, r, 45, 5400, ctx.settings);
      const seenFrom = new Map(all.map((f) => [f.id, r() < 0.15 ? T0 + r() * 2000 : T0]));
      const offline = new Map(all.map((f) => [f.id, r() < 0.1 ? T0 + r() * 2000 : Infinity]));
      const early = new Map(all.map((f) => [f.id, 0]));
      let s = emptySchedule(T0);
      for (let now = T0; now < T0 + 2400; now += 60) {
        const rate = ctx.settings.landings[0];
        if (rate && r() < 0.03) ctx = context(airport, now, { ...ctx.settings, landings: [{ ...rate, rate: 60 + Math.floor(r() * 60) }] });
        ctx = { ...ctx, now };
        const landed = new Set<string>();
        const lost = new Set<string>();
        const flights: Arriving[] = [];
        for (const f of all) {
          if (now < (seenFrom.get(f.id) ?? 0)) continue;
          const drop = offline.get(f.id) ?? Infinity;
          if (now > drop && now < drop + 400) {
            lost.add(f.id);
            continue;
          }
          const slot = s.slots.find((x) => x.id === f.id);
          // Flights fly to their frozen times, within a few seconds, and drift a little.
          const drift = (early.get(f.id) ?? 0) + (r() - 0.5) * 10;
          early.set(f.id, drift);
          const options = f.options
            .map((o) => {
              const stops = o.stops
                .map((x) => {
                  const mine = slot?.state === 'frozen' ? slot.stops.find((y) => y.point === x.point)?.sta : undefined;
                  return { ...x, eta: Math.round((mine ?? x.eta) + drift) };
                })
                .filter((x) => x.eta > now);
              return { ...o, stops, meterFix: stops.some((x) => x.point === o.meterFix) ? o.meterFix : null };
            });
          const mine = options.find((o) => o.runway === (slot?.runway ?? options[0]?.runway));
          if (!mine || mine.stops.length === 0) landed.add(f.id);
          else flights.push({ ...f, options: options.filter((o) => o.stops.length > 0) });
        }
        const before = s;
        s = schedule(before, flights, { landed, lost }, ctx);
        expect(problems(s, flights, ctx), `seed ${seed}, minute ${(now - T0) / 60}`).toEqual([]);
        for (const x of before.slots) {
          const y = s.slots.find((z) => z.id === x.id);
          if (x.state !== 'frozen' || !y || y.warnings.some((w) => w.startsWith('Route changed'))) continue;
          expect(y.stops.at(-1)?.sta, `seed ${seed} ${x.id}`).toBe(x.stops.at(-1)?.sta);
        }
      }
    }
  }, 120_000);
});
};
