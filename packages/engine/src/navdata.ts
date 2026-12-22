import type { LatLon } from './types.ts';

/** [lowest ft, highest ft, highest kt CAS]. Null means no limit. */
export type Limit = [number | null, number | null, number | null];

/** A SID or STAR, in the order it is flown. */
export interface Procedure {
  /** As published, with its number, e.g. BEREE3. */
  code: string;
  /** The shared part, one per runway group. No runways listed means all. */
  bodies: { runways: string[]; points: string[] }[];
  /** Named by where it starts (STAR) or ends (SID). */
  transitions: Record<string, string[]>;
  /** By fix, from the FAA CIFP. Missing for procedures the CIFP leaves out. */
  limits?: Record<string, Limit>;
}

/** Procedures for airports whose codes share two letters, by name without its number. */
export type ProcedureShard = Record<string, { sids: Record<string, Procedure>; stars: Record<string, Procedure> }>;

/** Center (ARTCC) boundaries as flat lat, lon rings, for high and for low altitudes. */
export type Centers = Record<string, { high: number[]; low: number[] }>;

/** Navigation data as built by tools/navdata. */
export interface NavData {
  effective: string;
  /** Flat lat, lon pairs: one name can be used in several places. */
  points: Record<string, number[]>;
  /** Magnetic variation the FAA lists for a VOR, east positive, one for each pair in `points`. It is set when the VOR is aligned, so it can be years old. */
  variation?: Record<string, (number | null)[]>;
  airways: Record<string, string[][]>;
  airports: Record<string, [lat: number, lon: number, elevationFt: number]>;
  /** Airports the FAA does not list, from OurAirports. Only where they are: no fixes or procedures. */
  world?: Record<string, [lat: number, lon: number, elevationFt: number]>;
  centers?: Centers;
  /** Loaded as needed. */
  procedures: ProcedureShard;
}

export const airportPosition = (nav: NavData, icao: string): LatLon | null => {
  const a = Object.hasOwn(nav.airports, icao) ? nav.airports[icao] : nav.world && Object.hasOwn(nav.world, icao) ? nav.world[icao] : undefined;
  return a ? { lat: a[0], lon: a[1] } : null;
};

/**
 * Whether the FAA data has the fixes and procedures around an airport. It also lists some Canadian
 * and Caribbean airports, but not what is around them. Goes by the first letters of US codes.
 */
export const inFaaData = (nav: NavData, icao: string): boolean => /^(K|P|T[IJ]|NST)/.test(icao) && Object.hasOwn(nav.airports, icao);
