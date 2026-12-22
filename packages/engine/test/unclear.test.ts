import { describe, expect, test } from 'vitest';
import {
  bearingDeg, checkFlows, choiceKey, destination, distanceNm, EMPTY_TRACKER, emptyFlowState, flowFlights, issue, parseFeed, placesNamed, planReleases, ruleProblems, setRelease, step, whereIs,
  type DepartureRow, type FlowChoice, type FlowContext, type FlowPlan, type FlowRule, type FlowState, type FlowTraffic, type LatLon, type TrackerState,
} from '../src/index.ts';
import { EAST, flowContext, NAV, PERFORMANCE, rule, T0, toy, WEST } from '../../../tools/sim/flows.ts';

const CNTLR: LatLon = placesNamed('CNTLR', NAV)[0] ?? { lat: 0, lon: 0 };
const CLT: LatLon = { lat: NAV.airports.KCLT?.[0] ?? 0, lon: NAV.airports.KCLT?.[1] ?? 0 };
const ATL = { departure: 'KATL', at: { lat: 33.6407, lon: -84.4277 }, route: 'PHIIL3 PHIIL CNTLR JONZE8' };

interface Seen {
  callsign: string;
  departure: string;
  route: string;
  at: LatLon;
  /** Flying straight to here. Left out: parked. */
  to?: LatLon;
  altitudeFt?: number;
}
const toward = (a: LatLon, b: LatLon, nm: number): LatLon => {
  const share = nm / distanceNm(a, b);
  return { lat: a.lat + (b.lat - a.lat) * share, lon: a.lon + (b.lon - a.lon) * share };
};

/** The live feed as the app reads it: three updates, 15 s apart. */
function live(list: Seen[]): { tracker: TrackerState; now: number } {
  let tracker = EMPTY_TRACKER;
  let now = T0;
  for (let i = 0; i < 3; i++) {
    now = T0 - 30 + i * 15;
    const time = new Date(now * 1000).toISOString();
    const pilots = list.map((f, k) => {
      const at = f.to ? toward(f.at, f.to, (450 * i * 15) / 3600 + 0.001) : f.at;
      return {
        cid: 1 + k, callsign: f.callsign, latitude: at.lat, longitude: at.lon, altitude: f.to ? (f.altitudeFt ?? 33000) : 1000, groundspeed: f.to ? 450 : 0, heading: 0,
        last_updated: time, logon_time: '2026-12-22T09:00:00Z',
        flight_plan: { flight_rules: 'I', aircraft_faa: 'B738/L', aircraft_short: 'B738', departure: f.departure, arrival: 'KCLT', cruise_tas: '450', altitude: '33000', deptime: '1200', enroute_time: '0100', remarks: '', route: f.route, revision_id: 1 },
      };
    });
    tracker = step(tracker, parseFeed({ general: { update_timestamp: time }, prefiles: [], pilots }), now);
  }
  return { tracker, now };
}

const RULE = rule({ place: { kind: 'fix', fix: 'CNTLR' }, centers: ['ZTL'], extraSec: 20, pastNm: 50 });
const window = { earlySec: 60, lateSec: 60 };
interface Scene {
  traffic: FlowTraffic;
  ctx: FlowContext;
  plan: (state?: FlowState) => FlowPlan;
}
function scene(list: Seen[], options: { rules?: FlowRule[]; choices?: Record<string, FlowChoice> } = {}): Scene {
  const { tracker, now } = live(list);
  const rules = options.rules ?? [RULE];
  const ctx = flowContext(rules, now, { window, taxiMin: { default: 10 } });
  const traffic = flowFlights({
    tracker, rules, nav: NAV, performance: PERFORMANCE, weather: { at: null, run: null }, taxiMin: { default: 10 }, arrivals: {}, keep: new Set(), choices: options.choices ?? {}, routes: new Map(), now,
  });
  return { traffic, ctx, plan: (state = ready(traffic)) => planReleases(state, traffic.flights, ctx) };
}
const idOf = (t: FlowTraffic, callsign: string): string => [...t.flights, ...t.unclear].find((f) => f.callsign === callsign)?.id ?? '';
const ready = (t: FlowTraffic): FlowState => ({ ...emptyFlowState(), controls: { [idOf(t, 'DEP')]: { readyAt: 0 } } });
const row = (p: FlowPlan, callsign = 'DEP'): DepartureRow => {
  const found = p.departures.find((r) => r.callsign === callsign);
  if (!found) throw new Error(`No row for ${callsign}`);
  return found;
};

const DEP: Seen = { callsign: 'DEP', departure: ATL.departure, route: ATL.route, at: ATL.at };
/** When and where the departure crosses, with nobody else about. */
const alone = scene([DEP]).plan();
const crosses = (row(alone).crossings[0]?.at ?? 0) - T0;

/**
 * A pilot who filed direct to KCLT and passes `offNm` south of CNTLR `sec` after now. They come
 * from the south-west in a straight line, abeam the fix at the right moment.
 */
function direct(offNm: number, sec: number, over: Partial<Seen> = {}): Seen {
  // Abeam the fix, on the great circle to KCLT, so that `offNm` really is the nearest it gets.
  const abeam = destination(CNTLR, bearingDeg(CNTLR, CLT) + 90 + 57.3 * Math.asin(offNm / distanceNm(CNTLR, CLT)), offNm);
  return { callsign: 'DCT1', departure: 'KMSY', route: 'DCT', at: destination(abeam, bearingDeg(abeam, CLT) + 180, (450 * (sec + 30)) / 3600), to: CLT, ...over };
}

describe('a pilot who filed direct and passes near the fix just as a departure would cross it', () => {
  test.each([4.5, 5, 5.5, 8])('passing %d nm away: space is kept, and the departure is not put on top of it', (off) => {
    const s = scene([DEP, direct(off, crosses)]);
    const plan = s.plan();
    const mine = plan.airborne.find((a) => a.callsign === 'DCT1');
    expect(mine, 'counted in the stream').toBeDefined();
    // It would have been there within a minute of the departure.
    expect(Math.abs((mine?.crossings[0]?.at ?? 0) - T0 - crosses)).toBeLessThan(60);
    const r = row(plan);
    expect(r.release).not.toBe(row(alone).release);
    // 20 miles at 450 kt is 160 s, and the window and extra spacing come on top.
    expect(Math.abs((r.crossings[0]?.at ?? 0) - (mine?.crossings[0]?.at ?? 0))).toBeGreaterThan(160 + 60);
    expect(checkFlows(plan, ready(s.traffic), s.traffic.flights, s.ctx)).toEqual([]);
  });

  test('it is marked as assumed everywhere it is named', () => {
    const s = scene([DEP, direct(6, crosses)]);
    expect(s.traffic.unclear).toMatchObject([{ callsign: 'DCT1', status: 'assumed', canInclude: true, airborne: true }]);
    expect(s.traffic.unclear[0]?.offNm).toBeCloseTo(6, 0);
    const plan = s.plan();
    expect(plan.airborne.find((a) => a.callsign === 'DCT1')?.assumed).toBe(true);
    expect(row(plan).why).toMatch(/DCT1 \(assumed\)/);
    const beside = [row(plan).crossings[0]?.ahead, row(plan).crossings[0]?.behind].map((n) => n?.callsign);
    expect(beside).toContain('DCT1 (assumed)');
  });

  test('an issued release that it then breaks says so, and names it', () => {
    const before = row(alone);
    const s = scene([DEP, direct(6, crosses)]);
    const state = issue(ready(s.traffic), before, before.release ?? 0, window, T0);
    const r = row(s.plan(state));
    expect(r).toMatchObject({ holds: 'broken', release: before.release });
    expect(r.problems.join()).toContain('DCT1 (assumed)');
    expect(r.offer).not.toBeNull();
  });

  test('the distance can be changed for each flow', () => {
    const near = { ...RULE, assumeNm: 5 };
    const wide = { ...RULE, assumeNm: 15 };
    expect(scene([DEP, direct(8, crosses)], { rules: [near] }).traffic.unclear[0]?.status).toBe('open');
    expect(scene([DEP, direct(12, crosses)]).traffic.unclear[0]?.status).toBe('open');
    expect(scene([DEP, direct(12, crosses)], { rules: [wide] }).traffic.unclear[0]?.status).toBe('assumed');
  });

  test('no space is kept at a height the rule does not cover', () => {
    const low = { ...RULE, highestFt: 28000 };
    expect(scene([DEP, direct(6, crosses)], { rules: [low] }).traffic.unclear[0]).toMatchObject({ status: 'open', canInclude: false });
    expect(row(scene([DEP, direct(6, crosses)], { rules: [low] }).plan())).toMatchObject({ release: row(alone).release, cautions: [] });
    const high = { ...RULE, lowestFt: 10000 };
    expect(scene([DEP, direct(6, crosses)], { rules: [high] }).traffic.unclear[0]?.status).toBe('assumed');
  });

  test('a flight already past the fix keeps no space', () => {
    const s = scene([DEP, direct(6, -60)]);
    expect(s.plan().airborne).toEqual([]);
  });
});

describe('include and exclude', () => {
  const list = [DEP, direct(6, crosses)];
  const key = choiceKey('r1', idOf(scene(list).traffic, 'DCT1'));

  test('exclude gives the space back, without a warning, and the flight stays listed', () => {
    const s = scene(list, { choices: { [key]: 'exclude' } });
    const plan = s.plan();
    expect(row(plan)).toMatchObject({ release: row(alone).release, cautions: [] });
    expect(plan.airborne).toEqual([]);
    expect(s.traffic.unclear).toMatchObject([{ callsign: 'DCT1', status: 'excluded' }]);
  });

  test('include counts it for certain, however far away it passes', () => {
    const far = [DEP, direct(20, crosses)];
    const id = choiceKey('r1', idOf(scene(far).traffic, 'DCT1'));
    expect(scene(far).plan().airborne).toEqual([]);
    const s = scene(far, { choices: { [id]: 'include' } });
    const plan = s.plan();
    expect(s.traffic.unclear[0]?.status).toBe('included');
    expect(plan.airborne).toMatchObject([{ callsign: 'DCT1', assumed: false }]);
    expect(row(plan).release).not.toBe(row(alone).release);
    expect(checkFlows(plan, ready(s.traffic), s.traffic.flights, s.ctx)).toEqual([]);
  });

  test('a choice for one flow leaves the others alone', () => {
    const s = scene(list, { rules: [RULE, { ...RULE, id: 'r2' }], choices: { [key]: 'exclude' } });
    expect(s.traffic.unclear.map((u) => [u.rule, u.status])).toEqual([['r1', 'excluded'], ['r2', 'assumed']]);
    expect(s.traffic.flights.find((f) => f.callsign === 'DCT1')?.matches.map((m) => m.rule)).toEqual(['r2']);
  });

  test('a flight on the ground keeps no space until it is included. Then it gets a release like any other', () => {
    const parked: Seen = { callsign: 'ODD', departure: 'KATL', route: 'DCT', at: { lat: 33.638, lon: -84.43 } };
    const s = scene([DEP, parked]);
    expect(s.traffic.unclear).toMatchObject([{ callsign: 'ODD', status: 'open', airborne: false, canInclude: true }]);
    expect(row(s.plan()).release).toBe(row(alone).release);
    const with1 = scene([DEP, parked], { choices: { [choiceKey('r1', idOf(s.traffic, 'ODD'))]: 'include' } });
    expect(row(with1.plan(), 'ODD').release).not.toBeNull();
  });
});

describe('warnings on a release that an unclear flight could conflict with', () => {
  test('one in the air that passes too far away to keep space for', () => {
    const plan = scene([DEP, direct(15, crosses)]).plan();
    expect(row(plan).release).toBe(row(alone).release);
    expect(row(plan).cautions).toMatchObject([{ callsign: 'DCT1' }]);
    expect(row(plan).cautions[0]?.text).toMatch(/DCT1 might be in this flow, and would be \d+ s too close/);
  });
  test('no warning when it is nowhere near in time', () => {
    expect(row(scene([DEP, direct(15, crosses + 1500)]).plan()).cautions).toEqual([]);
  });
  test('one on the ground: the takeoff times that would conflict are given', () => {
    // The departure goes in 15 minutes. The other could be off the ground in 10.
    const held = (t: FlowTraffic): FlowState => setRelease(ready(t), idOf(t, 'DEP'), { notBefore: T0 + 900 });
    const parked: Seen = { callsign: 'ODD', departure: 'KATL', route: 'DCT', at: { lat: 33.638, lon: -84.43 } };
    const s = scene([DEP, parked]);
    expect(row(s.plan(held(s.traffic))).cautions[0]?.text).toMatch(/^ODD might be in this flow, and would be too close if it takes off from \d\d:\d\d:\d\d to \d\d:\d\d:\d\d$/);
    // If it cannot be ready until long after the departure has gone, it is no threat.
    const later = setRelease(held(s.traffic), idOf(s.traffic, 'ODD'), { readyAt: T0 + 7200 });
    expect(row(s.plan(later)).cautions).toEqual([]);
  });
  test('an issued release is warned about too, and does not move', () => {
    const before = row(alone);
    const s = scene([DEP, direct(15, crosses)]);
    const r = row(s.plan(issue(ready(s.traffic), before, before.release ?? 0, window, T0)));
    expect(r).toMatchObject({ holds: 'yes', release: before.release });
    expect(r.cautions).toMatchObject([{ callsign: 'DCT1' }]);
  });
});

describe('a fix name that stands for more than one place', () => {
  const twice = Object.keys(NAV.points).find((n) => placesNamed(n, NAV).length === 2) ?? '';
  const [one, two] = placesNamed(twice, NAV);
  test('a flow cannot be used until one is chosen', () => {
    expect(ruleProblems(rule({ place: { kind: 'fix', fix: twice } }), NAV)).toEqual([`There are 2 places called ${twice}. Choose the one you mean`]);
    expect(ruleProblems(rule({ place: { kind: 'line', from: twice, to: 'CNTLR' } }), NAV)).toHaveLength(1);
    for (const at of [one, two]) if (at) expect(ruleProblems(rule({ place: { kind: 'fix', fix: twice, at } }), NAV)).toEqual([]);
    if (one) expect(ruleProblems(rule({ place: { kind: 'line', from: twice, fromAt: one, to: 'CNTLR' } }), NAV)).toEqual([]);
  });
  test('each has a location in words, and they differ', () => {
    if (!one || !two) throw new Error('no name is used twice');
    expect(whereIs(CNTLR, NAV)).toMatch(/^33\.67N 83\.58W, \d+ nm [a-z-]+ of K[A-Z]{3}, ZTL$/);
    expect(whereIs(one, NAV)).not.toBe(whereIs(two, NAV));
  });
  test('the chosen place is the one used, even if the route names the other', () => {
    const nav = { ...NAV, points: { ...NAV.points, CNTLR: [...(NAV.points.CNTLR ?? []), 45, -100] } };
    const { tracker, now } = live([DEP]);
    const count = (at?: LatLon): number => flowFlights({
      tracker, rules: [{ ...RULE, place: { kind: 'fix', fix: 'CNTLR', ...(at && { at }) } }], nav, performance: PERFORMANCE, weather: { at: null, run: null }, taxiMin: { default: 10 }, arrivals: {}, keep: new Set(), choices: {}, routes: new Map(), now,
    }).flights.filter((f) => f.matches.length > 0).length;
    expect(count(CNTLR)).toBe(1);
    expect(count({ lat: 45, lon: -100 })).toBe(0);
    expect(count()).toBe(0);
  });
  test('a name with one place needs no question', () => {
    expect(ruleProblems(RULE, NAV)).toEqual([]);
  });
});

test('the miles change while a flow is running: issued times stay, the rest move, and broken ones say so', () => {
  const flights = ['A', 'B', 'C', 'D'].map((id, i) => toy({ id, from: i % 2 ? EAST : WEST }));
  const ctx = (miles: number): FlowContext => flowContext([rule({ miles, extraSec: 20 })], T0, { window });
  let state: FlowState = { ...emptyFlowState(), controls: Object.fromEntries(flights.map((f) => [f.id, { readyAt: T0 }])) };
  for (const id of ['B', 'D']) {
    const r = row(planReleases(state, flights, ctx(20)), id);
    state = issue(state, r, r.release ?? 0, window, T0);
  }
  const [before, after] = [planReleases(state, flights, ctx(20)), planReleases(state, flights, ctx(40))];
  for (const id of ['B', 'D']) {
    expect(row(before, id)).toMatchObject({ stage: 'issued', holds: 'yes' });
    expect(row(after, id)).toMatchObject({ stage: 'issued', holds: 'broken', release: row(before, id).release });
    expect(row(after, id).problems[0]).toMatch(/Too close/);
    expect(row(after, id).offer).not.toBeNull();
  }
  // The two without a release are worked out again at 40 miles: 320 s, and 140 s of window and extra.
  const at = (id: string): number => row(after, id).crossings[0]?.at ?? 0;
  expect(row(after, 'A').release).not.toBe(row(before, 'A').release);
  expect(Math.abs(at('A') - at('C'))).toBeGreaterThanOrEqual(320 + 140 - 1);
  for (const id of ['A', 'C']) for (const other of ['B', 'D']) expect(Math.abs(at(id) - at(other))).toBeGreaterThanOrEqual(320 + 140 - 1);
  // Fewer miles again, and everything fits as before.
  expect(planReleases(state, flights, ctx(20))).toEqual(before);
});
