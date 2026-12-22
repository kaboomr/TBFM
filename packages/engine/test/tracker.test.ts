import { describe, expect, it } from 'vitest';
import { bearingDeg, destination, distanceNm, EMPTY_TRACKER, positionAt, step, TRACKING, type PilotReport, type TrackerState } from '../src/index.ts';
import { feed, pilot, plan, T0 } from './helpers.ts';

const run = (...reports: PilotReport[]): TrackerState =>
  reports.reduce((s, p) => step(s, feed(p.reportedAt, p), p.reportedAt), EMPTY_TRACKER);

/** Flying `track` at a steady speed and climb rate, one report every 15 s. */
function flying(n: number, track: number, kt: number, fpm: number): PilotReport[] {
  return Array.from({ length: n }, (_, i) =>
    pilot({
      position: destination({ lat: 30, lon: -97 }, track, (kt * i * 15) / 3600),
      altitudeFt: 10000 + (fpm * i * 15) / 60, groundspeedKt: kt, reportedAt: T0 + i * 15,
    }));
}

describe('tracker', () => {
  it('works out ground track and vertical speed', () => {
    const t = run(...flying(10, 40, 360, 1800)).tracks['AAL1|1'];
    expect(t?.trackDeg).toBeCloseTo(40, 0);
    expect(t?.verticalSpeedFpm).toBeCloseTo(1800, 3);
  });
  it('smooths track the short way through north', () => {
    const a = flying(3, 350, 360, 0);
    const from = a[2]?.position ?? { lat: 0, lon: 0 };
    const turned = pilot({ position: destination(from, 10, 1.5), groundspeedKt: 360, reportedAt: T0 + 45 });
    const deg = run(...a, turned).tracks['AAL1|1']?.trackDeg ?? 180;
    expect(deg > 350 || deg < 10).toBe(true);
  });
  it('moves a position forward from its own report time, up to a limit', () => {
    const reports = flying(4, 90, 480, 0);
    const t = run(...reports).tracks['AAL1|1'];
    const last = reports[3];
    if (!t || !last) throw new Error('missing');
    const moved = (sec: number): number => distanceNm(last.position, positionAt(t, last.reportedAt + sec));
    expect(moved(30)).toBeCloseTo(4, 6);
    expect(bearingDeg(last.position, positionAt(t, last.reportedAt + 30))).toBeCloseTo(90, 0);
    expect(moved(9999)).toBeCloseTo((480 * TRACKING.maxProjectSec) / 3600, 6);
    expect(moved(-5)).toBe(0); // this computer's clock is behind
  });
  it('marks a jump and forgets the old track', () => {
    const t = run(...flying(3, 40, 360, 0), pilot({ position: { lat: 40, lon: -80 }, reportedAt: T0 + 45 })).tracks['AAL1|1'];
    expect(t).toMatchObject({ jumped: true, trackDeg: null, verticalSpeedFpm: null });
  });
  it('accepts a changed plan even when the position has not changed', () => {
    const t = run(pilot(), pilot({ plan: plan({ arrival: 'KATL' }) })).tracks['AAL1|1'];
    expect(t?.report.plan?.arrival).toBe('KATL');
  });
  it('ignores a feed copy that arrives out of order', () => {
    const s = run(pilot({ reportedAt: T0 + 30 }));
    expect(step(s, feed(T0, pilot()), T0 + 31)).toBe(s);
  });
  it('keeps a lost flight for five minutes, then drops it', () => {
    const lost = step(run(pilot()), feed(T0 + 15), T0 + 15);
    expect(lost.tracks['AAL1|1']?.lostAt).toBe(T0 + 15);
    expect(Object.keys(step(lost, feed(T0 + 314), T0 + 314).tracks)).toHaveLength(1);
    expect(Object.keys(step(lost, feed(T0 + 315), T0 + 315).tracks)).toHaveLength(0);
  });
  it('shows a reconnecting pilot once', () => {
    const lost = step(run(pilot()), feed(T0 + 15), T0 + 15);
    const back = step(lost, feed(T0 + 60, pilot({ id: 'AAL1|2', reportedAt: T0 + 60 })), T0 + 60);
    expect(Object.keys(back.tracks)).toEqual(['AAL1|2']);
  });
  it('does not change its input, and gives the same answer twice', () => {
    const s = run(...flying(3, 40, 360, 500));
    const before = JSON.stringify(s);
    const next = feed(T0 + 60, ...flying(5, 40, 360, 500).slice(4));
    expect(step(s, next, T0 + 60)).toEqual(step(s, next, T0 + 60));
    expect(JSON.stringify(s)).toBe(before);
  });
});
