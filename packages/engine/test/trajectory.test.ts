import { describe, expect, it } from 'vitest';
import {
  bearingDeg, casToTas, destination, distanceNm, fly, parseRoute, performanceFor, predict, predictFromTakeoff, remainingRoute, standardTempK, stillAir,
  type FlightState, type LatLon, type Prediction, type Route, type RoutePoint, type Track, type Weathered, type WeatherAt,
} from '../src/index.ts';
import { pilot, plan, T0 } from './helpers.ts';
import { loadNav, loadPerformance } from '../../../tools/navdata/load.ts';

const nav = loadNav();
const data = loadPerformance();
const b738 = performanceFor('B738', data);
const calm: WeatherAt = (_, alt) => stillAir(alt);
const calmAir: Weathered = { at: calm, run: T0 };
const ORIGIN = { lat: 35, lon: -100 };
const east = (nm: number): LatLon => destination(ORIGIN, 90, nm);
const point = (name: string, nm: number, limit?: RoutePoint['limit']): RoutePoint => ({ name, position: east(nm), ...(limit && { limit }) });

const cruise = (over: Partial<FlightState> = {}): FlightState => ({
  at: T0, altitudeFt: 35000, departureFt: null, mayClimb: false, cruiseAltitudeFt: 35000, cruiseTasKt: 450, cruiseNoWindKt: 450, speedRatio: 1, speedFactor: 1, ...over,
});

describe('fly', () => {
  it('takes distance / speed in level flight: 225 nm at 450 kt is 30 minutes', () => {
    const { crossings } = fly([point('A', 0), point('B', 225), point('C', 900)], cruise(), b738, data.terminal, 0, calm);
    expect((crossings[0]?.eta ?? 0) - T0).toBeCloseTo(1800, 3);
  });
  it('adds a tailwind: 225 nm at 450 + 50 kt is 27 minutes', () => {
    const wind: WeatherAt = (p, alt) => {
      const course = bearingDeg(p, east(225)) * (Math.PI / 180); // keep it a pure tailwind along the great circle
      return { u: 50 * Math.sin(course), v: 50 * Math.cos(course), tempK: standardTempK(alt) };
    };
    const { crossings } = fly([point('A', 0), point('B', 225), point('C', 900)], cruise(), b738, data.terminal, 0, wind);
    expect((crossings[0]?.eta ?? 0) - T0).toBeCloseTo(1620, 0);
  });
  it('climbs at the rates in the table', () => {
    const { crossings } = fly(
      [point('A', 0), point('B', 30), point('C', 900)],
      cruise({ altitudeFt: 0, departureFt: 0, mayClimb: true }), b738, data.terminal, 0, calm,
    );
    // 0 to 10,000 ft at 2500 falling to 2200 ft/min: 10000 / 300 * ln(2500 / 2200) = 4.26 minutes.
    const c = crossings[0];
    const minutes = ((c?.eta ?? 0) - T0) / 60;
    expect(c?.altitudeFt).toBeGreaterThan(10000);
    const early = fly([point('A', 0), point('B', 15), point('C', 900)], cruise({ altitudeFt: 0, departureFt: 0, mayClimb: true }), b738, data.terminal, 0, calm).crossings[0];
    const at = ((early?.eta ?? 0) - T0) / 60;
    expect(early?.altitudeFt).toBeCloseTo((2500 / 0.03) * (1 - Math.exp(-0.03 * at)), -2);
    expect(minutes).toBeGreaterThan(at);
  });
  it('meets STAR altitude limits and lands at field elevation', () => {
    const path = [point('A', 0), point('HIGH', 330, [20000, 23000, 290]), point('MID', 350, [15000, 17000, 270]), point('LOW', 370, [12000, 12000, 210]), point('APT', 400)];
    const { crossings } = fly(path, cruise(), b738, data.terminal, 606, calm);
    const alt = Object.fromEntries(crossings.map((c) => [c.name, c.altitudeFt]));
    expect(alt.HIGH).toBeGreaterThanOrEqual(20000 - 1);
    expect(alt.HIGH).toBeLessThanOrEqual(23000 + 1);
    expect(alt.MID).toBeGreaterThanOrEqual(15000 - 1);
    expect(alt.MID).toBeLessThanOrEqual(17000 + 1);
    expect(alt.LOW).toBeCloseTo(12000, -1);
    expect(alt.APT).toBeCloseTo(606, 0);
  });
  it('obeys STAR speed limits and 250 kt below 10,000 ft', () => {
    const path = [point('A', 0), point('LOW', 370, [12000, 12000, 210]), point('NEXT', 372), point('APT', 420)];
    const { crossings } = fly(path, cruise({ altitudeFt: 12000, cruiseAltitudeFt: 12000, cruiseTasKt: 400 }), b738, data.terminal, 0, calm);
    const next = crossings.find((c) => c.name === 'NEXT');
    expect(next?.groundspeedKt).toBeLessThanOrEqual(casToTas(210, 12000, standardTempK(12000)) + 0.5);
    const low = fly([point('A', 0), point('B', 100), point('C', 300)], cruise({ altitudeFt: 9000, cruiseAltitudeFt: 9000 }), b738, data.terminal, 0, calm);
    expect(low.crossings[0]?.groundspeedKt).toBeLessThanOrEqual(casToTas(250, 9000, standardTempK(9000)) + 0.5);
  });
  it('says when it had to assume still air', () => {
    expect(fly([point('A', 0), point('B', 100)], cruise(), b738, data.terminal, 0, () => null).usedStillAir).toBe(true);
    expect(fly([point('A', 0), point('B', 100)], cruise(), b738, data.terminal, 0, calm).usedStillAir).toBe(false);
  });
});

describe('remainingRoute', () => {
  const route: Route = {
    points: [point('DEP', 0), point('B', 100), point('C', 200), { name: 'D', position: destination(east(200), 0, 100) }, { name: 'APT', position: destination(east(200), 0, 200) }],
    star: null, complete: true, notes: [], startsLate: false,
  };
  const ahead = (p: LatLon, track: number | null, r = route): [string, string | null] => {
    const x = remainingRoute(p, track, r);
    return [x.ahead.map((q) => q.name).join(' '), x.reason];
  };
  it('continues from the leg being flown', () => {
    expect(ahead(east(50), 90)).toEqual(['B C D APT', null]);
    expect(ahead(destination(east(150), 0, 3), 90)).toEqual(['C D APT', null]);
    expect(ahead(east(150), null)).toEqual(['C D APT', null]);
  });
  it('spots a shortcut', () => {
    const p = destination(east(120), 0, 30);
    const d = route.points[3]?.position ?? ORIGIN;
    expect(ahead(p, bearingDeg(p, d))).toEqual(['D APT', 'Off route, direct D']);
  });
  it('rejoins ahead when off route, never behind', () => {
    const [names, reason] = ahead(destination(east(120), 0, 40), 60);
    expect(reason).toBe('Off route');
    expect(names).not.toContain('B');
    expect(ahead(destination(ORIGIN, 270, 60), 270)[0]).toBe('APT');
  });
  it('flies to the first known point when the route begins outside US data', () => {
    const late = { ...route, startsLate: true };
    const away = destination(ORIGIN, 270, 500);
    expect(ahead(away, bearingDeg(away, ORIGIN), late)).toEqual(['DEP B C D APT', null]);
    expect(ahead(away, 60, late)).toEqual(['DEP B C D APT', 'Route not known before DEP']);
  });
});

describe('predict', () => {
  const p = plan({ departure: 'KLAX', arrival: 'KDFW', route: 'DOTSS2 CNERY BLH J169 TFD J50 SSO J4 INK GEEKY BOOVE7', cruiseAltitudeFt: 35000 });
  const route = parseRoute(p, nav);
  const field = 606;
  const track = (over: Partial<Track> & { at?: LatLon; alt?: number; kt?: number }): Track => ({
    report: pilot({ plan: p, position: over.at ?? ORIGIN, altitudeFt: over.alt ?? 35000, groundspeedKt: over.kt ?? 450 }),
    trackDeg: null, verticalSpeedFpm: 0, hasFlown: true, jumped: false, lostAt: null, ...over,
  });
  const landing = (x: Prediction | null): number => x?.crossings.at(-1)?.eta ?? NaN;

  it('agrees with itself: flying as predicted barely moves the ETA', () => {
    const takeoff = predictFromTakeoff(p, route, data, 125, field, calmAir, T0);
    if (!takeoff) throw new Error('no prediction');
    const eta = landing(takeoff);
    let checked = 0;
    takeoff.crossings.slice(0, -1).forEach((c, i) => {
      const [here, next] = [route.points[i + 1], route.points[i + 2]];
      if (!here || !next || c.altitudeFt < 3500) return;
      const before = takeoff.crossings[i - 1];
      const vs = before ? ((c.altitudeFt - before.altitudeFt) / (c.eta - before.eta)) * 60 : 2000;
      const t = track({ at: here.position, alt: c.altitudeFt, kt: c.groundspeedKt, trackDeg: bearingDeg(here.position, next.position), verticalSpeedFpm: vs });
      t.report.reportedAt = c.eta;
      const again = predict(t, route, data, field, calmAir, c.eta);
      expect(Math.abs(landing(again) - eta), `${c.name} at ${Math.round(c.altitudeFt)} ft`).toBeLessThan(60);
      checked++;
    });
    expect(checked).toBeGreaterThan(10);
  });
  it('does not take acceleration after take-off for a slow pilot', () => {
    const at = destination(route.points[0]?.position ?? ORIGIN, 250, 4);
    const eta = (kt: number): number => landing(predict(track({ at, alt: 2500, kt, trackDeg: 70, verticalSpeedFpm: 2500 }), route, data, field, calmAir, T0));
    expect(eta(180)).toBe(eta(250));
  });
  it('keeps a STAR speed limit after its fix is passed', () => {
    const i = route.points.findIndex((q) => q.name === 'DELMO'); // 210 kt
    const at = route.points[i]?.position ?? ORIGIN;
    const t = track({ at: destination(at, bearingDeg(at, route.points[i + 1]?.position ?? ORIGIN), 2), alt: 12000, kt: 250, verticalSpeedFpm: -500 });
    expect(predict(t, route, data, field, calmAir, T0)?.crossings[0]?.groundspeedKt).toBeLessThanOrEqual(casToTas(210, 12000, standardTempK(12000)) + 0.5);
  });
  it('keeps the present groundspeed when there is no wind data, and says so', () => {
    const x = predict(track({ at: route.points[5]?.position ?? ORIGIN, kt: 500 }), route, data, field, { at: null, run: null }, T0);
    expect(x?.reasons).toContain('No wind data');
    expect(x?.crossings[2]?.groundspeedKt).toBeCloseTo(500, 0);
  });
  it('uses the wind ahead, not only the wind here', () => {
    const at = route.points[8]?.position ?? ORIGIN;
    const later: Weathered = { at: (q, alt) => ({ u: q.lon > -103 ? 80 : 0, v: 0, tempK: standardTempK(alt) }), run: T0 };
    expect(landing(predict(track({ at }), route, data, field, later, T0))).toBeLessThan(landing(predict(track({ at }), route, data, field, calmAir, T0)) - 60);
  });
  it('does not count an unknown wind twice', () => {
    // Over the ocean there is no wind data. 600 kt of groundspeed there is not 600 kt of airspeed.
    const at = route.points[5]?.position ?? ORIGIN;
    const half: Weathered = { at: (q, alt) => (q.lon > at.lon + 1 ? { u: 100, v: 0, tempK: standardTempK(alt) } : null), run: T0 };
    const x = predict(track({ at, kt: 600 }), route, data, field, half, T0);
    const fastest = Math.max(...(x?.crossings.slice(3).map((c) => c.groundspeedKt) ?? []));
    expect(fastest).toBeLessThanOrEqual(550.5);
    expect(x?.reasons).toContain('No wind data for part of the route');
  });
  it('lists every reason to doubt an ETA', () => {
    const t = track({ at: destination(route.points[8]?.position ?? ORIGIN, 0, 60), trackDeg: 90, jumped: true });
    t.report.plan = { ...p, aircraftType: 'ZZZZ' };
    const reasons = predict(t, route, data, field, { at: calm, run: T0 - 1e5 }, T0 + 100)?.reasons.join('; ');
    for (const r of ['Off route', 'Unknown type ZZZZ', 'Position jumped', 'Old position', 'Wind data is old']) expect(reasons).toContain(r);
  });
  it('flags speeds and heights that do not fit', () => {
    const at = route.points[8]?.position ?? ORIGIN;
    const why = (x: Prediction | null): string => x?.reasons.join('; ') ?? '';
    expect(why(predict(track({ at, kt: 1100 }), route, data, field, calmAir, T0))).toContain('Unusual speed');
    expect(why(predict(track({ at, kt: 200, alt: 6000 }), route, data, field, calmAir, T0))).not.toContain('Unusual speed');
    const close = destination(route.points.at(-1)?.position ?? ORIGIN, 270, 15);
    expect(why(predict(track({ at: close, alt: 35000 }), route, data, field, calmAir, T0))).toContain('Too high for a normal descent');
  });
  it('gives no prediction without a plan or a destination', () => {
    const t = track({});
    t.report.plan = null;
    expect(predict(t, route, data, field, calmAir, T0)).toBeNull();
    expect(predictFromTakeoff(p, { ...route, startsLate: true }, data, 0, field, calmAir, T0)).toBeNull();
  });

  it('stays sane for thousands of random flights', () => {
    // Small repeatable generator, so a failure can be reproduced.
    let seed = 12345;
    const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const types = ['B738', 'A388', 'B350', 'SR22', 'C172', '', 'WHAT'];
    const wind: WeatherAt = (q, alt) => ({ u: 90 * Math.sin(q.lon), v: 90 * Math.cos(q.lat), tempK: standardTempK(alt) + 10 });
    for (let i = 0; i < 3000; i++) {
      const near = route.points[Math.floor(random() * route.points.length)]?.position ?? ORIGIN;
      const t = track({
        at: destination(near, random() * 360, random() * 80), alt: random() * 45000 - 200, kt: 50 + random() * 550,
        trackDeg: random() < 0.1 ? null : random() * 360, verticalSpeedFpm: random() < 0.1 ? null : random() * 6000 - 3000,
      });
      t.report.plan = { ...p, aircraftType: types[i % types.length] ?? '', cruiseTasKt: random() * 900, cruiseAltitudeFt: random() < 0.2 ? null : random() * 45000 };
      const x = predict(t, route, data, field, { at: random() < 0.2 ? null : wind, run: T0 }, T0);
      if (!x) throw new Error('no prediction');
      let last = T0;
      for (const c of x.crossings) {
        expect(Number.isFinite(c.eta + c.altitudeFt + c.groundspeedKt)).toBe(true);
        expect(c.eta).toBeGreaterThanOrEqual(last);
        expect(c.earliest).toBeLessThanOrEqual(c.eta);
        expect(c.latest).toBeGreaterThanOrEqual(c.eta);
        last = c.eta;
      }
      expect(x.crossings.at(-1)?.name).toBe('KDFW');
      expect(x.distanceNm).toBeGreaterThanOrEqual(distanceNm(t.report.position, route.points.at(-1)?.position ?? ORIGIN) - 0.01);
    }
  }, 60_000); // GitHub's machines can take twice as long as usual
});
