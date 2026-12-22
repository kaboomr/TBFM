import type { FlowMatch, FlowRule } from './flows.ts';
import { distanceNm } from './geo.ts';
import type { FlowContext, FlowFlight, FlowPlan, FlowState } from './releases.ts';
import type { LatLon, Sec } from './types.ts';

/**
 * Final check of a flow plan. It moves every aircraft along its path in time and measures
 * the miles between them, where the scheduler compares times at places. It shares no spacing
 * code with it, so a mistake there cannot hide itself. All settings are ours.
 */
export const FLOW_CHECK = {
  /** Rounding, and straight lines between the points of a path. */
  toleranceNm: 0.2,
  toleranceSec: 1,
  widthNm: 5,
  terminalNm: 40,
  /** Paths are sampled every 5 nm, so the last stretch before the terminal area may be missed. */
  edgeNm: 5,
};

export interface FlowProblem {
  rule: 'spacing' | 'past' | 'takeoff' | 'early' | 'missing';
  /** Leader first. */
  ids: string[];
  text: string;
}

interface Mover {
  f: FlowFlight;
  match: FlowMatch;
  points: { at: LatLon; time: Sec; nm: number; kt: number }[];
  early: number;
  late: number;
  ground: boolean;
  /** Already given its time, so a small change in a prediction is not reported. */
  issued: boolean;
}

/** Everything about a mover at one time, by straight lines between its points. */
function where(m: Mover, time: Sec): { at: LatLon; nm: number; kt: number } | null {
  const i = m.points.findIndex((p) => p.time > time);
  const [a, b] = [m.points[i - 1], m.points[i]];
  if (i <= 0 || !a || !b) return null;
  const share = (time - a.time) / (b.time - a.time);
  const mix = (x: number, y: number): number => x + share * (y - x);
  return { at: { lat: mix(a.at.lat, b.at.lat), lon: mix(a.at.lon, b.at.lon) }, nm: mix(a.nm, b.nm), kt: mix(a.kt, b.kt) };
}

function whenAt(m: Mover, nm: number): { time: Sec; kt: number; at: LatLon } | null {
  const i = m.points.findIndex((p) => p.nm >= nm - 1e-9);
  const [a, b] = [m.points[Math.max(0, i - 1)], m.points[i]];
  if (i < 0 || !a || !b) return null;
  const share = b.nm === a.nm ? 0 : (nm - a.nm) / (b.nm - a.nm);
  const mix = (x: number, y: number): number => x + share * (y - x);
  return { time: mix(a.time, b.time), kt: mix(a.kt, b.kt), at: { lat: mix(a.at.lat, b.at.lat), lon: mix(a.at.lon, b.at.lon) } };
}

const near = (p: LatLon, places: (LatLon | null)[], nm: number): boolean => places.some((x) => x !== null && distanceNm(p, x) < nm);

function pair(rule: FlowRule, a: Mover, b: Mover, ctx: FlowContext): FlowProblem | null {
  const crossA = whenAt(a, a.match.nm);
  const crossB = whenAt(b, b.match.nm);
  if (!crossA || !crossB) return null;
  const [lead, trail, first, second] = crossA.time < crossB.time || (crossA.time === crossB.time && a.f.id < b.f.id) ? [a, b, crossA, crossB] : [b, a, crossB, crossA];
  const wake = lead.f.cwt && trail.f.cwt ? (ctx.wake.directlyBehind[lead.f.cwt]?.[trail.f.cwt] ?? 0) : ctx.wake.unknownNm;
  const miles = Math.max(rule.miles, wake);
  const ids = [lead.f.id, trail.f.id];
  const say = (kind: FlowProblem['rule'], text: string): FlowProblem => ({ rule: kind, ids, text: `${trail.f.callsign} is ${text} ${lead.f.callsign}, ${rule.name}` });

  // The worst the two windows allow: the one ahead takes off late and the one behind early.
  const close = lead.late + trail.early;
  const gap = second.time - first.time - close;
  const needed = (miles / Math.min(first.kt, second.kt)) * 3600;
  const slack = lead.issued || trail.issued ? (ctx.alertSec ?? 0) : 0;
  if (gap < needed - FLOW_CHECK.toleranceSec - slack) return say('spacing', `${Math.round(gap)} s behind, and needs ${Math.ceil(needed)} s behind,`);

  // The miles themselves, by moving both. If it is still on the ground then, how far on the one ahead is later.
  const behind = where(trail, first.time + close);
  const onward = where(lead, second.time - close);
  const apart = trail.match.nm >= miles ? behind && trail.match.nm - behind.nm : onward && onward.nm - lead.match.nm;
  if (apart !== null && apart < miles - FLOW_CHECK.toleranceNm - (slack * Math.max(first.kt, second.kt)) / 3600) return say('spacing', `${apart.toFixed(1)} nm behind at the place, and needs ${miles} nm behind,`);
  // Nothing before the place is checked: they may be closer on the way to it.
  // And for a while past it, so that a faster one does not close up.
  for (let x = 5; x <= rule.pastNm; x += 5) {
    const [p, q] = [whenAt(lead, lead.match.nm + x), whenAt(trail, trail.match.nm + x)];
    if (!p || !q || distanceNm(p.at, q.at) > FLOW_CHECK.widthNm || near(p.at, [lead.f.goal, trail.f.goal], FLOW_CHECK.terminalNm + FLOW_CHECK.edgeNm)) break;
    if (q.time - p.time - close < needed - 5 * FLOW_CHECK.toleranceSec - slack) return say('past', `closing up to ${Math.round(q.time - p.time - close)} s, ${x} nm past the place, behind`);
  }
  return null;
}

/** Problems in a plan. `released` are flights already given a time, and `others` are only planned. */
export function checkFlows(plan: FlowPlan, state: FlowState, flights: FlowFlight[], ctx: FlowContext): FlowProblem[] {
  const out: FlowProblem[] = [];
  const rows = new Map(plan.departures.map((r) => [r.id, r]));
  const flying = new Set(plan.airborne.map((r) => r.id));
  const active = ctx.rules.filter((r) => r.active);
  const takeoffs: { f: FlowFlight; at: Sec }[] = [];

  const moverOf = (f: FlowFlight): Omit<Mover, 'match'> | null => {
    const row = rows.get(f.id);
    if (f.airborne) {
      if (state.controls[f.id]?.sta) return null; // its path is the controller's own wish
      return { f, early: 0, late: 0, ground: false, issued: false, points: listOf(f, ctx.now) };
    }
    if (!row || row.stage === 'notReady' || row.release === null) return null;
    const { earlySec, lateSec } = row.window;
    return { f, ground: true, issued: row.stage === 'issued', points: listOf(f, row.release), early: Math.min(earlySec, Math.max(0, row.release - ctx.now)), late: row.release < ctx.now ? Math.max(0, lateSec - (ctx.now - row.release)) : lateSec };
  };

  const movers = new Map<string, Omit<Mover, 'match'>>();
  for (const f of flights) {
    const covered = f.matches.some((m) => active.some((r) => r.id === m.rule));
    if (!covered) continue;
    if (!rows.has(f.id) && !flying.has(f.id)) out.push({ rule: 'missing', ids: [f.id], text: `${f.callsign} is in a flow but not in the plan` });
    const row = rows.get(f.id);
    if (row?.release != null && row.release < row.earliest) out.push({ rule: 'early', ids: [f.id], text: `${f.callsign} cannot take off by its release` });
    const mover = moverOf(f);
    if (!mover) continue;
    movers.set(f.id, mover);
    if (mover.ground) takeoffs.push({ f, at: row?.release ?? 0 });
  }

  for (const rule of active) {
    const list = flights.flatMap((f): Mover[] => {
      const mover = movers.get(f.id);
      const match = f.matches.find((m) => m.rule === rule.id);
      return mover && match ? [{ ...mover, match }] : [];
    });
    for (const [i, a] of list.entries()) {
      for (const b of list.slice(i + 1)) {
        // Overflights are not ours to space. They are listed as too close instead. Nor is one that is exempt.
        if ((!a.ground && !b.ground) || a.match.exempt || b.match.exempt || !a.match.streams.some((s) => b.match.streams.includes(s))) continue;
        const problem = pair(rule, a, b, ctx);
        if (problem) out.push(problem);
      }
    }
  }

  takeoffs.sort((a, b) => a.at - b.at);
  for (const [i, a] of takeoffs.entries()) {
    for (const b of takeoffs.slice(i + 1)) {
      const [x, y] = [state.controls[a.f.id]?.runway, state.controls[b.f.id]?.runway];
      if (a.f.departure !== b.f.departure || (x && y && x !== y)) continue;
      const wake = a.f.cwt === null ? ctx.wake.unknownTakeoffSec : b.f.cwt === null ? 0 : (ctx.wake.departureSec[a.f.cwt]?.[b.f.cwt] ?? 0);
      const needed = Math.max(ctx.wake.takeoffSec, wake);
      if (b.at - a.at < needed) out.push({ rule: 'takeoff', ids: [a.f.id, b.f.id], text: `${b.f.callsign} takes off ${b.at - a.at} s after ${a.f.callsign} at ${a.f.departure}. Needs ${needed} s` });
    }
  }
  return out;
}

function listOf(f: FlowFlight, takeoff: Sec): Mover['points'] {
  const m = f.path(takeoff);
  return m.at.map((at, i) => ({ at, time: m.time[i] ?? 0, nm: m.nm[i] ?? 0, kt: m.kt[i] ?? 0 }));
}
