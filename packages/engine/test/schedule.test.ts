import { describe, expect, test } from 'vitest';
import {
  check, delayOf, emptySchedule, needsHold, release, schedule, setControl, swap,
  type AirportConfig, type Arriving, type Network, type Schedule, type ScheduleContext, type Slot,
} from '../src/index.ts';
import { T0 } from './helpers.ts';
import { context, first, flight, KATL, NONE, WAKE } from '../../../tools/sim/traffic.ts';

/** A small airport for the papers' examples: 1 nm takes 1 second, so miles are seconds. */
function toy(fixSec: number, runwaySec: number, terminalDelaySec: number): ScheduleContext {
  const v = <T>(value: T) => ({ value, label: 'ASSUMPTION' as const, source: 'test' });
  const airport: AirportConfig = {
    ...KATL, runways: v({ '9': { lat: 0, lon: 0, trueDeg: 90 } }),
    landings: [{ id: 'one', name: 'One', flow: 'east', runways: ['9'], rates: v({ VMC: 1000 }) }],
    spacing: { ...KATL.spacing, fixNm: v(fixSec), runwayNm: v(runwaySec) }, terminalDelaySec: v(terminalDelaySec),
  };
  const point = (id: string): Network['points'][string] => ({ id, names: [id], position: { lat: 0, lon: 0 }, kind: 'meterFix', spacingNm: fixSec });
  return {
    airport, wake: WAKE, now: T0 - 86400, settings: { landings: [{ id: 'one', rate: 1000, from: null }], blocked: [], extraSec: 0 },
    network: { points: { A: point('A'), B: point('B'), C: point('C') }, byName: {} },
  };
}
const toyFlight = (id: string, fixEta: number, landEta: number, slackSec: number): Arriving => ({
  id, callsign: id, cwt: 'F', notes: [],
  options: [{
    landing: 'one', runway: '9', star: null, meterFix: id[0] ?? '', speedSec: 0,
    stops: [
      { point: id[0] ?? '', eta: T0 + fixEta, groundspeedKt: 3600, leg: '', slackSec: 0 },
      { point: 'RWY 9', eta: T0 + landEta, groundspeedKt: 3600, leg: '', slackSec },
    ],
  }],
});
const landing = (s: Schedule): string => s.slots.map((x) => x.id).join(' ');
const sta = (s: Schedule, id: string, point: string): number => s.slots.find((x) => x.id === id)?.stops.find((x) => x.point === point)?.sta ?? NaN;
const slotOf = (s: Schedule, id: string): Slot => s.slots.find((x) => x.id === id) as Slot;

describe('worked examples from the papers', () => {
  test('TP-2014 Fig. 4 shape: PAFCFS lands A1 ahead of B3', () => {
    const ctx = toy(38, 50, 0);
    const flights = [...[68, 87].map((t, i) => toyFlight(`A${i + 1}`, t, t + 86, 0)), ...[22, 34, 49, 60].map((t, i) => toyFlight(`B${i + 1}`, t, t + 45, 0))];
    const s = first(flights, ctx);
    expect(landing(s).split(' ').slice(0, 4).join(' ')).toBe('B1 B2 A1 B3');
    expect(check(s, flights, ctx).schedule).toEqual([]);
  });

  test('Wong Table 4: order and all six runway times', () => {
    const at = (m: number, s = 0): number => m * 60 + s;
    const ctx = toy(60, 90, 600);
    const rows: [string, number, number, number][] = [
      ['A1', 0, 12, at(12)], ['A2', 2, 14, at(15)], ['B1', 0, 15, at(16, 30)], ['B2', 1, 16, at(18)], ['C1', 0, 10, at(10)], ['C2', 3, 13, at(13, 30)],
    ];
    const s = first(rows.map(([id, fix, land]) => toyFlight(id, at(fix), at(land), 600)), ctx);
    expect(landing(s)).toBe('C1 A1 C2 A2 B1 B2');
    for (const [id, , , want] of rows) expect(sta(s, id, 'RWY 9') - T0, id).toBe(want);
  });

  test('the fix time never makes the runway time impossible (equations.md section 3)', () => {
    const ctx = toy(60, 60, 120);
    const busy = Array.from({ length: 6 }, (_, i) => toyFlight(`C${i}`, i * 60, 600 + i * 60, 120));
    const flights = [...busy, toyFlight('A1', 0, 600, 120), toyFlight('A2', 60, 660, 120)];
    const s = first(flights, ctx);
    for (const id of ['A1', 'A2']) {
      const flown = sta(s, id, 'RWY 9') - sta(s, id, 'A');
      expect(flown).toBeGreaterThanOrEqual(600);
      expect(flown).toBeLessThanOrEqual(720);
    }
  });
});

const ctxAt = (now: number, over = {}): ScheduleContext => context(KATL, now, over);
const hobtt = (id: string, transition: string, joinAt: number, join: string, ctx = ctxAt(T0), star = 'HOBTT', cwt = 'F'): Arriving => {
  const f = flight(KATL, id, { star, transition, start: 0, cwt }, ctx.settings);
  const shift = T0 + joinAt - (f.options[0]?.stops.find((s) => s.point === join)?.eta ?? 0);
  for (const o of f.options) for (const s of o.stops) s.eta += shift;
  return f;
};
const FAR = 3600; // at the join in an hour, so nothing is frozen
/** 5 nm at the speed our test flights have at that point. */
const fiveNm = (f: Arriving, point: string): number => Math.ceil((3600 * 5) / (f.options[0]?.stops.find((s) => s.point === point)?.groundspeedKt ?? 1));

describe('transitions of one STAR', () => {
  test('two transitions with the same ETA where they join are spaced there, and stay in order', () => {
    // BEORN comes through GIMLY and GOLLM through ROHUN. They join at AZZOG, before SMAWG.
    const flights = [hobtt('ONE', 'BEORN', FAR, 'AZZOG'), hobtt('TWO', 'GOLLM', FAR, 'AZZOG')];
    const ctx = ctxAt(T0);
    const s = first(flights, ctx);
    for (const point of ['AZZOG', 'SMAWG', 'HOBTT']) {
      expect(sta(s, 'TWO', point) - sta(s, 'ONE', point), point).toBeGreaterThanOrEqual(fiveNm(flights[0] as Arriving, point));
    }
    expect(sta(s, 'ONE', 'AZZOG')).toBe(T0 + FAR); // the first one is not delayed
    expect(slotOf(s, 'TWO').stops[0]).toMatchObject({ why: '5 nm behind', whyId: 'ONE' });
    expect(check(s, flights, ctx).schedule).toEqual([]);
  });

  test('three transitions arriving at SMAWG together become one sequence', () => {
    const flights = [hobtt('ONE', 'COOUP', FAR, 'SMAWG'), hobtt('TWO', 'DRSDN', FAR, 'SMAWG'), hobtt('THREE', 'ENNTT', FAR, 'SMAWG')];
    const ctx = ctxAt(T0);
    const s = first(flights, ctx);
    const times = flights.map((f) => sta(s, f.id, 'SMAWG')).sort((a, b) => a - b);
    const gap = fiveNm(flights[0] as Arriving, 'SMAWG');
    expect(times[0]).toBe(T0 + FAR);
    expect((times[1] ?? 0) - (times[0] ?? 0)).toBeGreaterThanOrEqual(gap);
    expect((times[2] ?? 0) - (times[1] ?? 0)).toBeGreaterThanOrEqual(gap);
    expect(times[2]).toBeLessThan(T0 + FAR + 2 * gap + 60); // runway spacing may add a little
    expect(check(s, flights, ctx).schedule).toEqual([]);
  });

  test('a small aircraft two places behind a heavy still gets its wake distance', () => {
    const at = (id: string, t: number, cwt: string): Arriving => hobtt(id, 'DRSDN', FAR + t, 'SMAWG', undefined, 'HOBTT', cwt);
    const flights = [at('HEAVY', 0, 'A'), at('MID', 1, 'B'), at('LIGHT', 2, 'I')];
    const s = first(flights, ctxAt(T0));
    expect(sta(s, 'LIGHT', 'SMAWG') - sta(s, 'HEAVY', 'SMAWG')).toBeGreaterThanOrEqual(Math.ceil((3600 * 8) / 330));
    expect(check(s, flights, ctxAt(T0)).schedule).toEqual([]);
  });
});

describe('a change of landing direction', () => {
  const change = T0 + 4800;
  const ctx = ctxAt(T0, { landings: [{ id: 'W3', rate: 132, from: null }, { id: 'E3', rate: 132, from: change }] });
  // Half filed each STAR, all through SMAWG within a few minutes either side of the change.
  const flights = Array.from({ length: 16 }, (_, i) => {
    const f = hobtt(`F${String(i).padStart(2, '0')}`, ['DRSDN', 'ENNTT', 'COOUP'][i % 3] ?? '', 3000 + i * 60, 'SMAWG', ctx, i % 2 ? 'GNDLF' : 'HOBTT');
    return f;
  });
  const s = first(flights, ctx);

  test('flights on both STARs share one sequence at SMAWG', () => {
    expect(new Set(s.slots.map((x) => x.star))).toEqual(new Set(['HOBTT', 'GNDLF']));
    const times = s.slots.map((x) => sta(s, x.id, 'SMAWG')).sort((a, b) => a - b);
    for (let i = 1; i < times.length; i++) expect((times[i] ?? 0) - (times[i - 1] ?? 0)).toBeGreaterThanOrEqual(fiveNm(flights[0] as Arriving, 'SMAWG'));
    expect(check(s, flights, ctx).schedule).toEqual([]);
  });

  test('old runways close at the change, new ones open after a gap', () => {
    for (const x of s.slots) {
      const land = x.stops.at(-1)?.sta ?? 0;
      if (['26R', '27L', '28'].includes(x.runway)) expect(land).toBeLessThan(change);
      else expect(land).toBeGreaterThanOrEqual(change + 300);
    }
  });

  test('a flight already past the split stays on its old STAR and in the same sequence', () => {
    // Both head for the shared JJEDI/SITTH point, one on each STAR, with the same ETA there.
    const west = ctxAt(T0);
    const old = hobtt('OLD', 'LAYUH', FAR, 'JJEDI+SITTH', west, 'JJEDI');
    const fresh = hobtt('NEW', 'HOTHH', FAR, 'JJEDI+SITTH', west, 'JJEDI');
    for (const o of old.options) Object.assign(o, { star: 'SITTH3' });
    const both = first([old, fresh], west);
    expect(Math.abs(sta(both, 'OLD', 'JJEDI+SITTH') - sta(both, 'NEW', 'JJEDI+SITTH'))).toBeGreaterThanOrEqual(fiveNm(old, 'JJEDI+SITTH'));
  });

  test('frozen flights that no longer fit are named, not moved', () => {
    const before = ctxAt(T0 + 2400);
    const start = first(flights, before);
    const frozen = start.slots.filter((x) => x.state === 'frozen');
    expect(frozen.length).toBeGreaterThan(0);
    const now = ctxAt(T0 + 2415, { landings: [{ id: 'W3', rate: 132, from: null }, { id: 'E3', rate: 132, from: T0 + 2500 }] });
    const after = schedule(start, flights, NONE, now);
    for (const f of frozen) expect(slotOf(after, f.id).stops.at(-1)?.sta).toBe(f.stops.at(-1)?.sta);
    const wrong = check(after, flights, now).schedule;
    expect(wrong.length).toBe(frozen.length);
    expect(wrong.every((p) => p.rule === 'runway')).toBe(true);
    const fixed = schedule(release(after, wrong.flatMap((p) => p.ids)), flights, NONE, now);
    expect(check(fixed, flights, now).schedule).toEqual([]);
  });
});

/** The same flights a little later, with small ETA errors. */
const nudge = (flights: Arriving[], by: (i: number) => number): Arriving[] =>
  flights.map((f, i) => ({ ...f, options: f.options.map((o) => ({ ...o, stops: o.stops.map((s) => ({ ...s, eta: s.eta + by(i) })) })) }));

describe('freezing', () => {
  const flights = ['DRSDN', 'ENNTT', 'COOUP', 'DRSDN'].map((t, i) => hobtt(`F${i}`, t, 900 + i * 20, 'SMAWG'));
  const start = first(flights, ctxAt(T0));

  test('19 minutes to the meter fix freezes the time, 5 more the order', () => {
    const stateAt = (minutes: number): string | undefined => first([hobtt('X', 'DRSDN', minutes * 60, 'SMAWG')], ctxAt(T0)).slots[0]?.state;
    expect([18.9, 19.1, 23.9, 24.1].map(stateAt)).toEqual(['frozen', 'sequenceFrozen', 'sequenceFrozen', 'planned']);
  });

  test('100 noisy updates never move a frozen time', () => {
    let s = start;
    for (let n = 1; n <= 100; n++) s = schedule(s, nudge(flights, (i) => ((n * 7 + i * 13) % 41) - 20), NONE, ctxAt(T0 + n));
    for (const x of start.slots) expect(slotOf(s, x.id).stops.map((p) => p.sta)).toEqual(x.stops.map((p) => p.sta));
  });

  test('a pop-up fits around frozen flights and moves none of them', () => {
    const popup = hobtt('POP', 'KHMYA', 910, 'SMAWG');
    const all = [...flights, popup];
    const s = schedule(start, all, NONE, ctxAt(T0 + 15));
    for (const x of start.slots) expect(slotOf(s, x.id).stops.at(-1)?.sta).toBe(x.stops.at(-1)?.sta);
    expect(slotOf(s, 'POP').state).toBe('frozen');
    expect(check(s, all, ctxAt(T0 + 15)).schedule).toEqual([]);
  });

  test('a pop-up too close in to lose its delay is flagged, not hidden', () => {
    const at = slotOf(start, 'F0').stops.at(-1)?.sta ?? 0;
    const popup = hobtt('POP', 'DRSDN', 0, 'SMAWG');
    for (const o of popup.options) Object.assign(o, { meterFix: null, stops: o.stops.slice(-1).map((x) => ({ ...x, eta: at - 5 })) });
    popup.options = popup.options.filter((o) => o.runway === slotOf(start, 'F0').runway);
    const s = schedule(start, [...flights, popup], NONE, ctxAt(at - 85));
    expect(slotOf(s, 'POP').warnings.join()).toMatch(/Needs a hold/);
  });

  test('a rate cut moves only flights that are not frozen', () => {
    const many = [...flights, ...Array.from({ length: 30 }, (_, i) => hobtt(`G${i}`, 'ENNTT', 2400 + i * 10, 'SMAWG'))];
    const before = first(many, ctxAt(T0));
    const low = ctxAt(T0 + 15, { landings: [{ id: 'W3', rate: 24, from: null }] });
    const after = schedule(before, many, NONE, low);
    for (const x of before.slots.filter((y) => y.state === 'frozen')) expect(slotOf(after, x.id).stops.at(-1)?.sta).toBe(x.stops.at(-1)?.sta);
    expect(after.slots.at(-1)?.stops.at(-1)?.sta).toBeGreaterThan((before.slots.at(-1)?.stops.at(-1)?.sta ?? 0) + 1200);
    expect(check(after, many, low).schedule).toEqual([]);
  });

  test('a flight that cannot make its frozen time is flagged, by how much', () => {
    const s = schedule(start, nudge(flights, (i) => (i === 0 ? 120 : 0)), NONE, ctxAt(T0 + 15));
    expect(slotOf(s, 'F0').warnings.join()).toMatch(/Cannot make its time at SMAWG: \d+ s late/);
    expect(check(s, flights, ctxAt(T0 + 15)).live.some((p) => p.ids.includes('F0'))).toBe(true);
  });
});

describe('disconnects', () => {
  const flights = ['DRSDN', 'ENNTT', 'COOUP'].map((t, i) => hobtt(`F${i}`, t, 900 + i * 20, 'SMAWG'));
  const start = first(flights, ctxAt(T0));
  const lost = { landed: new Set<string>(), lost: new Set(['F1']) };
  const without = flights.filter((f) => f.id !== 'F1');
  const gone = schedule(start, without, lost, ctxAt(T0 + 15));

  test('the slot is held for five minutes, then given up', () => {
    expect(slotOf(gone, 'F1').warnings).toContain('Disconnected. Slot held for 5 minutes');
    const later = schedule(gone, without, lost, ctxAt(T0 + 15 + 299));
    expect(later.slots.some((s) => s.id === 'F1')).toBe(true);
    expect(schedule(later, without, lost, ctxAt(T0 + 15 + 301)).slots.some((s) => s.id === 'F1')).toBe(false);
  });

  test('the pilot who logs in again gets the same times', () => {
    const back = { ...(flights[1] as Arriving), id: 'F1-again' };
    const s = schedule(gone, [...without, back], NONE, ctxAt(T0 + 60));
    expect(slotOf(s, 'F1-again').stops.map((x) => x.sta)).toEqual(slotOf(start, 'F1').stops.map((x) => x.sta));
    expect(s.slots.length).toBe(3);
  });

  test('but not if the flight can no longer make them', () => {
    const back = { ...(nudge(flights, () => 600)[1] as Arriving), id: 'F1-again' };
    const s = schedule(gone, [...without, back], NONE, ctxAt(T0 + 60));
    expect(sta(s, 'F1-again', 'SMAWG')).toBeGreaterThan(sta(start, 'F1', 'SMAWG'));
    expect(check(s, [...without, back], ctxAt(T0 + 60)).schedule).toEqual([]);
  });
});

describe('controller changes', () => {
  const flights = ['DRSDN', 'ENNTT', 'COOUP'].map((t, i) => hobtt(`F${i}`, t, 900 + i * 90, 'SMAWG'));
  const start = first(flights, ctxAt(T0));
  const next = ctxAt(T0 + 15);

  test('swap changes the order of two frozen flights and moves nobody else', () => {
    expect(sta(start, 'F0', 'SMAWG')).toBeLessThan(sta(start, 'F1', 'SMAWG'));
    const s = schedule(swap(start, 'F1', 'F0'), flights, NONE, next);
    expect(sta(s, 'F1', 'SMAWG')).toBeLessThan(sta(s, 'F0', 'SMAWG'));
    expect(slotOf(s, 'F2').stops.map((x) => x.sta)).toEqual(slotOf(start, 'F2').stops.map((x) => x.sta));
    expect(check(s, flights, next).schedule).toEqual([]);
  });

  test('a time set by hand is kept exactly, and what it breaks is named', () => {
    const wanted = (slotOf(start, 'F1').stops.at(-1)?.sta ?? 0) + 5;
    const own = { ...setControl(start, 'F0', { landAt: wanted, runway: slotOf(start, 'F1').runway }) };
    const s = schedule(own, flights, NONE, next);
    expect(slotOf(s, 'F0')).toMatchObject({ manual: true, state: 'frozen' });
    expect(slotOf(s, 'F0').stops.at(-1)?.sta).toBe(wanted);
    const problems = check(s, flights, next).schedule;
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.every((p) => p.ids.includes('F0'))).toBe(true);
    expect(problems[0]?.text).toMatch(/F\d is \d+ s behind F\d at .*Needs \d+ s/);
    expect(slotOf(schedule(s, flights, NONE, ctxAt(T0 + 30)), 'F0').stops.at(-1)?.sta).toBe(wanted);
  });

  test('a runway chosen by hand is used', () => {
    const s = schedule(setControl(release(start, ['F0']), 'F0', { runway: '28' }), flights, NONE, next);
    expect(slotOf(s, 'F0').runway).toBe('28');
  });

  test('when a runway closes, a flight planned for it moves, but a runway chosen by hand is never changed', () => {
    const far = [hobtt('FAR', 'DRSDN', 1300, 'SMAWG')];
    const planned = first(far, ctxAt(T0));
    const { state, runway } = slotOf(planned, 'FAR');
    expect(state).toBe('sequenceFrozen');
    const closed = ctxAt(T0 + 15, { blocked: [{ point: `RWY ${runway}`, from: T0, to: T0 + 7200 }] });
    const moved = schedule(planned, far, NONE, closed);
    expect(slotOf(moved, 'FAR').runway).not.toBe(runway);
    expect(check(moved, far, closed).schedule).toEqual([]);
    const chosen = schedule(setControl(release(planned, ['FAR']), 'FAR', { runway }), far, NONE, closed);
    expect(slotOf(chosen, 'FAR').stops.at(-1)?.sta).toBeGreaterThanOrEqual(T0 + 7200);
    expect(slotOf(chosen, 'FAR').warnings.join()).toMatch(/Needs a hold/);
  });

  test('blocked periods are left empty', () => {
    const land = (slotOf(start, 'F0').stops.at(-1)?.sta ?? 0) - 60;
    const ctx = ctxAt(T0, { blocked: [{ point: '*', from: land, to: land + 900 }] });
    const s = first(flights, ctx);
    for (const x of s.slots) {
      const t = x.stops.at(-1)?.sta ?? 0;
      expect(t < land || t >= land + 900).toBe(true);
    }
    expect(check(s, flights, ctx).schedule).toEqual([]);
    expect(needsHold(slotOf(s, 'F0'), T0)).toBe(true);
    expect(delayOf(slotOf(s, 'F0'))).toBeGreaterThan(600);
  });
});

test('no flight ever goes missing: those without a time are listed with the reason', () => {
  const odd: Arriving = { id: 'ODD', callsign: 'ODD', cwt: null, options: [], notes: ['No flight plan'] };
  const s = first([odd], ctxAt(T0));
  expect(s.unscheduled).toEqual([{ id: 'ODD', callsign: 'ODD', reason: 'No flight plan' }]);
  expect(check({ ...emptySchedule(T0) }, [odd], ctxAt(T0)).schedule[0]?.rule).toBe('missing');
});
