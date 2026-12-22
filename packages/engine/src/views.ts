import { trailGap } from './motion.ts';
import { type FlowPlan, type Neighbour, type Stage, type Window } from './releases.ts';
import { closures, delayOf, needsHold, type Schedule, type Settings, type Slot } from './schedule.ts';
import type { FlowRule } from './flows.ts';
import type { AirportConfig, Sec, Sourced } from './types.ts';

/** What the screens show, worked out without a screen. All of it is ours, except where noted. */
export const VIEW = {
  /** Load graph bins (PROMPT.md, Interface). */
  binSec: 900,
  /** A delay below this counts as none. */
  onTimeSec: 10,
  /** Longest chain of leaders to follow. */
  chain: 6,
};

/** Spacing and freeze settings a controller has changed. Missing means as in the airport's file. */
export interface Tuning {
  fixNm?: number;
  terminalNm?: number;
  runwayNm?: number;
  runwayBufferNm?: number;
  staMin?: number;
  sequenceMin?: number;
}

/** The airport with a controller's settings in place of its own. */
export function tuned(airport: AirportConfig, t: Tuning): AirportConfig {
  const own = (s: Sourced<number>, value: number | undefined): Sourced<number> =>
    value === undefined || value === s.value ? s : { value, label: 'ASSUMPTION', source: 'Set by the controller' };
  const { spacing, freeze } = airport;
  return {
    ...airport,
    spacing: {
      ...spacing, fixNm: own(spacing.fixNm, t.fixNm), terminalNm: own(spacing.terminalNm, t.terminalNm),
      runwayNm: own(spacing.runwayNm, t.runwayNm), runwayBufferNm: own(spacing.runwayBufferNm, t.runwayBufferNm),
    },
    freeze: { staMin: own(freeze.staMin, t.staMin), sequenceMin: own(freeze.sequenceMin, t.sequenceMin) },
  };
}

/** How a flight can lose its delay: not needed, slowing down, vectors as well, or only a hold. */
export type Absorb = 'none' | 'speed' | 'vectors' | 'hold';
export function absorbOf(s: Slot, now: Sec): Absorb {
  const d = delayOf(s);
  return needsHold(s, now) ? 'hold' : d < VIEW.onTimeSec ? 'none' : d <= s.speedSec ? 'speed' : 'vectors';
}

export interface WhyLink {
  id: string;
  callsign: string;
  point: string;
  /** The rule and the leader, or null if this flight is on its ETA. */
  why: string | null;
  leader: string | null;
}

/** Why a flight has its time, then why its leader has its own, and so on to the front of the queue. */
export function whyChain(schedule: Schedule, id: string): WhyLink[] {
  const out: WhyLink[] = [];
  const seen = new Set<string>();
  let next: string | null = id;
  while (next !== null && !seen.has(next) && out.length < VIEW.chain) {
    seen.add(next);
    const slot = schedule.slots.find((s) => s.id === next);
    // One that has gone over the place already has no time left to explain.
    if (!slot) break;
    const stop = slot.stops.findLast((s) => s.why !== null) ?? slot.stops.at(-1);
    if (!stop) break;
    const leader = stop.whyId === null ? null
      : schedule.slots.find((s) => s.id === stop.whyId)?.callsign ?? schedule.passed.find((p) => p.id === stop.whyId)?.callsign ?? null;
    out.push({ id: slot.id, callsign: slot.callsign, point: stop.point, why: stop.why, leader });
    next = stop.whyId;
  }
  return out;
}

export interface LoadBin {
  from: Sec;
  to: Sec;
  /** Flights whose own ETA is in the bin: the demand. */
  expected: number;
  /** Flights with a scheduled landing in the bin. */
  scheduled: number;
  /** Could have landed by the end of the bin, but are scheduled later. */
  waiting: number;
  /** Landings the rate allows in the part of the bin still ahead. */
  capacity: number;
}

/**
 * Landing demand against the acceptance rate. The first bin is only what is left of it, because
 * flights that have landed are no longer counted. A runway closed on its own does not lower the
 * capacity, because the rate does not say how it is shared.
 */
export function loadBins(flights: { eta: Sec; sta: Sec | null }[], airport: AirportConfig, settings: Settings, now: Sec, bins: number): LoadBin[] {
  const closed = closures(airport, settings);
  const start = Math.floor(now / VIEW.binSec) * VIEW.binSec;
  const rateAt = (t: Sec): number => {
    const active = settings.landings.filter((l) => l.from === null || l.from <= t).at(-1);
    const runways = airport.landings.find((l) => l.id === active?.id)?.runways ?? [];
    const shut = (r: string): boolean => (closed[r] ?? []).some((f) => f.after < t && t < f.before)
      || settings.blocked.some((b) => (b.point === '*' || b.point === `RWY ${r}`) && b.from <= t && t < b.to);
    const open = runways.some((r) => !shut(r));
    return active && open ? active.rate : 0;
  };
  return Array.from({ length: bins }, (_, i) => {
    const from = start + i * VIEW.binSec;
    const to = from + VIEW.binSec;
    let capacity = 0;
    // By the half minute, which is finer than any closure can be entered.
    for (let t = from + 15; t < to; t += 30) if (t >= now) capacity += rateAt(t) / 120;
    const inBin = (t: Sec): boolean => t < to && (t >= from || i === 0);
    return {
      from, to, capacity: Math.round(capacity * 10) / 10,
      expected: flights.filter((f) => inBin(f.eta)).length,
      scheduled: flights.filter((f) => f.sta !== null && inBin(f.sta)).length,
      waiting: flights.filter((f) => f.eta < to && f.sta !== null && f.sta >= to).length,
    };
  });
}

/**
 * Moves labels apart so that none overlap, with the least total squared movement, and keeps their
 * order and inside the limits. `at` must be sorted. Standard pooling of neighbours (isotonic
 * regression with bounds). If they cannot all fit, the ones at the top end run over.
 */
export function spread(at: number[], gap: number, least = -Infinity, most = Infinity): number[] {
  const groups: { sum: number; n: number }[] = [];
  for (const [i, y] of at.entries()) {
    let group = { sum: y - i * gap, n: 1 };
    for (let last = groups.at(-1); last && last.sum / last.n > group.sum / group.n; last = groups.at(-1)) {
      groups.pop();
      group = { sum: group.sum + last.sum, n: group.n + last.n };
    }
    groups.push(group);
  }
  const highest = most - (at.length - 1) * gap;
  return groups.flatMap((g) => Array.from({ length: g.n }, () => Math.max(least, Math.min(highest, g.sum / g.n)))).map((y, i) => y + i * gap);
}

export interface StreamFlight {
  id: string;
  callsign: string;
  airborne: boolean;
  /** Null for a flight in the air. */
  stage: Stage | null;
  assumed: boolean;
  at: Sec;
  /** False for a flight nobody has called ready. It is shown its next time, and holds nothing. */
  held: boolean;
  window: Window;
}

export interface StreamPair extends Omit<Neighbour, 'id' | 'callsign'> {
  lead: { id: string; callsign: string; at: Sec };
  trail: { id: string; callsign: string; at: Sec };
  /** Seconds these two need between them at the place, overtaking after it included. */
  needSec: number;
  /** About how many more departures fit between them. */
  room: number;
}

/** Everything that crosses the place of one flow, in order, with the spacing between each pair. */
export function streamAt(plan: FlowPlan, rule: FlowRule, window: Window): { flights: StreamFlight[]; pairs: StreamPair[] } {
  const none: Window = { earlySec: 0, lateSec: 0 };
  const all = [
    ...plan.airborne.map((f) => ({ f, stage: null as Stage | null, assumed: f.assumed, window: none })),
    ...plan.departures.map((f) => ({ f, stage: f.stage as Stage | null, assumed: false, window: f.window })),
  ].flatMap(({ f, stage, assumed, window: own }) => {
    const c = f.crossings.find((x) => x.rule === rule.id);
    return c ? [{ c, flight: { id: f.id, callsign: f.callsign, airborne: stage === null, stage, assumed, at: c.at, held: stage !== 'notReady', window: own } }] : [];
  }).sort((a, b) => a.c.at - b.c.at || (a.flight.id < b.flight.id ? -1 : 1));

  const pairs = all.flatMap(({ c, flight }): StreamPair[] => {
    const lead = c.ahead && all.find((x) => x.flight.id === c.ahead?.id);
    if (!lead || !c.ahead || !flight.held) return [];
    const { callsign, sec, nm, needNm, nowNm, spareSec, spareNm } = c.ahead;
    const one = trailGap(rule.miles, c.groundspeedKt, c.groundspeedKt) + rule.extraSec;
    const free = sec - one - lead.flight.window.lateSec - flight.window.earlySec;
    return [{
      sec, nm, needNm, nowNm, spareSec, spareNm, needSec: sec - spareSec, room: Math.max(0, Math.floor(free / (one + window.earlySec + window.lateSec))),
      lead: { id: lead.flight.id, callsign, at: lead.c.at }, trail: { id: flight.id, callsign: flight.callsign, at: c.at },
    }];
  });
  return { flights: all.map((x) => x.flight), pairs };
}


/** Released from the airport of a ladder, but not in its flow. It still needs the runway. */
export interface OtherRelease {
  id: string;
  callsign: string;
  departure: string;
  arrival: string;
  wheelsUp: Sec;
}

export interface LadderFlight extends StreamFlight {
  /** Leaves from the airport of this ladder, or any if it is for all, and is still on the ground. */
  own: boolean;
  /** Its release. For anyone else, the takeoff from this airport that would meet it at the place. */
  wheelsUp: Sec;
}

/**
 * The stream of one flow by takeoff time from one airport: what a controller giving releases there
 * works in. `flyingSec` is how long a departure takes from wheels-up to the place. With no airport
 * given, departures from everywhere are on it, each at its own takeoff time. Ours.
 */
export function ladderAt(plan: FlowPlan, rule: FlowRule, window: Window, airport: string | null, flyingSec: number): { flights: LadderFlight[]; pairs: (StreamPair & { from: Sec; to: Sec })[]; others: OtherRelease[] } {
  const { flights, pairs } = streamAt(plan, rule, window);
  const placed = flights.map((f): LadderFlight => {
    const row = f.airborne ? undefined : plan.departures.find((d) => d.id === f.id);
    const own = row !== undefined && row.release !== null && (airport === null || row.departure === airport);
    return { ...f, own, wheelsUp: own ? (row.release ?? f.at) : f.at - flyingSec };
  }).sort((a, b) => a.wheelsUp - b.wheelsUp || (a.id < b.id ? -1 : 1));
  const at = new Map(placed.map((f) => [f.id, f.wheelsUp]));
  const here = new Set(airport === null ? placed.flatMap((f) => plan.departures.find((d) => f.own && d.id === f.id)?.departure ?? []) : [airport]);
  return {
    flights: placed,
    // Without these, the gaps they leave for the runway look like mistakes.
    others: plan.departures.flatMap((d) => (d.stage === 'issued' && d.release !== null && here.has(d.departure) && !at.has(d.id)
      ? [{ id: d.id, callsign: d.callsign, departure: d.departure, arrival: d.arrival, wheelsUp: d.release }] : [])).sort((a, b) => a.wheelsUp - b.wheelsUp),
    // From airports at different distances, the one that takes off first may cross second.
    pairs: pairs.map((p) => {
      const [a, b] = [at.get(p.lead.id) ?? 0, at.get(p.trail.id) ?? 0];
      return { ...p, from: Math.min(a, b), to: Math.max(a, b) };
    }).sort((a, b) => a.from + a.to - b.from - b.to),
  };
}
