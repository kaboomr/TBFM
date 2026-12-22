import { describe, expect, it } from 'vitest';
import { airspeed, casToTas, decodeWinds, groundspeed, pressureMb, soundKt, standardTempK, windField } from '../src/index.ts';

describe('atmosphere', () => {
  it('matches the ICAO standard atmosphere at its defining heights', () => {
    expect(pressureMb(0)).toBeCloseTo(1013.25, 2);
    expect(standardTempK(36089.24)).toBeCloseTo(216.65, 2);
    expect(pressureMb(36089.24)).toBeCloseTo(226.32, 1); // 11 km
    expect(pressureMb(65616.8)).toBeCloseTo(54.75, 1); // 20 km
    expect(soundKt(288.15)).toBeCloseTo(661.48, 1);
  });
  it('gives equal calibrated and true airspeed at sea level (E8)', () => {
    for (const kt of [100, 250, 400]) expect(casToTas(kt, 0, 288.15)).toBeCloseTo(kt, 6);
  });
  it('approaches the density rule at low speed (E8)', () => {
    // Incompressible limit: TAS = CAS * sqrt(rho0 / rho).
    const rho = pressureMb(10000) / 1013.25 / (standardTempK(10000) / 288.15);
    expect(casToTas(20, 10000, standardTempK(10000))).toBeCloseTo(20 / Math.sqrt(rho), 2);
  });
  it('is faster in warm air', () => {
    expect(casToTas(280, 25000, 260)).toBeGreaterThan(casToTas(280, 25000, 240));
  });
});

describe('wind triangle', () => {
  it('adds a tailwind and corrects for a crosswind (3-4-5)', () => {
    expect(groundspeed(450, 90, { u: 100, v: 0, tempK: 220 })).toBeCloseTo(550);
    expect(groundspeed(450, 270, { u: 100, v: 0, tempK: 220 })).toBeCloseTo(350);
    expect(groundspeed(500, 0, { u: 300, v: 0, tempK: 220 })).toBeCloseTo(400);
  });
  it('airspeed undoes groundspeed', () => {
    const w = { u: 63, v: -41, tempK: 220 };
    for (const track of [0, 77, 181, 300]) expect(airspeed(groundspeed(460, track, w), track, w)).toBeCloseTo(460, 9);
  });
});

describe('wind grid', () => {
  // u rises 1 m/s per degree of latitude and 2 m/s per time step; v is the longitude index; t is -50.
  const header = { source: 'test', run: 0, times: [0, 3600], levels: [500, 250], lat0: 30, lon0: -100, step: 1, nLat: 3, nLon: 4 };
  const values: number[] = [];
  for (let it = 0; it < 2; it++) for (let f = 0; f < 3; f++) for (let l = 0; l < 2; l++) for (let y = 0; y < 3; y++) for (let x = 0; x < 4; x++) {
    values.push(f === 0 ? y + 2 * it + 10 * l : f === 1 ? x : -50);
  }
  function file(list = values): ArrayBuffer {
    const text = new TextEncoder().encode(JSON.stringify(header));
    const out = new Uint8Array(4 + text.length + list.length);
    new DataView(out.buffer).setUint32(0, text.length, true);
    out.set(text, 4);
    out.set(Int8Array.from(list), 4 + text.length);
    return out.buffer;
  }
  const kt = 3600 / 1852;
  const field = windField(decodeWinds(file()));
  it('interpolates in position and time', () => {
    const w = field({ lat: 31.5, lon: -98.25 }, 0, 1800); // below the lowest level: held at 500 mb
    expect(w?.u).toBeCloseTo((1.5 + 1) * kt, 6);
    expect(w?.v).toBeCloseTo(1.75 * kt, 6);
    expect(w?.tempK).toBeCloseTo(223.15, 6);
  });
  it('interpolates in the logarithm of pressure', () => {
    // Find the height of the geometric mean of 250 and 500 mb.
    let [low, high] = [0, 40000];
    while (high - low > 0.01) {
      const mid = (low + high) / 2;
      if (pressureMb(mid) > Math.sqrt(250 * 500)) low = mid;
      else high = mid;
    }
    expect(field({ lat: 30, lon: -100 }, low, 0)?.u).toBeCloseTo(5 * kt, 3);
  });
  it('gives null off the grid or where data is missing', () => {
    expect(field({ lat: 29.9, lon: -99 }, 30000, 0)).toBeNull();
    expect(field({ lat: 31, lon: -96.9 }, 30000, 0)).toBeNull();
    expect(windField(decodeWinds(file(values.map(() => -128))))({ lat: 31, lon: -99 }, 30000, 0)).toBeNull();
  });
  it('rejects a damaged file', () => {
    expect(() => decodeWinds(file(values.slice(1)))).toThrow('damaged');
    expect(() => decodeWinds(new ArrayBuffer(3))).toThrow('damaged');
    expect(() => decodeWinds(new TextEncoder().encode('<!doctype html><html>').buffer)).toThrow();
  });
});
