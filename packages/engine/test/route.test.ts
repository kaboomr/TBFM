import { describe, expect, it } from 'vitest';
import { distanceNm, parseLatLon, parseRoute, type Route } from '../src/index.ts';
import { plan } from './helpers.ts';
import { loadNav } from '../../../tools/navdata/load.ts';

const nav = loadNav();
const parse = (departure: string, arrival: string, route: string): Route => parseRoute(plan({ departure, arrival, route }), nav);
const names = (r: Route): string => r.points.map((p) => p.name).join(' ');

describe('parseLatLon', () => {
  it('reads every form pilots file', () => {
    const cases: [string, number, number][] = [
      ['40N050W', 40, -50], ['4030N05015W', 40.5, -50.25], ['3617S15447E', -(36 + 17 / 60), 154 + 47 / 60],
      ['403015N0501530W', 40 + 30 / 60 + 15 / 3600, -(50 + 15 / 60 + 30 / 3600)], ['N40W050', 40, -50], ['50N/040W', 50, -40],
      // ARINC 424 short form
      ['5040N', 50, -40], ['5040E', 50, 40], ['5040S', -50, 40], ['5040W', -50, -40], ['50N40', 50, -140], ['50E40', 50, 140],
    ];
    for (const [text, lat, lon] of cases) {
      expect(parseLatLon(text)?.lat, text).toBeCloseTo(lat, 6);
      expect(parseLatLon(text)?.lon, text).toBeCloseTo(lon, 6);
    }
  });
  it('leaves other tokens alone', () => {
    for (const t of ['J4', 'BEREE3', 'N0489F340', 'DCT', '95N050W', '']) expect(parseLatLon(t)).toBeNull();
  });
});

describe('parseRoute with the FAA data', () => {
  // Expected STAR points were read from the charts of cycle 2613.
  it('joins SID, airways, fixes and STAR', () => {
    const r = parse('KLAX', 'KDFW', 'DOTSS2 CNERY BLH J169 TFD J50 SSO J4 INK GEEKY BOOVE7');
    expect(r).toMatchObject({ complete: true, star: 'BOOVE7', startsLate: false, notes: [] });
    expect(names(r)).toMatch(/^KLAX .*CNERY BLH SALOM .*TFD .*SSO EWM .*INK GEEKY .*BOOVE SHMPP CURLE MOWWW DELMO LREEE BEONE KDFW$/);
  });
  it('carries STAR limits to the right fixes', () => {
    const r = parse('KIAH', 'KDFW', 'CRIED BEREE3');
    // Chart: "cross BELLS between 15000 and 17000 and at 270K ... DIETZ at 12000 and at 210K"
    expect(r.points.find((p) => p.name === 'BELLS')?.limit).toEqual([15000, 17000, 270]);
    expect(r.points.find((p) => p.name === 'DIETZ')?.limit).toEqual([12000, 12000, 210]);
  });
  it('uses conventional STARs that the CIFP leaves out', () => {
    expect(names(parse('KTUL', 'KDFW', 'TUL WILBR1'))).toBe('KTUL TUL MAMEE BIRLE GAATZ BYP WILBR BRDJE KDFW');
  });
  it('uses only the STAR points shared by every runway', () => {
    expect(names(parse('KCAE', 'KATL', 'CAE SKWKR SITTH3'))).toBe('KCAE CAE SKWKR LAYUH SITTH TIZZY KATL');
  });
  it('accepts an old STAR number and says so', () => {
    const r = parse('KIAH', 'KDFW', 'CRIED BEREE1');
    expect(r).toMatchObject({ complete: true, star: 'BEREE3', notes: ['Filed BEREE1, current is BEREE3'] });
  });
  it('reads a SID or STAR joined to its transition by a dot', () => {
    expect(names(parse('KIAH', 'KDFW', 'CRIED.BEREE3'))).toBe(names(parse('KIAH', 'KDFW', 'CRIED BEREE3')));
  });
  it('ignores speeds, levels, runways and airport names', () => {
    expect(names(parse('KCAE', 'KATL', 'KCAE/29 N0450F350 CAE/N0450F330 DCT SKWKR SITTH3/09R KATL/09R'))).toBe(
      'KCAE CAE SKWKR LAYUH SITTH TIZZY KATL',
    );
  });
  it('flags what it cannot follow, and still gives a usable path', () => {
    const cases: [string, RegExp][] = [
      ['CAE QQQQQ SKWKR SITTH3', /Unknown point QQQQQ/],
      ['CAE SKWKR ZZZZZ9', /ZZZZZ9 is not a current STAR/],
      ['CAE', /No STAR filed/],
      ['', /No STAR filed/],
      ['CAE SEA SKWKR SITTH3', /SEA is far off the route/],
      ['DIRTY WORDS & NONSENSE 123', /Unknown point/],
      ['__proto__ constructor TOSTRING', /Unknown point/],
    ];
    for (const [route, note] of cases) {
      const r = parse('KCAE', 'KATL', route);
      expect(r.complete, route).toBe(false);
      expect(r.notes.join('; '), route).toMatch(note);
      expect(r.points[0]?.name).toBe('KCAE');
      expect(r.points.at(-1)?.name).toBe('KATL');
    }
  });
  it('drops everything before the first name it cannot place outside US data', () => {
    // CBE and CARDS are Chinese points here, but the same names could exist in the US.
    const r = parse('VHHH', 'KDFW', 'CARDS DCT CBE Y12 KALNA DCT 42N160E 45N180E 45N130W KYLLE LMT');
    expect(names(r)).toBe('42N160E 45N180E 45N130W KYLLE LMT KDFW');
    expect(r.startsLate).toBe(true);
  });
  it('follows an airway through Canada and back into the US', () => {
    expect(names(parse('KORD', 'KJFK', 'GIJ J554 JHW J70 LVZ'))).toBe(
      'KORD GIJ BENJO CRL CFHFC CFJGT COHOW SURLY JHW HOXIE DMACK STENT MAGIO LVZ KJFK',
    );
  });
  it('drops a foreign point that matches a US name', () => {
    // JORDY is off Australia here. The FAA data has only the JORDY in Iowa.
    const r = parse('YMML', 'KLAX', 'NOBAR A579 JORDY DCT 2859S16018E 2739S16300E 0039N17006W 3010N12533W DCT WEDES B581 FICKY GOATZ2');
    expect(r.points[0]?.name).toBe('2859S16018E');
    expect(r.startsLate).toBe(true);
  });
  it('gives no path for an unknown destination', () => {
    expect(parse('KDFW', 'EGLL', 'DCT').points).toEqual([]);
  });
  it('never makes a leg that cannot be flown: every route is finite and in order', () => {
    const r = parse('KATL', 'KDFW', 'NASSA2 VUZ DCT HRISN DCT IZAAC');
    for (const p of r.points) expect(Number.isFinite(p.position.lat + p.position.lon)).toBe(true);
    const total = r.points.reduce((s, p, i) => s + distanceNm(r.points[i - 1]?.position ?? p.position, p.position), 0);
    expect(total).toBeLessThan(900);
  });
});
