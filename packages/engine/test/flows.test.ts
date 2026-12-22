import { describe, expect, test } from 'vitest';
import { directionsKnown, EMPTY_TRACKER, inCenter, matchRule, parseRoute, ruleProblems, type FlightPlan, type FlowPlace, type FlowRule, type FlowSubject, type MatchResult } from '../src/index.ts';
import { DEPARTURES, NAV, OVER, realPath, rule } from '../../../tools/sim/flows.ts';

const subject = (departure: string, route: string, over: Partial<FlowSubject> & { arrival?: string; type?: string } = {}): FlowSubject => {
  const { motion, plan } = realPath({ departure, route, ...(over.arrival && { arrival: over.arrival }) }, over.type ?? 'B738');
  return { callsign: 'TEST1', plan, engine: 'jet', route: parseRoute(plan, NAV), motion, airborne: false, ...over };
};
const [ATL, IAH] = [subject('KATL', DEPARTURES[0]?.route ?? ''), subject('KIAH', OVER[0]?.route ?? '')];
const why = (m: MatchResult): string => (m && 'match' in m ? m.match.why.join(' · ') : m ? `unclear: ${m.unclear}` : 'no');
const test1 = (over: Partial<FlowRule>, s = ATL): string => why(matchRule(rule({ place: { kind: 'fix', fix: 'CNTLR' }, ...over }), s, NAV));

describe('center boundaries', () => {
  const airport = (icao: string): { lat: number; lon: number } => ({ lat: NAV.airports[icao]?.[0] ?? 0, lon: NAV.airports[icao]?.[1] ?? 0 });
  test.each([['KATL', 'ZTL'], ['KCLT', 'ZTL'], ['KBHM', 'ZTL'], ['KDFW', 'ZFW'], ['KMCO', 'ZJX'], ['KMEM', 'ZME'], ['KJFK', 'ZNY'], ['KLAX', 'ZLA']])('%s is in %s and no other', (icao, center) => {
    const all = Object.keys(NAV.centers ?? {}).filter((c) => inCenter(airport(icao), 0, c, NAV.centers ?? {}));
    expect(all).toEqual([center]);
  });
});

describe('which flights a rule covers', () => {
  test('the reasons are given', () => {
    expect(test1({ centers: ['ZTL'] })).toBe('To KCLT · departs KATL in ZTL · route has CNTLR');
    expect(test1({ centers: ['ZTL'] }, IAH)).toBe('To KCLT · transits ZTL · route has CNTLR');
  });
  test('transits, departs from, or either', () => {
    expect(test1({ centers: ['ZTL'], centerUse: 'transits' })).toBe('no');
    expect(test1({ centers: ['ZTL'], centerUse: 'departs' }, IAH)).toBe('no');
    expect(test1({ centers: ['ZHU'], centerUse: 'departs' }, IAH)).toContain('departs KIAH in ZHU');
    expect(test1({ centers: ['ZNY'] })).toBe('no');
  });
  test('destination, departure airport, type and altitude filters', () => {
    expect(test1({ destinations: ['KMCO'] })).toBe('no');
    expect(test1({ departures: ['KBHM'] })).toBe('no');
    expect(test1({ types: ['JET'] })).not.toBe('no');
    expect(test1({ types: ['TURBOPROP', 'A320'] })).toBe('no');
    expect(test1({ highestFt: 15000 })).toBe('no');
    expect(test1({ types: ['JET'] }, { ...ATL, plan: { ...ATL.plan, aircraftType: '' }, engine: null })).toBe('unclear: Aircraft type missing is not known');
  });
  test('only while the rule is on', () => {
    const at = 1594; // about when it is there, from takeoff at zero
    expect(test1({ from: at + 3600 })).toBe('no');
    expect(test1({ to: 60 })).toBe('no');
    expect(test1({ from: 0, to: at + 3600 })).not.toBe('no');
  });
  test('a fix the route does not name but passes', () => {
    const direct = subject('KMGM', 'EVRRR JONZE8');
    expect(test1({ place: { kind: 'fix', fix: 'CNTLR' } }, direct)).toMatch(/passes \d\.\d nm from CNTLR|unclear: Passes \d+ nm from CNTLR/);
  });
  test('a route that passes nearby, or is not understood, is listed as unclear and not dropped', () => {
    expect(test1({ place: { kind: 'fix', fix: 'AHN' } })).toMatch(/unclear: Passes \d+ nm from AHN/);
    const odd = subject('KATL', 'QQQQQ ZZZZZ');
    expect(test1({}, odd)).toMatch(/unclear: .*not fully understood/);
    expect(test1({}, { ...ATL, motion: null })).toMatch(/^unclear/);
  });
  test('an airborne flight that seems to skip the fix is listed until it is past it', () => {
    const { motion, plan } = IAH;
    if (!motion) throw new Error('no path');
    const from = (name: string): FlowSubject => {
      const [start, next] = [motion.names.indexOf('BESTT') - 1, motion.names.indexOf(name)];
      const cut = <T,>(list: T[]): T[] => [...list.slice(start, start + 1), ...list.slice(next)];
      return { ...IAH, plan, airborne: true, motion: { nm: cut(motion.nm), at: cut(motion.at), time: cut(motion.time), kt: cut(motion.kt), ft: cut(motion.ft), names: cut(motion.names) } };
    };
    // As if cleared straight to JONZE from before BESTT. Its path no longer passes CNTLR.
    const direct = from('JONZE');
    expect(test1({ place: { kind: 'fix', fix: 'BESTT' } }, direct)).toMatch(/route has|passes/);
    const early = { ...direct, motion: { ...(direct.motion ?? motion), at: [{ lat: 34.3, lon: -88.3 }, ...(direct.motion?.at.slice(1) ?? [])] } };
    expect(test1({}, early)).toBe('unclear: Filed over CNTLR, but it is heading for JONZE');
    expect(test1({ place: { kind: 'boundary', leaving: 'ZME', entering: 'ZTL' } }, early)).not.toBe('no');
    const past = { ...early, motion: { ...early.motion, at: [{ lat: 34.6, lon: -82.6 }, ...early.motion.at.slice(1)] } };
    expect(test1({}, past)).not.toContain('Filed over');
  });
  test('a line, and a boundary between centers', () => {
    const line: FlowPlace = { kind: 'line', from: '3600N08400W', to: '3200N08100W' };
    expect(ruleProblems(rule({ place: line }), NAV)).toEqual([]);
    expect(test1({ place: line })).toContain('crosses the line');
    const west = subject('KATL', 'YUYUN BEREE3', { arrival: 'KDFW' });
    const out = test1({ destinations: ['KDFW'], place: { kind: 'boundary', leaving: 'ZTL', entering: 'ZME' } }, west);
    const south = test1({ destinations: ['KDFW'], place: { kind: 'boundary', leaving: 'ZTL', entering: 'ZHU' } }, west);
    expect([out, south].filter((x) => x.includes('goes from ZTL into'))).toHaveLength(1);
    expect(test1({ destinations: ['KDFW'], place: { kind: 'boundary', leaving: 'ZME', entering: 'ZTL' } }, west)).toBe('no');
  });
  test('streams: by route, engine and altitude band, and in both bands near the edge', () => {
    const streams = (over: Partial<FlowRule>, s = ATL): string[] => {
      const m = matchRule(rule({ place: { kind: 'fix', fix: 'CNTLR' }, ...over }), s, NAV);
      return m && 'match' in m ? m.match.streams : [];
    };
    expect(streams({ streams: 'route' })).toEqual(['via PHIIL']);
    expect(streams({ streams: 'route' }, IAH)).toEqual(['via BESTT']);
    expect(streams({ streams: 'engine' })).toEqual(['jets']);
    expect(streams({ streams: 'engine' }, { ...ATL, engine: null })).toEqual(['jets', 'props']);
    expect(streams({ streams: 'altitude', bandsFt: [24000] }, IAH)).toEqual(['band 2']);
    expect(streams({ streams: 'altitude', bandsFt: [33000] }, IAH)).toEqual(['band 1', 'band 2']);
  });
  test('a bad rule says what is wrong', () => {
    const bad = ruleProblems(rule({ destinations: ['CLT'], centers: ['ZZZ'], place: { kind: 'fix', fix: 'NOPE' }, miles: 0 }), NAV);
    expect(bad).toHaveLength(4);
  });
  const plan: FlightPlan = ATL.plan;
  test('names that exist on every object are not mistaken for data', () => {
    expect(ruleProblems(rule({ destinations: ['constructor'] }), NAV)).toHaveLength(1);
    expect(matchRule(rule({ centers: ['toString'] }), { ...ATL, plan }, NAV)).toBeNull();
  });
});

test('no times are given until most flights have been seen twice', () => {
  const track = (trackDeg: number | null, groundspeedKt = 450) => ({ trackDeg, lostAt: null, report: { groundspeedKt } });
  const known = (...tracks: ReturnType<typeof track>[]): boolean => directionsKnown({ ...EMPTY_TRACKER, tracks: Object.fromEntries(tracks.entries()) } as unknown as typeof EMPTY_TRACKER);
  expect(known(track(null), track(null))).toBe(false);
  expect(known(track(null), track(90), track(180))).toBe(true);
  expect(known(track(null, 0), track(90))).toBe(true);
});
