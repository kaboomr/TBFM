import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { feed, pilot, plan, T0 } from '../../packages/engine/test/helpers.ts';
import { anonymousId, cleanPlan, readSnapshots, Recorder, type Line, type RecorderConfig } from './format.ts';

const config = JSON.parse(readFileSync(new URL('../../config/recorder.json', import.meta.url), 'utf8')) as RecorderConfig;
const text = (lines: Line[]): string[] => lines.map((l) => JSON.stringify(l));
const kinds = (lines: Line[]): string => lines.map((l) => l[0]).join('');

describe('recorder', () => {
  it('writes no callsign, and ids depend on the salt', () => {
    const r = new Recorder('salt', config);
    const out = text([...r.startFile(T0), ...r.add(feed(T0, pilot({ callsign: 'N123AB' })), T0)]).join();
    expect(out).not.toContain('N123AB');
    expect(anonymousId('a', 'N123AB|1')).not.toBe(anonymousId('b', 'N123AB|1'));
  });
  it('removes route text that does not look like a route', () => {
    expect(cleanPlan(plan({ route: 'TNV <b>HI</b> J_DOE@X.COM CAINE2', aircraftType: 'MY PLANE' }))).toMatchObject({
      route: 'TNV ? ? CAINE2', aircraftType: '',
    });
  });
  it('keeps KDFW and KATL arrivals anywhere, and anything over ZTL', () => {
    const r = new Recorder('s', config);
    const other = plan({ arrival: 'KMCO' });
    r.add(feed(T0,
      pilot({ callsign: 'DFWARR', position: { lat: 51, lon: 0 } }),
      pilot({ callsign: 'OVERZTL', position: { lat: 34, lon: -84 }, plan: other }),
      pilot({ callsign: 'NOPLAN', position: { lat: 34, lon: -84 }, plan: null }),
      pilot({ callsign: 'ELSEWHERE', position: { lat: 45, lon: -120 }, plan: other })), T0);
    expect(r.flightCount).toBe(3);
  });
  it('saves only what changed, and follows a flight out of the area', () => {
    const r = new Recorder('s', config);
    const p = pilot({ position: { lat: 34, lon: -84 }, plan: plan({ arrival: 'KMCO' }) });
    expect(kinds(r.add(feed(T0, p), T0))).toBe('TFP');
    expect(kinds(r.add(feed(T0, p), T0 + 5))).toBe(''); // same feed copy
    expect(kinds(r.add(feed(T0 + 15, p), T0 + 15))).toBe('T'); // no new position
    const out = { ...p, position: { lat: 20, lon: -60 }, reportedAt: T0 + 30 };
    expect(kinds(r.add(feed(T0 + 30, out), T0 + 30))).toBe('TP');
    expect(kinds(r.add(feed(T0 + 45), T0 + 45))).toBe('TX');
  });
  it('saves parked aircraft every five minutes', () => {
    const r = new Recorder('s', config);
    const parked = (t: number): ReturnType<typeof pilot> => pilot({ groundspeedKt: 0, reportedAt: t });
    r.add(feed(T0, parked(T0)), T0);
    expect(kinds(r.add(feed(T0 + 15, parked(T0 + 15)), T0 + 15))).toBe('T');
    expect(kinds(r.add(feed(T0 + 300, parked(T0 + 300)), T0 + 300))).toBe('TP');
  });
  it('plays back what was recorded, across files and past a broken line', () => {
    const r = new Recorder('s', config);
    const a = pilot({ callsign: 'A' });
    const b = pilot({ callsign: 'B', plan: null, position: { lat: 34, lon: -84 } });
    const lines = [
      ...text([...r.startFile(T0), ...r.add(feed(T0, a, b), T0)]),
      '["P","cut off',
      ...text([...r.startFile(T0 + 20), ...r.add(feed(T0 + 20, a), T0 + 21), ['E', T0 + 40, 'HTTP 503']]),
    ];
    const got = [...readSnapshots(lines)];
    expect(got.map((s) => [s.now, s.feed.publishedAt, s.feed.pilots.length])).toEqual([[T0, T0, 2], [T0 + 21, T0 + 20, 1]]);
    expect(got[1]?.feed.pilots[0]).toEqual({ ...a, id: anonymousId('s', 'A|1'), callsign: anonymousId('s', 'A|1') });
  });
});
