import type { FlowMatch, FlowRule } from './flows.ts';
import { bearingDeg, distanceNm } from './geo.ts';
import type { FlowContext, FlowFlight, FlowPlan, FlowState } from './releases.ts';
import type { LatLon, Sec } from './types.ts';

/**
 * Final check of a flow plan. It moves every aircraft along its path in time and measures
 * the miles between them, where the scheduler compares times at places. It shares no spacing
 * code with it, so a mistake there cannot hide itself. All settings are ours.
 */
export const FLOW_CHECK = {
  stepSec: 10,
  /** Just before an angled merge the two ways of measuring differ by up to 0.7 nm. The rest is rounding. */
  toleranceNm: 0.8,
  toleranceSec: 1,
  widthNm: 5,
  terminalNm: 40,
  /** Paths are sampled every 5 nm, so the last stretch before the terminal area may be missed. */
  edgeNm: 5,
};

export interface FlowProblem {
  rule: 'spacing' | 'join' | 'past' | 'takeoff' | 'early' | 'missing';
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

/** Where a position falls on another flight's path, if it is on it and going the same way. */
function along(m: Mover, p: LatLon, course: number): number | null {
  let best: { off: number; nm: number } | null = null;
  const k = Math.cos((p.lat * Math.PI) / 180);
  for (let i = 1; i < m.points.length; i++) {
    const [a, b] = [m.points[i - 1], m.points[i]];
    if (!a || !b) continue;
    const [bx, by] = [(b.at.lon - a.at.lon) * k * 60, (b.at.lat - a.at.lat) * 60];
    const [px, py] = [(p.lon - a.at.lon) * k * 60, (p.lat - a.at.lat) * 60];
    const length = Math.hypot(bx, by) || 1;
    const run = (px * bx + py * by) / length;
    if (run < -0.7 || run > length + 0.7) continue;
    const share = Math.max(0, Math.min(1, run / length));
    const off = Math.hypot(px - share * bx, py - share * by);
    if (off > FLOW_CHECK.widthNm || off >= (best?.off ?? Infinity)) continue;
    const turn = Math.abs(((bearingDeg(a.at, b.at) - course + 540) % 360) - 180);
    // A steeper merge has to be closer before "behind" means anything.
    if (turn <= 60 && off * Math.tan((turn / 2) * (Math.PI / 180)) <= 0.7) best = { off, nm: a.nm + share * (b.nm - a.nm) };
  }
  return best?.nm ?? null;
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
  if (gap < needed - FLOW_CHECK.toleranceSec) return say('spacing', `${Math.round(gap)} s behind, and needs ${Math.ceil(needed)} s behind,`);

  // Every place they share before that, joins included.
  const homes = [lead.f.home, trail.f.home];
  for (let t = Math.ceil(first.time); t > first.time - 3 * 3600; t -= FLOW_CHECK.stepSec) {
    const [p, q] = [where(lead, t), where(trail, t + close)];
    if (!p || !q) break;
    if (near(p.at, homes, FLOW_CHECK.terminalNm) || near(q.at, homes, FLOW_CHECK.terminalNm)) continue;
    const next = where(trail, t + close + 5);
    const on = next && along(lead, q.at, bearingDeg(q.at, next.at));
    if (on === null) continue;
    const apart = p.nm - on;
    if (apart < miles - FLOW_CHECK.toleranceNm) return say('join', `only ${apart.toFixed(1)} nm behind, ${Math.round(lead.match.nm - on)} nm before the place,`);
  }
  // And for a while past it, so that a faster one does not close up.
  for (let x = 5; x <= rule.pastNm; x += 5) {
    const [p, q] = [whenAt(lead, lead.match.nm + x), whenAt(trail, trail.match.nm + x)];
    if (!p || !q || distanceNm(p.at, q.at) > FLOW_CHECK.widthNm || near(p.at, [lead.f.goal, trail.f.goal], FLOW_CHECK.terminalNm + FLOW_CHECK.edgeNm)) break;
    if (q.time - p.time - close < needed - 5 * FLOW_CHECK.toleranceSec) return say('past', `closing up to ${Math.round(q.time - p.time - close)} s, ${x} nm past the place, behind`);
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
      return { f, early: 0, late: 0, ground: false, points: listOf(f, ctx.now) };
    }
    if (!row || row.stage === 'notReady' || row.release === null) return null;
    const { earlySec, lateSec } = row.window;
    return { f, ground: true, points: listOf(f, row.release), early: Math.min(earlySec, Math.max(0, row.release - ctx.now)), late: row.release < ctx.now ? Math.max(0, lateSec - (ctx.now - row.release)) : lateSec };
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
