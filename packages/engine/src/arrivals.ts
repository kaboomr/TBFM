import { distanceNm } from './geo.ts';
import { positionAt, TRACKING, type Track, type TrackerState } from './tracker.ts';
import type { AirportConfig, FeedSnapshot, LatLon, Sec } from './types.ts';

/** Our assumptions, used only to sort flights into groups on screen. */
export const ARRIVALS = {
  airportRadiusNm: 5,
  /** Landed flights are no higher above the field than this. */
  groundMarginFt: 500,
  levelFpm: 300,
  stalePositionSec: 60,
  nearbyNm: 60,
  nearbyBelowFt: 18_000,
};

export type ArrivalStatus = 'airborne' | 'stopped' | 'lost' | 'onGround' | 'landed' | 'atAirport';
export type Phase = 'climbing' | 'level' | 'descending' | 'unknown';

export interface Arrival {
  id: string;
  callsign: string;
  aircraftType: string;
  departure: string;
  status: ArrivalStatus;
  phase: Phase;
  distanceNm: number;
  altitudeFt: number;
  groundspeedKt: number;
  /** Simple ETA. Null when it cannot be worked out; `notes` says why. */
  eta: Sec | null;
  positionAgeSec: number;
  notes: string[];
}

export interface ArrivalsView {
  /** Flights with a simple ETA, earliest first. */
  withEta: Arrival[];
  /** In the air, or just lost, with no ETA. Must always be shown. */
  withoutEta: Arrival[];
  notDeparted: Arrival[];
  onAirport: Arrival[];
  /** Flying near the airport with no usable flight plan. Must always be shown. */
  unknownNearby: Arrival[];
  prefiledCount: number;
}

/**
 * Simple ETA: straight-line distance remaining / current groundspeed.
 * This is the baseline named in PROMPT.md "ETA tests". It ignores route, wind,
 * and speed changes. It must not be used for metering.
 */
export function simpleEta(position: LatLon, groundspeedKt: number, airport: LatLon, now: Sec): Sec | null {
  if (!(groundspeedKt >= TRACKING.flyingKt)) return null;
  return now + (3600 * distanceNm(position, airport)) / groundspeedKt;
}

/** VATSIM approximation: the feed has no flight phase, so use smoothed vertical speed. */
export function phaseOf(t: Track): Phase {
  if (t.verticalSpeedFpm === null) return 'unknown';
  if (t.verticalSpeedFpm > ARRIVALS.levelFpm) return 'climbing';
  if (t.verticalSpeedFpm < -ARRIVALS.levelFpm) return 'descending';
  return 'level';
}

/** VATSIM approximation: ground state from speed, height and distance only. */
function statusOf(t: Track, distance: number, airport: AirportConfig): ArrivalStatus {
  if (t.lostAt !== null) return 'lost';
  const { groundspeedKt, altitudeFt } = t.report;
  if (groundspeedKt >= TRACKING.flyingKt) return 'airborne';
  const onField =
    distance <= ARRIVALS.airportRadiusNm &&
    altitudeFt <= airport.elevationFt.value + ARRIVALS.groundMarginFt;
  if (onField) return t.hasFlown ? 'landed' : 'atAirport';
  if (t.hasFlown || altitudeFt > TRACKING.highestGroundFt) return 'stopped';
  return 'onGround';
}

function describe(t: Track, airport: AirportConfig, now: Sec): Arrival {
  const field = airport.position.value;
  const position = positionAt(t, now);
  const distance = distanceNm(position, field);
  const status = statusOf(t, distance, airport);
  const age = Math.max(0, now - t.report.reportedAt);
  const eta = status === 'airborne' ? simpleEta(position, t.report.groundspeedKt, field, now) : null;

  const notes: string[] = [];
  if (status === 'lost') notes.push('Disconnected');
  if (status === 'stopped') notes.push('Stopped: paused, or landed elsewhere');
  if (t.jumped) notes.push('Position jumped');
  if (status === 'airborne' && age > ARRIVALS.stalePositionSec) notes.push('Old position');
  if (!t.report.plan?.aircraftType) notes.push('No aircraft type');

  return {
    id: t.report.id,
    callsign: t.report.callsign,
    aircraftType: t.report.plan?.aircraftType ?? '',
    departure: t.report.plan?.departure ?? '',
    status,
    phase: phaseOf(t),
    distanceNm: distance,
    altitudeFt: t.report.altitudeFt,
    groundspeedKt: t.report.groundspeedKt,
    eta,
    positionAgeSec: age,
    notes,
  };
}

/** Ties break by flight id, so the same input always gives the same order. */
const byId = (a: Arrival, b: Arrival): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const byDistance = (a: Arrival, b: Arrival): number => a.distanceNm - b.distanceNm || byId(a, b);
const byEta = (a: Arrival, b: Arrival): number => (a.eta ?? Infinity) - (b.eta ?? Infinity) || byId(a, b);

const hasDestination = (t: Track): boolean => /^[A-Z][A-Z0-9]{3}$/.test(t.report.plan?.arrival ?? '');

export function arrivalsView(
  state: TrackerState,
  prefiles: FeedSnapshot['prefiles'],
  airport: AirportConfig,
  now: Sec,
): ArrivalsView {
  const inbound: Arrival[] = [];
  const unknownNearby: Arrival[] = [];
  for (const t of Object.values(state.tracks)) {
    if (t.report.plan?.arrival === airport.icao) {
      inbound.push(describe(t, airport, now));
    } else if (!hasDestination(t) && t.report.altitudeFt < ARRIVALS.nearbyBelowFt) {
      const a = describe(t, airport, now);
      if (a.status !== 'airborne' || a.distanceNm > ARRIVALS.nearbyNm) continue;
      const reason = t.report.plan ? 'No usable destination' : 'No flight plan';
      unknownNearby.push({ ...a, eta: null, notes: [reason, ...a.notes.filter((n) => n !== 'No aircraft type')] });
    }
  }
  const connected = new Set(Object.values(state.tracks).map((t) => t.report.callsign));
  return {
    withEta: inbound.filter((a) => a.eta !== null).sort(byEta),
    withoutEta: inbound.filter((a) => a.status === 'stopped' || a.status === 'lost').sort(byDistance),
    notDeparted: inbound.filter((a) => a.status === 'onGround').sort(byDistance),
    onAirport: inbound.filter((a) => a.status === 'landed' || a.status === 'atAirport').sort(byId),
    unknownNearby: unknownNearby.sort(byDistance),
    prefiledCount: prefiles.filter((p) => p.plan.arrival === airport.icao && !connected.has(p.callsign)).length,
  };
}
