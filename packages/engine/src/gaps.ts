import { distanceNm } from './geo.ts';
import type { AirportConfig, Threshold } from './types.ts';

/** FAA wake spacing in nm, by leader then follower. Missing pairs have no wake minimum. */
export type WakeTable = Record<string, Record<string, number>>;

export interface Wake {
  order: string;
  checked: string;
  onApproach: WakeTable;
  directlyBehind: WakeTable;
  /** Ahead of and behind a flight whose category is not known. */
  unknownNm: number;
  /** Runways closer than this count as one. */
  sameRunwayFt: number;
  /** Seconds between takeoffs from one runway, by leader then follower. */
  departureSec: WakeTable;
  /** For any other pair, and behind a leader whose category is not known. */
  takeoffSec: number;
  unknownTakeoffSec: number;
}

export interface Crosser {
  cwt: string | null;
  groundspeedKt: number;
}

export interface Gap {
  sec: number;
  nm: number;
}

const wakeNm = (table: WakeTable, leader: string | null, follower: string | null, unknownNm: number): number =>
  leader && follower ? (table[leader]?.[follower] ?? 0) : unknownNm;

/**
 * Seconds between two flights over a fix. TP-2014 eq. 1 uses the trailing aircraft's
 * speed. We use the slower of the two, so the miles are there both when the leader
 * crosses and when the follower does (ours).
 */
export function fixGap(leader: Crosser, follower: Crosser, spacingNm: number, wake: Wake, extraSec: number): Gap {
  const nm = Math.max(spacingNm, wakeNm(wake.directlyBehind, leader.cwt, follower.cwt, wake.unknownNm));
  return { nm, sec: Math.ceil((3600 * nm) / Math.min(leader.groundspeedKt, follower.groundspeedKt)) + extraSec };
}

/** Seconds between two landings. TP-2014 eq. 1 with the trailing speed; buffers as in Wong pp. 35-38. */
export function runwayGap(leader: Crosser, follower: Crosser, spacing: AirportConfig['spacing'], wake: Wake, extraSec: number): Gap {
  const nm =
    Math.max(spacing.runwayNm.value, wakeNm(wake.onApproach, leader.cwt, follower.cwt, wake.unknownNm)) + spacing.runwayBufferNm.value;
  return { nm, sec: Math.ceil((3600 * nm) / follower.groundspeedKt) + spacing.occupancySec.value + extraSec };
}

/** Seconds between two takeoffs from the same runway. Wake: JO 7110.65BB para 3-9-6 f and g. The rest is ours. */
export const takeoffGap = (leader: string | null, follower: string | null, wake: Wake): number =>
  leader === null ? wake.unknownTakeoffSec : Math.max(wake.takeoffSec, follower === null ? Math.max(0, ...Object.values(wake.departureSec[leader] ?? {})) : (wake.departureSec[leader]?.[follower] ?? 0));

/**
 * Runways that share a wake, by runway. Each group is named after its first runway.
 * JO 7110.65BB para 5-5-4: parallel runways under 2,500 ft apart count as one.
 */
export function runwayGroups(runways: Record<string, Threshold>, wake: Wake): Record<string, string> {
  const group: Record<string, string> = {};
  for (const [name, r] of Object.entries(runways)) {
    const twin = Object.keys(group).find((other) => {
      const o = runways[other];
      if (!o || o.trueDeg !== r.trueDeg) return false;
      const course = (r.trueDeg * Math.PI) / 180;
      const east = (o.lon - r.lon) * 60 * Math.cos((r.lat * Math.PI) / 180);
      const north = (o.lat - r.lat) * 60;
      return distanceNm(o, r) < 5 && Math.abs(east * Math.cos(course) - north * Math.sin(course)) * 6076.1 < wake.sameRunwayFt;
    });
    group[name] = twin ? (group[twin] ?? twin) : name;
  }
  return group;
}
