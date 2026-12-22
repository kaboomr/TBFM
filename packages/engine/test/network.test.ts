import { describe, expect, test } from 'vitest';
import { joins, matchFlight, starPaths, type AirportConfig, type LatLon, type Track } from '../src/index.ts';
import { loadPerformance } from '../../../tools/navdata/load.ts';
import { destination, placeOf, bearingDeg } from '../src/index.ts';
import { plan, T0 } from './helpers.ts';
import { KATL, KDFW, NAV, NETWORKS } from '../../../tools/sim/traffic.ts';

const performance = loadPerformance();
const joinsOf = (airport: AirportConfig, star: string): string[] => {
  const s = NAV.procedures[airport.icao]?.stars[star];
  return s ? joins(starPaths(s).filter((p) => p.name)).map((j) => j.fix) : [];
};

/** A flight 5 nm after `from`, on the way to `to`. */
function tracked(airport: AirportConfig, route: string, from: string, to: string, over: Parameters<typeof plan>[0] = {}): Track {
  const [a, b] = [from, to].map((n) => placeOf(n, NAV, airport.position.value) ?? { lat: 0, lon: 0 }) as [LatLon, LatLon];
  const trackDeg = bearingDeg(a, b);
  const p = plan({ departure: 'KMSY', arrival: airport.icao, route, ...over });
  return {
    report: { id: 'X|1', callsign: 'X', position: destination(a, trackDeg, 5), altitudeFt: 24000, groundspeedKt: 400, reportedAt: T0, plan: p },
    trackDeg, verticalSpeedFpm: 0, hasFlown: true, jumped: false, lostAt: null,
  } as Track;
}
const match = (airport: AirportConfig, track: Track, landing: string): ReturnType<typeof matchFlight> =>
  matchFlight(track, airport.landings.filter((l) => l.id === landing), {
    airport, network: NETWORKS[airport.icao] ?? { points: {}, byName: {} }, nav: NAV, performance, weather: { at: null, run: null }, now: T0,
  });
const places = (m: ReturnType<typeof matchFlight>, i = 0): string[] => (m.options[i]?.stops ?? []).map((s) => s.point);

describe('where transitions join', () => {
  test('KATL joins are the ones on the charts', () => {
    expect(joinsOf(KATL, 'HOBTT')).toEqual(expect.arrayContaining(['AZZOG', 'SMAWG']));
    expect(joinsOf(KATL, 'GNDLF')).toEqual(expect.arrayContaining(['AZZOG', 'SMAWG']));
    expect(joinsOf(KATL, 'JJEDI')).toEqual(expect.arrayContaining(['LAYUH', 'NEWHP', 'JJEDI']));
    expect(joinsOf(KATL, 'SITTH')).toEqual(expect.arrayContaining(['LAYUH', 'NEWHP', 'SITTH']));
    expect(joinsOf(KATL, 'ONDRE')).toContain('STRWY');
    expect(joinsOf(KATL, 'OZZZI')).toContain('WINNG');
  });

  test.each([KATL, KDFW])('$icao: every STAR has a meter fix that all its transitions cross, at or after their last join', (airport) => {
    const network = NETWORKS[airport.icao];
    const stars = NAV.procedures[airport.icao]?.stars ?? {};
    expect(Object.keys(airport.stars).sort()).toEqual(Object.keys(stars).sort());
    for (const [name, config] of Object.entries(airport.stars)) {
      const star = stars[name];
      if (!star) continue;
      expect(network?.byName[config.meterFix], name).toBeDefined();
      // WILBR1 crosses SEEVR without naming it. Its own join is checked separately.
      if (name === 'WILBR') continue;
      for (const path of starPaths(star)) expect(path.points, `${name}.${path.name}`).toContain(config.meterFix);
      const before = (p: string[]): string[] => p.slice(0, p.indexOf(config.meterFix) + 1);
      const own = joins(Object.entries(star.transitions).map(([n, points]) => ({ name: n, points })));
      for (const { fix } of own) {
        for (const path of starPaths(star).filter((p) => p.points.includes(fix))) expect(before(path.points), `${name}: ${fix}`).toContain(fix);
      }
    }
  });

  test('every join is a place where spacing is checked', () => {
    for (const airport of [KATL, KDFW]) {
      for (const star of Object.keys(airport.stars)) {
        for (const fix of joinsOf(airport, star)) expect(NETWORKS[airport.icao]?.byName[fix], `${star} ${fix}`).toBeDefined();
      }
    }
  });

  test('SITTH and JJEDI are one place, and the four KATL merges after the meter fixes are checked', () => {
    const byName: Record<string, string> = NETWORKS.KATL?.byName ?? {};
    expect(byName.SITTH).toBe(byName.JJEDI);
    for (const fix of ['RAIIN', 'EAGYL', 'NAVVY', 'POSEY', 'GAASS', 'FRYES']) expect(byName[fix], fix).toBe(fix);
  });
});

describe('matching a flight', () => {
  test('KATL south-west: SMAWG is the meter fix in both directions', () => {
    const west = match(KATL, tracked(KATL, 'BEORN HOBTT3', 'BEORN', 'STRDR'), 'W3');
    const east = match(KATL, tracked(KATL, 'BEORN GNDLF3', 'BEORN', 'STRDR'), 'E3');
    expect(places(west).slice(0, 3)).toEqual(['AZZOG', 'SMAWG', 'HOBTT']);
    expect(places(east).slice(0, 3)).toEqual(['AZZOG', 'SMAWG', 'GNDLF']);
    for (const m of [west, east]) expect(m.options.every((o) => o.meterFix === 'SMAWG')).toBe(true);
  });

  test('wrong direction filed: uses the STAR of the active direction, and says so', () => {
    const m = match(KATL, tracked(KATL, 'LAYUH SITTH3', 'MELNM', 'LAYUH'), 'W3');
    expect(m.options[0]?.star).toBe('JJEDI4');
    expect(m.notes).toContain('Filed SITTH3, using JJEDI4 for this landing direction');
  });

  test('already on the old STAR after a flow change: keeps it, in the same sequence', () => {
    // Past LAYUH on the leg only SITTH3 has, now landing west.
    const kept = match(KATL, tracked(KATL, 'LAYUH SITTH3', 'LAYUH', 'SITTH'), 'W3');
    const fresh = match(KATL, tracked(KATL, 'LAYUH JJEDI4', 'MELNM', 'LAYUH'), 'W3');
    expect(kept.options[0]?.star).toBe('SITTH3');
    expect(kept.notes).toContain('Already on SITTH3, which is not for landing west');
    expect(kept.options[0]?.meterFix).toBe(fresh.options[0]?.meterFix);
    expect(kept.options.map((o) => o.runway)).toEqual(['26R', '27L', '28']);
  });

  test('an old STAR number still matches', () => {
    const m = match(KATL, tracked(KATL, 'BEORN HOBTT2', 'BEORN', 'STRDR'), 'W3');
    expect(m.options[0]?.meterFix).toBe('SMAWG');
    expect(m.notes).toContain('Filed HOBTT2, current is HOBTT3');
  });

  test('no STAR: matched by position if it passes a meter fix, otherwise a runway time only', () => {
    const near = match(KATL, tracked(KATL, 'BEORN STRDR SMAWG', 'BEORN', 'STRDR', { aircraftType: 'DH8D' }), 'W3');
    expect(near.options[0]?.meterFix).toBe('SMAWG');
    // From due north, between the corners.
    const t = tracked(KATL, 'DCT', 'BEORN', 'STRDR', { departure: 'KCVG' });
    const north = { ...t, trackDeg: 180, report: { ...t.report, position: destination(KATL.position.value, 0, 90) } };
    const far = match(KATL, north, 'W3');
    expect(places(far)).toEqual(['RWY 26R']);
    expect(far.notes).toContain('No meter fix: takes a runway time only');
  });

  test('CQY3 crosses BEREE and UKW8 crosses VKTRY, though neither names it in every branch', () => {
    expect(places(match(KDFW, tracked(KDFW, 'IAH CQY3', 'IAH', 'CRIED'), 'S3'))).toEqual(expect.arrayContaining(['CQY', 'BEREE']));
    expect(places(match(KDFW, tracked(KDFW, 'SPS UKW8', 'SPS', 'HUNKI'), 'S3'))).toEqual(expect.arrayContaining(['UKW', 'VKTRY']));
  });

  test('WILBR1 shares SEEVR and BRDJE with the jet STARs', () => {
    expect(places(match(KDFW, tracked(KDFW, 'TXK WILBR1', 'TXK', 'GLOVE'), 'S3'))).toEqual(expect.arrayContaining(['OKUCI', 'SEEVR', 'WILBR', 'BRDJE']));
  });

  test('a prop that filed YEAGR4 while landing north goes to the prop STAR with its transition', () => {
    expect(match(KDFW, tracked(KDFW, 'AEX YEAGR4', 'AEX', 'TURNN'), 'N3').options[0]?.star).toBe('CQY3');
  });

  test('nothing usable: no options, always with a reason', () => {
    const t = tracked(KATL, 'BEORN HOBTT3', 'BEORN', 'STRDR');
    const m = match(KATL, { ...t, report: { ...t.report, plan: null } }, 'W3');
    expect(m).toMatchObject({ options: [], notes: ['No flight plan'] });
  });
});

test.each([KATL, KDFW])('$icao: whatever STAR and fix a pilot files, no flight is given the same place twice', (airport) => {
  for (const [star, config] of Object.entries(airport.stars)) {
    for (const fix of [config.meterFix, ...(config.check ?? [])]) {
      const at = placeOf(fix, NAV, airport.position.value) ?? airport.position.value;
      const track = tracked(airport, `DCT ${fix} ${star}9`, fix, fix);
      // Well out on the same side of the airport, flying to the fix.
      track.report.position = destination(at, bearingDeg(airport.position.value, at), 150);
      track.trackDeg = bearingDeg(track.report.position, at);
      for (const landing of airport.landings) {
        for (const option of match(airport, track, landing.id).options) {
          const points = option.stops.map((s) => s.point);
          expect(new Set(points).size, `${fix} ${star} landing ${landing.id}: ${points.join(' ')}`).toBe(points.length);
        }
      }
    }
  }
});
