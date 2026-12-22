import { describe, expect, test } from 'vitest';
import {
  bearingDeg, checkFlows, destination, distanceNm, EMPTY_TRACKER, emptyFlowState, emptySchedule, flowFlights, issue, magneticVariation, matchFlight, parseFeed, parseFixRadial,
  parseRoute, placeOf, planReleases, remainingRoute, schedule, smooth, SMOOTH, step, type Arriving, type FlowTraffic, type LatLon, type Route, type TrackerState,
} from '../src/index.ts';
import { flowContext, NAV, PERFORMANCE, rule } from '../../../tools/sim/flows.ts';
import { context, KATL, NETWORKS, NONE, T0 } from '../../../tools/sim/traffic.ts';
import { plan } from './helpers.ts';

/** A controller clears a flight direct, and its route becomes where it was, then the waypoint. */
const YEAR = Number(NAV.effective.slice(0, 4)) + 11 / 12;
const at = (name: string, near: LatLon = { lat: 34, lon: -85 }): LatLon => {
  const p = placeOf(name, NAV, near);
  if (!p) throw new Error(`No ${name}`);
  return p;
};
const variationOf = (fix: string): number => NAV.variation?.[fix]?.[0] ?? magneticVariation(at(fix), YEAR);
/** What a controller's system writes for a position: MCN032120. */
const frd = (fix: string, p: LatLon): string => {
  const radial = Math.round(bearingDeg(at(fix), p) - variationOf(fix) + 360) % 360;
  return `${fix}${String(radial).padStart(3, '0')}${String(Math.round(distanceNm(at(fix), p))).padStart(3, '0')}`;
};
const parse = (route: string, over: Parameters<typeof plan>[0] = {}): Route => parseRoute(plan({ departure: 'KMCO', arrival: 'KATL', route, ...over }), NAV);
const names = (r: Route): string => r.points.map((p) => p.name).join(' ');

describe('magnetic variation', () => {
  // Year, km, latitude, longitude, declination: from WMM2025_TestValues.txt, published by NOAA with the model.
  test.each([
    [2025, 28, 89, -121, -99.77], [2025.5, 22, -37, 140, 9.28], [2026.5, 44, -46, -42, -11.36], [2027, 61, 59, -77, -16.48],
    [2028, 30, -36, -64, -4.65], [2029, 95, -60, -59, 8.58], [2029.5, 18, 9, -172, 9.24],
  ])('%d, %d km, %d %d', (year, km, lat, lon, expected) => {
    expect(Math.abs(magneticVariation({ lat, lon }, year, km) - expected)).toBeLessThan(0.011);
  });
});

describe('fix, radial and distance', () => {
  test('reads the two forms given: a VOR and a waypoint', () => {
    expect(parseFixRadial('MCN032120')).toEqual({ fix: 'MCN', radialDeg: 32, nm: 120 });
    expect(parseFixRadial('THRSR008012')).toEqual({ fix: 'THRSR', radialDeg: 8, nm: 12 });
  });
  test('leaves everything else alone', () => {
    for (const t of ['MCN', 'J48', 'MCN361120', 'MCN32120', 'N0450F350', 'ABCDEF008012', '4030N05015W', 'HOBTT3', '032120']) expect(parseFixRadial(t), t).toBeNull();
  });
  test.each([['MCN032120', 'MCN', 32, 120], ['THRSR008012', 'THRSR', 8, 12]] as const)('%s is where it should be: the bearing is magnetic', (token, fix, radial, nm) => {
    const r = parse(`${token} CHPPR CHPPR1`);
    const p = r.points[1]?.position ?? { lat: 0, lon: 0 };
    expect(distanceNm(at(fix), p)).toBeCloseTo(nm, 1);
    expect(bearingDeg(at(fix), p)).toBeCloseTo((radial + variationOf(fix) + 360) % 360, 1);
    // About 5 or 6 degrees west in Georgia.
    expect(variationOf(fix)).toBeLessThan(-4);
    expect(variationOf(fix)).toBeGreaterThan(-7);
  });
  test('a VOR uses its own published variation, which can differ from today', () => {
    const p = parseRoute(plan({ departure: 'KLAX', arrival: 'KDEN', route: 'LAX090100 PGS' }), NAV).points[1]?.position ?? { lat: 0, lon: 0 };
    expect(bearingDeg(at('LAX', { lat: 34, lon: -118 }), p)).toBeCloseTo(105, 1);
    expect(magneticVariation(at('LAX', { lat: 34, lon: -118 }), YEAR)).toBeLessThan(12);
  });
});

describe('a route after a direct', () => {
  test('is understood, starts at that place, and keeps the arrival', () => {
    const p = destination(at('MCN'), 170, 60);
    const r = parse(`${frd('MCN', p)} SMAWG HOBTT3`);
    expect(r).toMatchObject({ star: 'HOBTT3', complete: true, notes: [] });
    expect(names(r)).toMatch(/^KMCO MCN\d{6} SMAWG /);
    expect(distanceNm(r.points[1]?.position ?? p, p)).toBeLessThan(1.2);
  });
  test.each(['KATL360050 GLAZR', 'KATL360050..GLAZR', 'KATL360050/N0450F350 DCT GLAZR'])('a place near the departure airport is not taken for the airport: %s', (route) => {
    expect(names(parse(route, { departure: 'KATL', arrival: 'KORD' }))).toBe('KATL KATL360050 GLAZR KORD');
  });
  test('the times do not depend on how exactly the place was written', () => {
    const p = destination(at('MCN'), 170, 60);
    const heading = (bearingDeg(p, at('SMAWG')) + 40) % 360; // still turning
    // As written, and 8 degrees out at 120 nm from another fix: about 17 nm away.
    const wrong = destination(at('MCN'), 178, 74);
    for (const x of [p, wrong]) {
      const { ahead, reason } = remainingRoute(p, heading, parse(`${frd('MCN', x)} SMAWG HOBTT3`));
      expect([ahead[0]?.name, reason]).toEqual(['SMAWG', null]);
    }
  });
  test('a place still far ahead, as a pilot may file it, is flown over', () => {
    const r = parse('MCN170060 SMAWG HOBTT3');
    const mco = r.points[0]?.position ?? { lat: 0, lon: 0 };
    expect(remainingRoute(mco, bearingDeg(mco, r.points[1]?.position ?? mco), r).ahead[0]?.name).toBe('MCN170060');
  });
  test('a place we do not know is still reported', () => {
    expect(parse('QQQQQ008012 SMAWG HOBTT3').notes.join()).toContain('Unknown point QQQQQ008012');
  });
});

/** Fly straight on for three updates, then have the plan changed. */
function live(callsign: string, arrival: string, from: LatLon, course: number, routes: string[], altitudeFt = 34000): { tracker: TrackerState; now: number; id: string }[] {
  let tracker = EMPTY_TRACKER;
  return Array.from({ length: 2 + routes.length }, (_, i) => {
    const now = T0 + i * 15;
    const time = new Date(now * 1000).toISOString();
    const p = destination(from, course, (450 * i * 15) / 3600);
    const flight_plan = {
      flight_rules: 'I', aircraft_faa: 'B738/L', aircraft_short: 'B738', departure: 'KMCO', arrival, cruise_tas: '450', altitude: '34000', deptime: '1200', enroute_time: '0130',
      remarks: '', route: routes[Math.max(0, i - 2)], revision_id: 1 + Math.max(0, i - 2),
    };
    const pilots = [{ cid: 1, callsign, latitude: p.lat, longitude: p.lon, altitude: altitudeFt, groundspeed: 450, heading: Math.round(course), last_updated: time, logon_time: '2026-12-22T09:00:00Z', flight_plan }];
    tracker = step(tracker, parseFeed({ general: { update_timestamp: time }, prefiles: [], pilots }), now);
    return { tracker, now, id: Object.keys(tracker.tracks)[0] ?? '' };
  }).slice(2);
}

describe('the flows ladder follows the route', () => {
  const R = rule({ destinations: ['KORD'], centers: ['ZTL'], place: { kind: 'fix', fix: 'GLAZR' }, miles: 20, extraSec: 0, pastNm: 50 });
  const EXACT = { earlySec: 0, lateSec: 0 };
  const GLAZR = at('GLAZR');
  const see = ({ tracker, now }: { tracker: TrackerState; now: number }): FlowTraffic =>
    flowFlights({ tracker, rules: [R], nav: NAV, performance: PERFORMANCE, weather: { at: null, run: null }, taxiMin: { default: 0 }, arrivals: {}, keep: new Set(), choices: {}, routes: new Map(), now });
  // 30 nm east of the line to JINOS, so that the filed route has a corner to cut.
  const from = destination(destination(at('JINOS'), bearingDeg(at('JINOS'), GLAZR) + 180, 60), 90, 30);
  const filed = 'JINOS Q118 BONNT VEECK5';

  test('direct to the fix of the flow: it crosses sooner, and nothing is unclear', () => {
    const [before, after] = live('OVF1', 'KORD', from, bearingDeg(from, at('JINOS')), [filed, `${frd('MCN', from)} GLAZR Q118 BONNT VEECK5`]).map((x) => ({ now: x.now, ...see(x) }));
    const [a, b] = [before?.flights[0]?.matches[0], after?.flights[0]?.matches[0]];
    if (!a || !b || !after) throw new Error('no match');
    expect(after.unclear).toEqual([]);
    expect(b.why.join()).toContain('route has GLAZR');
    expect(b.at).toBeLessThan(a.at - 30);
    expect(b.nm).toBeCloseTo(distanceNm(destination(from, bearingDeg(from, at('JINOS')), (450 * 45) / 3600), GLAZR), 0);
  });
  test('direct to a fix that misses the place: it leaves the flow at once', () => {
    const [before, after] = live('OVF1', 'KORD', from, bearingDeg(from, at('JINOS')), [filed, `${frd('MCN', from)} VXV KORD`]).map(see);
    expect(before?.flights[0]?.matches).toHaveLength(1);
    expect(after?.flights.flatMap((f) => f.matches)).toEqual([]);
  });
  test('a release that no longer fits after a direct is flagged, and the separate check agrees', () => {
    const [before, after] = live('OVF1', 'KORD', from, bearingDeg(from, at('JINOS')), [filed, `${frd('MCN', from)} GLAZR Q118 BONNT VEECK5`]);
    if (!before || !after) throw new Error('no updates');
    // A departure takes the overflight's new crossing time, which looked free before the change.
    const newTime = see(after).flights[0]?.matches[0]?.at ?? 0;
    const time = new Date(before.now * 1000).toISOString();
    const parked = { cid: 2, callsign: 'DEP', latitude: 33.6407, longitude: -84.4277, altitude: 1026, groundspeed: 0, heading: 0, last_updated: time, logon_time: '2026-12-22T09:00:00Z',
      flight_plan: { flight_rules: 'I', aircraft_faa: 'B738/L', aircraft_short: 'B738', departure: 'KATL', arrival: 'KORD', cruise_tas: '450', altitude: '34000', deptime: '1200', enroute_time: '0130', remarks: '', route: 'VARNM2 GLAZR Q118 BONNT VEECK5', revision_id: 1 } };
    const dep = see({ tracker: step(EMPTY_TRACKER, parseFeed({ general: { update_timestamp: time }, prefiles: [], pilots: [parked] }), before.now), now: before.now }).flights[0];
    if (!dep) throw new Error('no departure');
    const travel = (dep.matches[0]?.at ?? 0) - before.now;
    const release = Math.round(newTime - travel);
    const run = (x: { tracker: TrackerState; now: number }, state = emptyFlowState()) => {
      const all = [...see(x).flights, dep];
      const ctx = { ...flowContext([R], x.now, { window: EXACT, taxiMin: { default: 0 } }), alertSec: 20 };
      return { all, ctx, state, plan: planReleases(state, all, ctx) };
    };
    const row = run(before).plan.departures[0];
    if (!row) throw new Error('no row');
    const gone = run(after, issue(emptyFlowState(), row, release, EXACT, before.now));
    expect(gone.plan.departures[0]?.holds).toBe('broken');
    expect(checkFlows(gone.plan, gone.state, gone.all, gone.ctx).map((p) => p.rule)).toContain('spacing');
  });
});

describe('steadied times', () => {
  const f = (eta: number, over: Partial<Arriving> = {}): Arriving => ({
    id: 'A', callsign: 'A', cwt: 'F', notes: [], route: 'OLD', options: [{ landing: 'x', runway: '1', star: null, meterFix: null, speedSec: 0, stops: [{ point: 'RWY 1', eta, groundspeedKt: 140, leg: '', slackSec: 0 }] }], ...over,
  });
  const second = (a: Arriving, b: Arriving): { eta: number; jumped: boolean } => {
    const x = smooth(smooth({}, [a]).state, [b]);
    return { eta: x.flights[0]?.options[0]?.stops[0]?.eta ?? 0, jumped: x.jumped.has('A') };
  };
  test('a new route is believed at once, and a jump without one still has to last', () => {
    expect(second(f(3000), f(2700, { route: 'NEW' }))).toEqual({ eta: 2700, jumped: true });
    expect(second(f(3000), f(2700))).toEqual({ eta: 3000, jumped: false });
    expect(second(f(3000), f(2990)).eta).toBeCloseTo(3000 - SMOOTH.share * 10, 0);
  });
  test('the first guess gives way as soon as the direction is known', () => {
    expect(second(f(1700, { unsure: true }), f(2900))).toEqual({ eta: 2900, jumped: true });
  });
});

describe('the arrivals ladder follows the route', () => {
  const network = NETWORKS.KATL ?? { points: {}, byName: {} };
  const arriving = ({ tracker, now, id }: { tracker: TrackerState; now: number; id: string }) => {
    const track = tracker.tracks[id];
    if (!track) throw new Error('no track');
    return matchFlight(track, KATL.landings.filter((l) => l.id === KATL.landings[0]?.id), { airport: KATL, network, nav: NAV, performance: PERFORMANCE, weather: { at: null, run: null }, now });
  };
  test('direct to a later fix of the arrival: an earlier landing time and the same meter fix', () => {
    const star = NAV.procedures.KATL?.stars.HOBTT;
    const [entry, first] = Object.entries(star?.transitions ?? {}).map(([n, points]) => [n, points[0] ?? n] as const).toSorted((a, b) => distanceNm(at(b[1]), at('SMAWG')) - distanceNm(at(a[1]), at('SMAWG')))[0] ?? ['', ''];
    const start = destination(at(first), (bearingDeg(at(first), at('SMAWG')) + 90) % 360, 40);
    const [before, after] = live('ARR1', 'KATL', start, bearingDeg(start, at(first)), [`${entry} HOBTT3`, `${frd('MCN', start)} SMAWG HOBTT3`]);
    if (!before || !after) throw new Error('no updates');
    const [a, b] = [arriving(before), arriving(after)];
    expect(b.options[0]?.meterFix).toBe(a.options[0]?.meterFix);
    expect(b.options[0]?.meterFix).toBeTruthy();
    expect(b.notes).not.toContain('Off route');
    expect(b.notes.join()).not.toMatch(/Unknown point/);
    const landing = (x: typeof a): number => x.options[0]?.stops.at(-1)?.eta ?? 0;
    expect(landing(b)).toBeLessThan(landing(a) - 30);
    // And the schedule moves with it.
    const one = schedule(emptySchedule(before.now), [a], NONE, context(KATL, before.now));
    const two = schedule(one, [b], NONE, context(KATL, after.now));
    const sta = (s: typeof one): number => Object.values(s.slots)[0]?.stops.at(-1)?.sta ?? 0;
    expect(sta(two)).toBeLessThan(sta(one) - 30);
  });
  test('a flight off its route is not frozen on the first reading, when its direction is not known', () => {
    const start = destination(at('SMAWG'), 110, 190);
    const p = { cid: 1, callsign: 'ARR1', latitude: start.lat, longitude: start.lon, altitude: 34000, groundspeed: 450, heading: 271, last_updated: new Date(T0 * 1000).toISOString(), logon_time: '2026-12-22T09:00:00Z',
      flight_plan: { flight_rules: 'I', aircraft_faa: 'B738/L', aircraft_short: 'B738', departure: 'KJAX', arrival: 'KATL', cruise_tas: '450', altitude: '34000', deptime: '1200', enroute_time: '0100', remarks: '', route: 'BEORN HOBTT3', revision_id: 1 } };
    const tracker = step(EMPTY_TRACKER, parseFeed({ general: { update_timestamp: p.last_updated }, prefiles: [], pilots: [p] }), T0);
    const flight = arriving({ tracker, now: T0, id: Object.keys(tracker.tracks)[0] ?? '' });
    expect(flight.unsure).toBe(true);
    const ctx = context(KATL, T0);
    // Straight to the airport it would be inside the freeze.
    expect(schedule(emptySchedule(T0), [{ ...flight, unsure: false }], NONE, ctx).slots[0]?.state).toBe('frozen');
    expect(schedule(emptySchedule(T0), [flight], NONE, ctx).slots[0]?.state).toBe('planned');
  });
});
