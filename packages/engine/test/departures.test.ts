import { describe, expect, test } from 'vitest';
import {
  atisDepartures, bearingDeg, departureGroups, destination, distanceNm, EMPTY_TRACKER, flowFlights, parseFeed, parseRoute, placeOf, ruleProblems, runwaysInUse, step,
  type FeedSnapshot, type FlightPlan, type FlowInputs, type FlowRule, type FlowTraffic, type LatLon, type PilotReport, type TrackerState,
} from '../src/index.ts';
import { NAV, PERFORMANCE, rule } from '../../../tools/sim/flows.ts';
import { feed, pilot, plan, T0 } from './helpers.ts';

const spot = (icao: string): LatLon => {
  const a = NAV.airports[icao] ?? NAV.world?.[icao];
  if (!a) throw new Error(`No ${icao}`);
  return { lat: a[0], lon: a[1] };
};
const names = (over: Partial<FlightPlan>, departing?: string[]): string => parseRoute(plan(over), NAV, departing && { departing }).points.map((p) => p.name).join(' ');
const see = (tracker: TrackerState, r: FlowRule, now: number, over: Partial<FlowInputs> = {}): FlowTraffic => flowFlights({
  tracker, rules: [r], nav: NAV, performance: PERFORMANCE, weather: { at: null, run: null }, taxiMin: { default: 0 }, arrivals: {}, keep: new Set(), choices: {}, routes: new Map(), now, ...over,
});
const parked = (over: Partial<FlightPlan>, at: LatLon): PilotReport => pilot({ callsign: 'TST1', position: at, altitudeFt: 1026, groundspeedKt: 0, plan: plan(over) });
const PHIIL = { departure: 'KATL', arrival: 'KCLT', route: 'PHIIL3 PHIIL CNTLR JONZE8' };

describe('the PHIIL3 departure from KATL, by runway', () => {
  // From the FAA chart: runway, then the fixes.
  test.each([
    [['08L', '08R'], 'RONII IGEBE'], [['09L', '09R'], 'LIDAS ERWIN'], [['10'], 'GRITZ DDUBB'],
    [['26L', '26R'], 'MPASS ZELAN SMOGG'], [['27L', '27R'], 'FUTBL ZALLE GGOLF MCKLS'], [['28'], 'WLSON ZALLE GGOLF MCKLS'],
  ])('%s', (runways, fixes) => {
    expect(names(PHIIL, runways)).toMatch(new RegExp(`^KATL ${fixes} PHIIL CNTLR `));
  });
  test('without a runway only the shared part is used', () => {
    expect(names(PHIIL)).toMatch(/^KATL PHIIL CNTLR /);
  });
  test('going west takes 3 to 5 minutes longer to PHIIL than going east', () => {
    const over = rule({ destinations: ['KCLT'], place: { kind: 'fix', fix: 'PHIIL' } });
    const tracker = step(EMPTY_TRACKER, feed(T0, parked(PHIIL, spot('KATL'))), T0);
    const time = (runways: string[]): number => (see(tracker, over, T0, { departing: { KATL: { runways, from: 'ATIS' } } }).flights[0]?.matches[0]?.at ?? NaN) - T0;
    const [east, west] = [time(['08L', '09R']), time(['26L', '27R'])];
    expect((west - east) / 60).toBeGreaterThan(3);
    expect((west - east) / 60).toBeLessThan(5);
    // The runway entered for one flight counts before that of the airport.
    const own = see(tracker, over, T0, { departing: { KATL: { runways: ['26L'], from: 'ATIS' } }, runways: { 'TST1|1': '09L' } }).flights[0];
    expect(own?.sid).toEqual({ code: 'PHIIL3', runways: ['09L', '09R'] });
  });
  test('once in the air, the branch it is really on counts and not what the airport is doing', () => {
    const over = rule({ destinations: ['KCLT'], place: { kind: 'fix', fix: 'PHIIL' } });
    const roll = (nm: number, kt: number, at: number): FeedSnapshot => feed(at, pilot({ callsign: 'TST1', position: destination(spot('KATL'), 270, nm), altitudeFt: 1026 + nm * 500, groundspeedKt: kt, reportedAt: at, plan: plan(PHIIL) }));
    let tracker = EMPTY_TRACKER;
    for (const [nm, kt, at] of [[0, 0, T0], [0.7, 150, T0 + 30], [2, 190, T0 + 60]] as const) tracker = step(tracker, roll(nm, kt, at), at);
    expect(tracker.tracks['TST1|1']?.tookOff?.deg).toBeCloseTo(270, 0);
    const west = see(tracker, over, T0 + 60, { departing: { KATL: { runways: ['09L'], from: 'you' } } }).flights[0];
    // 60 nm and more to fly, though PHIIL is 40 nm away.
    expect(west?.matches[0]?.nm).toBeGreaterThan(55);
  });
});

describe('which way an airport departs', () => {
  const tracker = (departing: Record<string, string[]> = {}): TrackerState => ({ ...EMPTY_TRACKER, publishedAt: T0, departing });
  const wind = (from: number, kt: number) => () => ({ u: -kt * Math.sin((from * Math.PI) / 180), v: -kt * Math.cos((from * Math.PI) / 180), tempK: 280 });
  const west = ['26L', '26R', '27L', '27R', '28'];

  test.each([
    ['DEPG RWYS 26L AND 27R.', '26L 27R'], ['SIMUL INSTR DEPARTURES IN PROG RWYS 24 AND 25', '24 25'], ['LNDG AND DEPG RWY 34 L/R', '34L 34R'],
    ['LANDING AND DEPARTING RUNWAYS 03 LEFT, 03 RIGHT.', '03L 03R'], ['LDG/DEPTG RWY 8L, RWY 10', '08L 10'], ['DEPG RWY 9L. ILS RWY 8L APCH IN USE', '09L'],
    ['DEPARTING RUNWAY TWO SIX LEFT AND RUNWAY TWO SEVEN RIGHT', '26L 27R'],
    ['CRANE 885 FEET FROM THE DEPARTURE END OF RWY 32', ''], ['ILS RWY 26R APCH IN USE. DEP FREQ 125.65', ''], ['RWY 20L DEPTS TURN LEFT 15 DEGREES', ''],
  ])('reads "%s"', (text, runways) => {
    expect(atisDepartures(text).join(' ')).toBe(runways);
  });
  test('the feed keeps only the runways of an ATIS, and the departure one goes first', () => {
    const atis = (callsign: string, line: string): object => ({ callsign, cid: 1, name: 'A Person', text_atis: [line] });
    const f = parseFeed({ general: { update_timestamp: '2026-12-22T23:00:00Z' }, pilots: [], atis: [atis('KDFW_D_ATIS', 'DEPG RWYS 17R, 18L'), atis('KDFW_A_ATIS', 'LDG AND DEPG RWY 13L'), atis('KATL_ATIS', 'hello')] });
    expect(f.departing).toEqual({ KDFW: ['17R', '18L'] });
    expect(JSON.stringify(f)).not.toContain('Person');
  });
  test('a controller, then the ATIS, then a takeoff, then the wind', () => {
    const took = { ...tracker(), tracks: { A: { report: pilot({ plan: plan({ departure: 'KATL' }) }), trackDeg: 90, verticalSpeedFpm: 0, hasFlown: true, jumped: false, lostAt: null, tookOff: { deg: 90, at: T0 - 600 } } } };
    const said = { ...took, departing: { KATL: ['26L', '27R'] } };
    expect(runwaysInUse('KATL', NAV, said, ['10'], wind(270, 20), T0)).toEqual({ runways: ['10'], from: 'you' });
    expect(runwaysInUse('KATL', NAV, said, undefined, wind(90, 20), T0)).toEqual({ runways: ['26L', '27R'], from: 'ATIS' });
    expect(runwaysInUse('KATL', NAV, took, undefined, wind(270, 20), T0)).toEqual({ runways: ['08L', '08R', '09L', '09R', '10'], from: 'takeoffs' });
    expect(runwaysInUse('KATL', NAV, took, undefined, wind(270, 20), T0 + 3600)).toEqual({ runways: west, from: 'wind' });
    expect(runwaysInUse('KATL', NAV, tracker(), undefined, wind(270, 3), T0)).toBeNull();
  });
  test('the choices are named by where they point', () => {
    expect(departureGroups(NAV, 'KATL').map((g) => g.name)).toEqual(['East: 8, 9, 10', 'West: 26, 27, 28']);
    expect(departureGroups(NAV, 'EGLL')).toEqual([]);
  });
});

describe('airports outside the US', () => {
  test('a flow can go to one, and the route is followed as far as the FAA data goes', () => {
    expect(ruleProblems(rule({ destinations: ['EGLL', 'CYYZ'], place: { kind: 'fix', fix: 'MERIT' } }), NAV)).toEqual([]);
    expect(ruleProblems(rule({ destinations: ['ZZZZ'] }), NAV).join()).toContain('ZZZZ is not an airport we know');
    const r = parseRoute(plan({ departure: 'KJFK', arrival: 'EGLL', route: 'MERIT HFD PUT BOS QQQQQ 50N050W 52N040W LIMRI XETBO NOSUCH1' }), NAV);
    expect(r).toMatchObject({ complete: false, startsLate: false });
    expect(r.points.map((p) => p.name).join(' ')).toMatch(/^KJFK MERIT HFD PUT BOS 50N050W 52N040W .*EGLL$/);
    expect(parseRoute(plan({ departure: 'KSEA', arrival: 'CYYC', route: 'SEA ALPSE YDC QQQQQ QQQQR IGVEP7' }), NAV)).toMatchObject({ complete: true, notes: ['Route not known after YDC'] });
  });
  test('a familiar name on the other side of the world is not used', () => {
    // JORDY is off Australia here. The FAA data has only the one in Iowa.
    const r = parseRoute(plan({ departure: 'KLAX', arrival: 'YMML', route: 'DINTY 2900N12500W QQQQQ JORDY QQQQR' }), NAV);
    expect(r.points.map((p) => p.name)).not.toContain('JORDY');
    expect(r.notes.join()).toContain('Route not known after 2900N12500W');
  });

  const R = rule({ destinations: ['KDFW'], place: { kind: 'fix', fix: 'LIT' } });
  const route = 'QQQQQ QQQQR LIT';
  test('from an airport only OurAirports has: a straight line from there to the first known point', () => {
    const tracker = step(EMPTY_TRACKER, feed(T0, parked({ departure: 'LFPG', route }, spot('LFPG'))), T0);
    const { flights: [f] } = see(tracker, R, T0);
    const lit = placeOf('LIT', NAV, spot('KDFW'));
    if (!f || !lit) throw new Error('no flight');
    expect(f.matches[0]?.nm).toBeCloseTo(distanceNm(spot('LFPG'), lit), 0);
  });
  test('from an airport in no list: a straight line from where the aircraft is', () => {
    const at = { lat: 48, lon: -100 };
    const tracker = step(EMPTY_TRACKER, feed(T0, parked({ departure: 'ZZZZ', route }, at)), T0);
    const lit = placeOf('LIT', NAV, spot('KDFW'));
    const { flights: [f], unclear } = see(tracker, R, T0);
    if (!f || !lit) throw new Error('no flight');
    expect(unclear).toEqual([]);
    expect(f.matches[0]?.nm).toBeCloseTo(distanceNm(at, lit), 0);
  });
  test('in the air, before the known part: a line from the aircraft to the first known point', () => {
    const at = { lat: 45, lon: -60 };
    const p = (t: number, from: LatLon): FeedSnapshot => feed(t, pilot({ callsign: 'TST1', position: from, reportedAt: t, plan: plan({ departure: 'LFPG', route }) }));
    const tracker = step(step(EMPTY_TRACKER, p(T0, at), T0), p(T0 + 30, destination(at, 200, 3.75)), T0 + 30);
    const lit = placeOf('LIT', NAV, spot('KDFW'));
    const { flights: [f] } = see(tracker, R, T0 + 30);
    if (!f || !lit) throw new Error('no flight');
    expect(f.matches[0]?.nm).toBeCloseTo(distanceNm(destination(at, 200, 3.75), lit), 0);
  });
  test('even if it happens to point at a later fix, while it is still far away', () => {
    const at = { lat: 45, lon: -60 };
    const deg = bearingDeg(at, spot('KDFW'));
    const p = (t: number, from: LatLon): FeedSnapshot => feed(t, pilot({ callsign: 'TST1', position: from, reportedAt: t, plan: plan({ departure: 'LFPG', route: 'QQQQQ PHIIL LIT' }) }));
    const tracker = step(step(EMPTY_TRACKER, p(T0, at), T0), p(T0 + 30, destination(at, deg, 3.75)), T0 + 30);
    const { flights, unclear } = see(tracker, rule({ destinations: ['KDFW'], place: { kind: 'fix', fix: 'PHIIL' } }), T0 + 30);
    expect(unclear).toEqual([]);
    expect(flights[0]?.matches).toHaveLength(1);
  });
});
