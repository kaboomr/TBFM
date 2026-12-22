import { describe, expect, it } from 'vitest';
import { parseFeed, parseFiledAltitude, parseStatus } from '../src/index.ts';

// Made-up people and flights, in the shape of the live v3 feed.
const raw = {
  cid: 1234567, name: 'Jane Placeholder KDFW', callsign: 'aal123 ', server: 'USA-EAST',
  latitude: 31.5, longitude: -96.1, altitude: 24010, groundspeed: 431, heading: 330,
  logon_time: '2026-12-22T09:57:17.8082959Z', last_updated: '2026-12-22T11:04:30.1234567Z',
  flight_plan: {
    flight_rules: 'I', aircraft_short: 'B738', departure: 'KIAH', arrival: 'KDFW', cruise_tas: '451',
    altitude: '34000', deptime: '1010', enroute_time: '0055', remarks: 'CAPT JANE PLACEHOLDER',
    route: 'DCT  TNV dct', revision_id: 2,
  },
};
const wrap = (...pilots: unknown[]): unknown => ({
  general: { update_timestamp: '2026-12-22T11:04:32.6494377Z' }, pilots,
  prefiles: [{ cid: 7654321, name: 'John Placeholder', callsign: 'DAL9', flight_plan: raw.flight_plan }],
});

describe('parseFeed', () => {
  it('reads the fields we use', () => {
    const p = parseFeed(wrap(raw)).pilots[0];
    expect(p).toMatchObject({ callsign: 'AAL123', groundspeedKt: 431, altitudeFt: 24010 });
    expect(p?.reportedAt).toBeCloseTo(Date.UTC(2026, 11, 22, 11, 4, 30) / 1000 + 0.123, 2);
    expect(p?.plan).toMatchObject({ arrival: 'KDFW', cruiseTasKt: 451, cruiseAltitudeFt: 34000, route: 'DCT TNV DCT' });
  });
  it('never lets names, CIDs or remarks through', () => {
    const out = JSON.stringify(parseFeed(wrap(raw))).toUpperCase();
    for (const s of ['PLACEHOLDER', 'JANE', 'JOHN', '1234567', '7654321', 'CAPT']) expect(out).not.toContain(s);
  });
  it('drops bad records without losing the good ones', () => {
    const bad = [null, 7, {}, { ...raw, latitude: null }, { ...raw, latitude: 95 }, { ...raw, last_updated: 'soon' }, { ...raw, groundspeed: 'x' }];
    const f = parseFeed(wrap(...bad, raw));
    expect(f.pilots).toHaveLength(1);
    expect(f.rejected).toBe(bad.length);
  });
  it('keeps a pilot with no flight plan', () => {
    expect(parseFeed(wrap({ ...raw, flight_plan: null })).pilots[0]?.plan).toBeNull();
  });
  it('throws when the whole file is wrong', () => {
    for (const v of [null, [], {}, { general: {}, pilots: [] }, '<html>']) expect(() => parseFeed(v)).toThrow();
  });
});

it('reads filed altitudes in each common form', () => {
  expect(['35000', 'FL350', '350', ' fl090 ', '0', 'VFR', '', null].map(parseFiledAltitude)).toEqual(
    [35000, 35000, 35000, 9000, null, null, null, null],
  );
});

it('accepts a feed address only on vatsim.net', () => {
  const s = (u: unknown): string | null => parseStatus({ data: { v3: [u] } });
  expect(s('https://data.vatsim.net/v3/vatsim-data.json')).toBe('https://data.vatsim.net/v3/vatsim-data.json');
  for (const u of ['https://vatsim.net.evil.com/x', 'http://data.vatsim.net/x', 'https://evilvatsim.net/', 4, undefined]) {
    expect(s(u)).toBeNull();
  }
  expect(parseStatus('down')).toBeNull();
});
