import { describe, expect, it } from 'vitest';
import { arrivalsView, destination, EMPTY_TRACKER, simpleEta, step, type ArrivalsView, type PilotReport } from '../src/index.ts';
import { feed, FIELD, KDFW, pilot, plan, T0 } from './helpers.ts';

const at = (nm: number): PilotReport['position'] => destination(FIELD, 180, nm);
const view = (...pilots: PilotReport[]): ArrivalsView =>
  arrivalsView(step(EMPTY_TRACKER, feed(T0, ...pilots), T0), [], KDFW, T0);

describe('simpleEta', () => {
  it('is distance over groundspeed: 100 nm at 400 kt is 15 minutes', () => {
    expect(simpleEta(at(100), 400, FIELD, T0)).toBeCloseTo(T0 + 900, 4);
  });
  it('gives nothing when the aircraft is not flying', () => {
    for (const kt of [0, 49, NaN]) expect(simpleEta(at(100), kt, FIELD, T0)).toBeNull();
  });
  it('does not move while a flight goes straight in at a steady speed, however old its position', () => {
    let s = EMPTY_TRACKER;
    for (let i = 0; i < 6; i++) {
      s = step(s, feed(T0 + i * 15, pilot({ position: at(200 - i * 2), groundspeedKt: 480, reportedAt: T0 + i * 15 })), T0 + i * 15);
    }
    const etas = [0, 20, 60].map((age) => arrivalsView(s, [], KDFW, T0 + 75 + age).withEta[0]?.eta ?? 0);
    for (const eta of etas) expect(eta).toBeCloseTo(T0 + 1500, 1);
  });
});

describe('arrivalsView', () => {
  it('sorts by ETA and breaks ties by id, whatever the input order', () => {
    const a = pilot({ callsign: 'A1', position: at(200) });
    const b = pilot({ callsign: 'B1', position: at(50) });
    const c = pilot({ callsign: 'C1', position: at(200) });
    const names = (v: ArrivalsView): string[] => v.withEta.map((x) => x.callsign);
    expect(names(view(a, b, c))).toEqual(['B1', 'A1', 'C1']);
    expect(names(view(c, a, b))).toEqual(['B1', 'A1', 'C1']);
  });
  it('leaves out flights to other airports', () => {
    expect(view(pilot({ plan: plan({ arrival: 'KDAL' }) })).withEta).toHaveLength(0);
  });
  it('puts every KDFW flight in exactly one group', () => {
    const v = view(
      pilot({ callsign: 'AIR' }),
      pilot({ callsign: 'GATE', position: { lat: 29.98, lon: -95.34 }, altitudeFt: 90, groundspeedKt: 0 }),
      pilot({ callsign: 'PAUSED', groundspeedKt: 0 }),
      pilot({ callsign: 'PARKED', position: at(1), altitudeFt: 600, groundspeedKt: 0 }),
    );
    expect([v.withEta, v.notDeparted, v.withoutEta, v.onAirport].map((g) => g.map((x) => x.callsign))).toEqual(
      [['AIR'], ['GATE'], ['PAUSED'], ['PARKED']],
    );
  });
  it('tells a landing from an aircraft that was already parked', () => {
    let s = step(EMPTY_TRACKER, feed(T0, pilot({ position: at(1), altitudeFt: 900, groundspeedKt: 140 })), T0);
    s = step(s, feed(T0 + 60, pilot({ position: at(0.5), altitudeFt: 600, groundspeedKt: 30, reportedAt: T0 + 60 })), T0 + 60);
    expect(arrivalsView(s, [], KDFW, T0 + 60).onAirport[0]?.status).toBe('landed');
  });
  it('keeps showing a flight that disconnects, without an ETA', () => {
    const s = step(step(EMPTY_TRACKER, feed(T0, pilot()), T0), feed(T0 + 15), T0 + 15);
    const v = arrivalsView(s, [], KDFW, T0 + 15);
    expect(v.withoutEta[0]).toMatchObject({ callsign: 'AAL1', status: 'lost', eta: null });
  });
  it('shows nearby aircraft with no plan or no usable destination', () => {
    const near = { position: at(20), altitudeFt: 5000, groundspeedKt: 200 };
    const v = view(
      pilot({ callsign: 'NOPLAN', plan: null, ...near }),
      pilot({ callsign: 'BADDEST', plan: plan({ arrival: 'ZZ' }), ...near }),
      pilot({ callsign: 'FAR', plan: null, ...near, position: at(90) }),
      pilot({ callsign: 'HIGH', plan: null, ...near, altitudeFt: 35000 }),
    );
    expect(v.unknownNearby.map((a) => [a.callsign, a.notes[0], a.eta])).toEqual(
      [['BADDEST', 'No usable destination', null], ['NOPLAN', 'No flight plan', null]],
    );
  });
  it('flags an old position', () => {
    const s = step(EMPTY_TRACKER, feed(T0, pilot()), T0);
    expect(arrivalsView(s, [], KDFW, T0 + 61).withEta[0]?.notes).toContain('Old position');
  });
  it('counts prefiled flights that are not connected', () => {
    const s = step(EMPTY_TRACKER, feed(T0, pilot()), T0);
    const pre = [{ callsign: 'AAL1', plan: plan() }, { callsign: 'AAL2', plan: plan() }, { callsign: 'AAL3', plan: plan({ arrival: 'KATL' }) }];
    expect(arrivalsView(s, pre, KDFW, T0).prefiledCount).toBe(1);
  });
});
