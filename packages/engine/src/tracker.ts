import { bearingDeg, destination, distanceNm } from './geo.ts';
import type { FeedSnapshot, LatLon, PilotReport, Sec } from './types.ts';

/**
 * Tracking settings. All are our assumptions (VATSIM approximation: the feed has
 * no vertical speed or ground track), to be replaced by values from recordings.
 */
export const TRACKING = {
  /** Below this a flight is treated as not flying. */
  flyingKt: 50,
  /** Nobody is parked above this, so "stopped" there means paused. */
  highestGroundFt: 15_000,
  /** Smoothing time for vertical speed and track. */
  smoothingSec: 30,
  /** Shortest movement that gives a usable track. */
  minMoveNm: 0.05,
  /** Movement beyond reported speed x this, plus jumpSlackNm, is a jump. */
  jumpFactor: 1.5,
  jumpSlackNm: 1,
  /** Do not move a position forward for longer than this. */
  maxProjectSec: 90,
  /** Keep a flight that vanished from the feed this long (design.md section 9). */
  keepLostSec: 300,
};

export interface Track {
  report: PilotReport;
  /** Direction of travel over the ground, true. Null until it has moved. */
  trackDeg: number | null;
  verticalSpeedFpm: number | null;
  /** Seen flying since we started watching. */
  hasFlown: boolean;
  /** Seen taking off: when, and which way, true. */
  tookOff?: { deg: number; at: Sec };
  /** The last report moved further than its speed allows. */
  jumped: boolean;
  /** Set once the flight is missing from the feed. */
  lostAt: Sec | null;
}

export interface TrackerState {
  publishedAt: Sec;
  tracks: Record<string, Track>;
  /** Departure runways by airport, from the ATIS. */
  departing?: Record<string, string[]>;
}

export const EMPTY_TRACKER: TrackerState = { publishedAt: 0, tracks: {} };

function blendAngle(from: number, to: number, weight: number): number {
  const diff = ((to - from + 540) % 360) - 180;
  return (from + diff * weight + 360) % 360;
}

const isFlying = (r: PilotReport): boolean => r.groundspeedKt >= TRACKING.flyingKt;

/** VATSIM approximation: derive track and vertical speed from two reports. */
export function updateTrack(prev: Track | undefined, report: PilotReport): Track {
  const hasFlown = (prev?.hasFlown ?? false) || isFlying(report);
  if (!prev) {
    return { report, trackDeg: null, verticalSpeedFpm: null, hasFlown, jumped: false, lostAt: null };
  }
  const dt = report.reportedAt - prev.report.reportedAt;
  // Same or older position: keep what we worked out, but accept a changed plan.
  if (dt <= 0) return { ...prev, report: { ...prev.report, plan: report.plan }, hasFlown, lostAt: null };

  const moved = distanceNm(prev.report.position, report.position);
  const fastest = Math.max(prev.report.groundspeedKt, report.groundspeedKt);
  const jumped = moved > (fastest * dt * TRACKING.jumpFactor) / 3600 + TRACKING.jumpSlackNm;
  if (jumped) return { report, trackDeg: null, verticalSpeedFpm: null, hasFlown, ...(prev.tookOff && { tookOff: prev.tookOff }), jumped, lostAt: null };

  const weight = 1 - Math.exp(-dt / TRACKING.smoothingSec);
  let trackDeg = prev.trackDeg;
  if (moved >= TRACKING.minMoveNm) {
    const measured = bearingDeg(prev.report.position, report.position);
    trackDeg = trackDeg === null ? measured : blendAngle(trackDeg, measured, weight);
  }
  const measuredVs = ((report.altitudeFt - prev.report.altitudeFt) / dt) * 60;
  const verticalSpeedFpm =
    prev.verticalSpeedFpm === null
      ? measuredVs
      : prev.verticalSpeedFpm + (measuredVs - prev.verticalSpeedFpm) * weight;
  // The first move after starting to fly is still along the runway.
  const off = !isFlying(prev.report) && isFlying(report) && moved >= TRACKING.minMoveNm ? { deg: bearingDeg(prev.report.position, report.position), at: report.reportedAt } : prev.tookOff;
  return { report, trackDeg, verticalSpeedFpm, hasFlown, ...(off && { tookOff: off }), jumped, lostAt: null };
}

/** Next tracker state. Flights missing from the feed are kept briefly as lost. */
export function step(prev: TrackerState, feed: FeedSnapshot, now: Sec): TrackerState {
  if (feed.publishedAt < prev.publishedAt) return prev; // an older copy arrived late
  const tracks: Record<string, Track> = {};
  const online = new Set<string>();
  for (const p of feed.pilots) {
    tracks[p.id] = updateTrack(prev.tracks[p.id], p);
    online.add(p.callsign);
  }
  for (const [id, t] of Object.entries(prev.tracks)) {
    // A returning pilot has a new id, so the lost copy must go or they show twice.
    if (tracks[id] || online.has(t.report.callsign)) continue;
    const lostAt = t.lostAt ?? now;
    if (now - lostAt < TRACKING.keepLostSec) tracks[id] = { ...t, lostAt };
  }
  return { publishedAt: feed.publishedAt, tracks, ...(feed.departing && { departing: feed.departing }) };
}

/** Where the aircraft should be at `now`, moved along its track from its own report. */
export function positionAt(t: Track, now: Sec): LatLon {
  const age = Math.min(now - t.report.reportedAt, TRACKING.maxProjectSec);
  if (t.trackDeg === null || age <= 0 || !isFlying(t.report)) return t.report.position;
  return destination(t.report.position, t.trackDeg, (t.report.groundspeedKt * age) / 3600);
}
