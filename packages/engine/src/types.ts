/** UTC seconds since 1970. Every time in the engine uses this. */
export type Sec = number;

export interface LatLon {
  lat: number;
  lon: number;
}

/** Labels from PROMPT.md, plus ours for assumptions and unverified values. */
export type Label = 'DOCUMENTED' | 'INFERRED' | 'SUBSTITUTE' | 'ASSUMPTION' | 'UNVERIFIED' | 'MEASURED';

/** A setting that carries where it came from. */
export interface Sourced<T> {
  value: T;
  label: Label;
  source: string;
}

export interface Threshold extends LatLon {
  trueDeg: number;
}

/** One way of landing at an airport. */
export interface Landing {
  id: string;
  name: string;
  /** Landing direction, matched against `StarConfig.flows`. */
  flow: string;
  /** In order of preference when all else is equal. */
  runways: string[];
  /** Arrivals per hour by weather. The first is the default. */
  rates: Sourced<Record<string, number>>;
}

export interface StarConfig {
  /** Corner of the airport. A pilot who files the wrong direction is moved to another STAR of the same gate. */
  gate: string;
  flows: string[];
  meterFix: string;
  /** Points after the meter fix where spacing is checked too. */
  check?: string[];
  /** Picks a branch by flow where the FAA data does not list runways. */
  via?: Record<string, string>;
  atcAssigned?: boolean;
  source: string;
}

export interface AirportConfig {
  icao: string;
  name: string;
  /** Date the FAA data took effect, YYYY-MM-DD. */
  navDataEffective: string;
  position: Sourced<LatLon>;
  elevationFt: Sourced<number>;
  runways: Sourced<Record<string, Threshold>>;
  landings: Landing[];
  rateWindowMin: Sourced<number>;
  /** By STAR name without its number. */
  stars: Record<string, StarConfig>;
  spacing: {
    fixNm: Sourced<number>;
    terminalNm: Sourced<number>;
    runwayNm: Sourced<number>;
    runwayBufferNm: Sourced<number>;
    occupancySec: Sourced<number>;
    extraSec: Sourced<number>;
    /** Miles at one point, by name. */
    byPoint: Record<string, number>;
  };
  /** Most delay taken between the meter fix and the runway (dTmax). */
  terminalDelaySec: Sourced<number>;
  freeze: { staMin: Sourced<number>; sequenceMin: Sourced<number> };
  finalJoinNm: Sourced<number>;
  terminalRadiusNm: Sourced<number>;
  flowChangeGapMin: Sourced<number>;
}

export interface FlightPlan {
  /** ICAO type designator, or '' if missing. */
  aircraftType: string;
  departure: string;
  arrival: string;
  rules: string;
  cruiseTasKt: number | null;
  cruiseAltitudeFt: number | null;
  /** As filed, HHMM. */
  departureTime: string;
  enrouteTime: string;
  route: string;
  revision: number;
}

/** One pilot from the feed. Deliberately has no name, CID or remarks. */
export interface PilotReport {
  /** Callsign and logon time. A reconnect gets a new id. */
  id: string;
  callsign: string;
  position: LatLon;
  altitudeFt: number;
  groundspeedKt: number;
  /** When this position was reported, not when the feed was published. */
  reportedAt: Sec;
  plan: FlightPlan | null;
}

export interface FeedSnapshot {
  publishedAt: Sec;
  pilots: PilotReport[];
  prefiles: { callsign: string; plan: FlightPlan }[];
  /** Departure runways by airport, for those whose ATIS says. Nothing else of the ATIS is kept. */
  departing?: Record<string, string[]>;
  /** Records that could not be read. One bad record never drops the others. */
  rejected: number;
}
