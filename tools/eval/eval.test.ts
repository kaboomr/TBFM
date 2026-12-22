import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { destination, type PilotReport } from '../../packages/engine/src/index.ts';
import { crossedAt, flownNm, landedAt, tookOffAt } from './history.ts';
import { load } from './load.ts';
import { setOf } from './sets.ts';
import { cell, MIN_FLIGHTS, summarise, verdict, wilson } from './stats.ts';

const FIELD = { lat: 33, lon: -97 };
const T = Date.UTC(2026, 11, 22, 20) / 1000;

const report = (reportedAt: number, nmWest: number, altitudeFt: number, groundspeedKt: number, north = 0): PilotReport => ({
  id: 'a', callsign: 'a', reportedAt, altitudeFt, groundspeedKt, plan: null,
  position: destination(destination(FIELD, 270, nmWest), 0, north),
});
/** 360 kt eastbound, seen every 15 s, 1.5 nm apart. */
const passing = (north = 0): PilotReport[] => Array.from({ length: 21 }, (_, i) => report(T + 15 * i, 15 - 1.5 * i + 0.6, 20000, 360, north));

describe('recording sets', () => {
  it('changes at 12:00 UTC and never inside a US evening', () => {
    const noon = Date.UTC(2026, 11, 22, 12) / 1000;
    expect(setOf(noon - 1)).not.toBe(setOf(noon));
    for (let h = 0; h < 24; h++) expect(setOf(noon + h * 3600)).toBe(setOf(noon));
    expect(setOf(noon + 86_400)).not.toBe(setOf(noon));
  });
});

describe('what really happened', () => {
  it('interpolates a crossing between reports', () => {
    // 15.6 nm at 360 kt is 156 s.
    expect(crossedAt(passing(), FIELD)).toBeCloseTo(T + 156, 0);
    expect(crossedAt(passing(2), FIELD)).toBeCloseTo(T + 156, 0);
  });
  it('gives no time when the point was missed, or never passed', () => {
    expect(crossedAt(passing(4), FIELD)).toBeNull();
    expect(crossedAt(passing().slice(0, 10), FIELD)).toBeNull();
    expect(crossedAt(passing().slice(11), FIELD)).toBeNull();
  });
  it('gives no time across a gap in the record', () => {
    const gap = passing().filter((r) => r.reportedAt < T + 120 || r.reportedAt > T + 195);
    expect(crossedAt(gap, FIELD)).toBeNull();
  });
  it('times a landing, using the last approach', () => {
    const [elevation, line] = [600, 800];
    const down = [report(T, 3, 1400, 140), report(T + 15, 2.4, 1000, 140), report(T + 30, 1.8, 700, 140), report(T + 90, 0, 600, 20)];
    expect(landedAt(down, FIELD, elevation)).toBeCloseTo(T + 15 + (15 * (1000 - line)) / 300, 6);
    const early = [report(T - 600, 1, 900, 140), report(T - 585, 0.5, 750, 140), report(T - 570, 0, 1300, 160)];
    expect(landedAt([...early, ...down], FIELD, elevation)).toBeCloseTo(T + 25, 6);
    expect(landedAt(down.slice(0, 3), FIELD, elevation)).toBeNull();
  });
  it('times a take-off', () => {
    const roll = [report(T, 0, 600, 0), report(T + 15, 0, 600, 40), report(T + 30, -0.5, 600, 140)];
    expect(tookOffAt(roll, FIELD)).toBeCloseTo(T + 15 + 15 * 0.4, 6);
    expect(tookOffAt(roll, destination(FIELD, 0, 50))).toBeNull();
    expect(tookOffAt(passing(), FIELD)).toBeNull();
  });
  it('adds up miles flown', () => {
    expect(flownNm(passing(), T, T + 150)).toBeCloseTo(15, 2);
  });
});

describe('figures', () => {
  it('matches a case worked by hand', () => {
    const s = summarise([-30, 10, 20, 40]);
    expect(s).toMatchObject({ n: 4, mean: 10, mae: 25, p95: 40, typical: 25, worst: 40 });
    expect(summarise([-90, 10, 20]).worst).toBe(-90);
    expect(s.rmse).toBeCloseTo(Math.sqrt(750), 9);
  });
  it('judges a margin only when the interval is clear of the target', () => {
    // 90 of 100: the usual worked example of the Wilson interval, 82.6% to 94.5%.
    expect(wilson(90, 100)[0]).toBeCloseTo(0.826, 3);
    expect(wilson(90, 100)[1]).toBeCloseTo(0.945, 3);
    expect(verdict(90, 100)).toContain('DOES NOT HOLD');
    expect(verdict(96, 100)).toContain('UNDECIDED');
    expect(verdict(995, 1000)).toContain(': HOLDS');
    expect(verdict(29, 29)).toBe('not enough data (n=29)');
  });
  it('quotes nothing from too few flights', () => {
    expect(cell(Array.from({ length: MIN_FLIGHTS - 1 }, () => 5))).toBe(`not enough data (n=${MIN_FLIGHTS - 1})`);
    expect(cell(Array.from({ length: MIN_FLIGHTS }, () => 5))).toContain('MAE 5');
  });
});

describe('load', () => {
  it('puts each flight in one set only, and splits turnarounds', () => {
    const folder = mkdtempSync(join(tmpdir(), 'eval-'));
    const noon = Date.UTC(2026, 11, 22, 12) / 1000;
    const plan = (departure: string, arrival: string): unknown => ({ aircraftType: 'B738', departure, arrival, rules: 'I', cruiseTasKt: 450, cruiseAltitudeFt: 35000, departureTime: '', enrouteTime: '', route: '', revision: 1 });
    const at = (t: number, id: string): unknown[] => ['P', id, t, 33, -97, 30000, 400];
    const lines = [
      ['H', 1, noon - 60],
      ['T', noon - 60, noon - 60], ['F', 'old', plan('KATL', 'KDFW')], at(noon - 60, 'old'),
      ['T', noon + 15, noon + 15], at(noon + 15, 'old'), ['F', 'new', plan('KATL', 'KDFW')], at(noon + 15, 'new'),
      ['T', noon + 30, noon + 30], ['F', 'new', plan('KDFW', 'KATL')], at(noon + 30, 'new'),
    ];
    try {
      writeFileSync(join(folder, 'rec-1.ndjson.gz'), gzipSync(lines.map((l) => JSON.stringify(l)).join('\n')));
      const [before, after] = [setOf(noon - 1), setOf(noon)];
      expect(load([folder], before).flights.map((f) => f.id)).toEqual(['old KATL KDFW']);
      expect(load([folder], after).flights.map((f) => f.id)).toEqual(['new KATL KDFW', 'new KDFW KATL']);
      expect(load([folder], before).flights[0]?.reports).toHaveLength(2);
    } finally {
      rmSync(folder, { recursive: true });
    }
  });
});
