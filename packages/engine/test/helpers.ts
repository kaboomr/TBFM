import { readFileSync } from 'node:fs';
import type { AirportConfig, FeedSnapshot, FlightPlan, PilotReport } from '../src/index.ts';

export const KDFW = JSON.parse(
  readFileSync(new URL('../../../config/airports/KDFW.json', import.meta.url), 'utf8'),
) as AirportConfig;
export const FIELD = KDFW.position.value;
export const T0 = 1_800_000_000;

export function plan(over: Partial<FlightPlan> = {}): FlightPlan {
  return {
    aircraftType: 'B738', departure: 'KIAH', arrival: 'KDFW', rules: 'I', cruiseTasKt: 450,
    cruiseAltitudeFt: 34000, departureTime: '1200', enrouteTime: '0100', route: 'DCT', revision: 1, ...over,
  };
}

export function pilot(over: Partial<PilotReport> = {}): PilotReport {
  const callsign = over.callsign ?? 'AAL1';
  return {
    id: `${callsign}|1`, callsign, position: { lat: 30, lon: -97 }, altitudeFt: 30000,
    groundspeedKt: 400, reportedAt: T0, plan: plan(), ...over,
  };
}

export const feed = (publishedAt: number, ...pilots: PilotReport[]): FeedSnapshot => ({
  publishedAt, pilots, prefiles: [], rejected: 0,
});
