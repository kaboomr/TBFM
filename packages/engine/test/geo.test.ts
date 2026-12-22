import { describe, expect, it } from 'vitest';
import { bearingDeg, destination, distanceNm } from '../src/index.ts';

describe('geo', () => {
  it('gives 60.04 nm per degree of latitude on the mean sphere', () => {
    // 2 * pi * 6371.0088 km / 360 / 1.852
    expect(distanceNm({ lat: 32, lon: -97 }, { lat: 33, lon: -97 })).toBeCloseTo(60.0406, 3);
  });
  it('works across the 180 degree meridian', () => {
    expect(distanceNm({ lat: 0, lon: 179.5 }, { lat: 0, lon: -179.5 })).toBeCloseTo(60.0406, 3);
    expect(destination({ lat: 0, lon: 179.5 }, 90, 60.0406).lon).toBeCloseTo(-179.5, 3);
  });
  it('gives cardinal bearings', () => {
    const o = { lat: 0, lon: 0 };
    expect(bearingDeg(o, { lat: 1, lon: 0 })).toBeCloseTo(0);
    expect(bearingDeg(o, { lat: 0, lon: 1 })).toBeCloseTo(90);
    expect(bearingDeg(o, { lat: 0, lon: -1 })).toBeCloseTo(270);
  });
  it('destination, distance and bearing agree', () => {
    const from = { lat: 33.6367, lon: -84.4279 };
    for (const track of [1, 45, 133, 270, 359]) {
      const to = destination(from, track, 250);
      expect(distanceNm(from, to)).toBeCloseTo(250, 6);
      expect(bearingDeg(from, to)).toBeCloseTo(track, 6);
    }
  });
});
