import type { FlowMatch, FlowRule } from './flows.ts';
import { takeoffGap, type Wake } from './gaps.ts';
import type { Arriving } from './match.ts';
import { distanceAt, later, milesAtFix, nearestOn, placeAt, sharedPath, shortage, slowed, timeAt, type Motion, type SharedPath, type Shortage } from './motion.ts';
import { ArrivalSide, type ArrivalFit, type Schedule, type ScheduleContext } from './schedule.ts';
import { allowed, type Forbidden, type Range } from './solve.ts';
import type { LatLon, Sec } from './types.ts';

/** Our assumptions for departure releases. None of these come from the FAA. */
export const RELEASE = {
  /** Least time between now and a new release, to say it and for the pilot to act. */
  leadSec: 60,
  /** After the window ends, wait this long for the feed to show a takeoff before calling it missed. */
  graceSec: 60,
  /** A release is never called missed sooner than this after its time, however small the window. */
  missedSec: 120,
  /** Nor is it called late for a landing time by less than this. */
  arrivalLateSec: 90,
  /** A path is flown again for a takeoff this much later, because winds change. */
  refreshSec: 600,
  /** An issued flight is offered an earlier time only if it saves this much. */
  earlierSec: 120,
  /** Airborne pairs short by less than this are not reported. */
  toleranceSec: 5,
  /** A takeoff this long ago no longer matters to the next one. */
  takeoffSec: 300,
  /** Choices listed for a flight. */
  openings: 12,
  /** A flight ahead this close to the path of the one behind counts as in trail, for the spacing shown now. */
  sameRouteNm: 10,
  /** Longest delay tried when giving an airborne flight a time. */
  mostAirborneSec: 1200,
};

/** Seconds before and after the release that a takeoff still counts as on time. */
export interface Window {
  earlySec: number;
  lateSec: number;
}

/** One flight in a flow. */
export interface FlowFlight {
  id: string;
  callsign: string;
  cwt: string | null;
  departure: string;
  arrival: string;
  /** Where it takes off, if known. */
  home: LatLon | null;
  goal: LatLon | null;
  airborne: boolean;
  /** On the ground: the SID branch its path uses, if the runway makes a difference. */
  sid?: { code: string; runways: string[] };
  /** On the ground and rolling. */
  moving: boolean;
  /** Missing from the feed for now. */
  lost: boolean;
  matches: FlowMatch[];
  /** Flows it might be in, but no space is kept. Releases it could conflict with carry a warning. */
  perhaps: FlowMatch[];
  /** Predicted path. `takeoff` is wheels-up, and is ignored once airborne. */
  path: (takeoff: Sec) => Motion;
  /** Times at a metered destination for that takeoff. Only set if arrivals are metered there. */
  landing?: (takeoff: Sec) => Arriving;
  /** Latest crossing at the first place that slowing down alone can give. */
  slowestAt: Sec | null;
}

/** What a controller has said about one flight. */
export interface ReleaseControl {
  /** Ready to leave the gate. Taxi time is added to this. */
  readyAt?: Sec;
  taxiMin?: number;
  /** Flights with different runways here are not spaced on takeoff. */
  runway?: string;
  /** Hold a slot no earlier than this. Wheels-up. */
  notBefore?: Sec;
  /** Goes before every other flight that has no release yet. */
  first?: boolean;
  /** For an airborne flight: be over the place of this rule at this time. */
  sta?: { rule: string; at: Sec };
}

export interface Issued extends Window {
  callsign: string;
  /** Wheels-up time. Never a gate time. */
  at: Sec;
  /** Planned crossing times, by rule. */
  crossings: Record<string, Sec>;
  tookOffAt?: Sec;
}

/** Everything that must be remembered between updates. */
export interface FlowState {
  controls: Record<string, ReleaseControl>;
  issued: Record<string, Issued>;
  /** When each flight on the ground was first seen rolling. */
  movedAt: Record<string, Sec>;
  /** The release that was missed, until a new one is issued. */
  missed: Record<string, Sec>;
  /** First seen flying, for flights that were on the ground before. */
  tookOff: Record<string, { at: Sec; airport: string; cwt: string | null }>;
  grounded: string[];
}

export const emptyFlowState = (): FlowState => ({ controls: {}, issued: {}, movedAt: {}, missed: {}, tookOff: {}, grounded: [] });

export interface FlowContext {
  rules: FlowRule[];
  wake: Wake;
  window: Window;
  /** Minutes, by airport. `default` is used for the rest. */
  taxiMin: Record<string, number>;
  /** Airports where arrivals are being metered. */
  arrivals: Record<string, { schedule: Schedule; context: ScheduleContext }>;
  now: Sec;
  /**
   * A release already issued is reported only once it is short by more than this, because predictions
   * move a little at every update. For warnings only: no time is ever planned with it. Default 0. Ours.
   */
  alertSec?: number;
}

/** One neighbour in the stream, measured at the place of a rule. */
export interface Neighbour {
  id: string;
  callsign: string;
  sec: number;
  nm: number;
  /** Miles these two need, wake included. */
  needNm: number;
  /** Miles between them now, along the path of the one behind. Null unless both are flying, before the place, and one really follows the other. */
  nowNm: number | null;
  /** Seconds to spare where the two are closest to the limit. Negative means too close. */
  spareSec: number;
  /** Where that is: 0 at the place, positive before it, negative past it. */
  spareNm: number;
}

export interface RowCrossing {
  rule: string;
  at: Sec;
  /** At the first time it could be there. */
  earliest: Sec;
  groundspeedKt: number;
  altitudeFt: number;
  ahead: Neighbour | null;
  behind: Neighbour | null;
}

export type Stage = 'notReady' | 'ready' | 'issued' | 'exempt';

export interface DepartureRow {
  id: string;
  callsign: string;
  departure: string;
  arrival: string;
  stage: Stage;
  /** When it left the gate or said it was ready. Null if neither. */
  readyAt: Sec | null;
  /** Earliest wheels-up. */
  earliest: Sec;
  /** Wait for the release after it could have taken off. Null without a release. */
  delaySec: number | null;
  /** Wheels-up time. For `notReady` it is the next one available and is not held. Null if there is none. */
  release: Sec | null;
  window: Window;
  /** What stops the release being any earlier. */
  why: string | null;
  crossings: RowCrossing[];
  /** Issued flights: takeoffs that still keep the spacing. Null if no time near the release does. */
  safe: Range | null;
  /** Issued flights: `tight` means part of the window no longer works, `broken` that the release itself does not. */
  holds: 'yes' | 'tight' | 'broken';
  /** A better time for an issued or missed flight. A controller must accept it. */
  offer: Sec | null;
  offerLanding: { runway: string; at: Sec } | null;
  missedAt: Sec | null;
  /** Takeoff times that fit, earliest first. */
  openings: Range[];
  /** Landing time held at a metered destination. */
  landing: { runway: string; at: Sec } | null;
  problems: string[];
  /** Unclear flights that no space is kept for, and that this release could conflict with. */
  cautions: Caution[];
}

export interface Caution {
  id: string;
  callsign: string;
  rule: string;
  text: string;
}

export interface AirborneRow {
  id: string;
  callsign: string;
  departure: string;
  arrival: string;
  lost: boolean;
  /** Unclear, and space is kept for it until a controller decides. */
  assumed: boolean;
  crossings: RowCrossing[];
  /** Set for a flight that had a release. */
  released: Issued | null;
  /** Time the controller gave it, if any. */
  sta: Sec | null;
}

export interface TooClose {
  rule: string;
  lead: { id: string; callsign: string };
  trail: { id: string; callsign: string };
  sec: number;
  nm: number;
  /** The one behind must lose this much. */
  loseSec: number;
  /** Groundspeed that loses it by the place, and the present one. Null if slowing down is not enough. */
  slowTo: { fromKt: number; toKt: number } | null;
}

export interface FlowPlan {
  at: Sec;
  departures: DepartureRow[];
  airborne: AirborneRow[];
  tooClose: TooClose[];
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const pick = <T,>(o: Record<string, T>, keep: (id: string) => boolean): Record<string, T> => Object.fromEntries(Object.entries(o).filter(([id]) => keep(id)));

const drop = <T extends object>(o: T, key: string): T => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key)) as T;

/** Follow taxi, takeoff, missed windows and new logins. Ours: the feed says none of this directly. */
export function trackReleases(state: FlowState, flights: FlowFlight[], now: Sec): FlowState {
  const byId = new Map(flights.map((f) => [f.id, f]));
  const renamed = new Map<string, string>();
  for (const [id, r] of Object.entries(state.issued)) {
    const old = byId.get(id);
    if (old && !old.lost) continue;
    // Same callsign, new login: the release still stands.
    const same = flights.find((f) => f.id !== id && f.callsign === r.callsign && !f.lost && !state.issued[f.id]);
    if (same) renamed.set(id, same.id);
  }
  const move = <T,>(o: Record<string, T>): Record<string, T> => pick(Object.fromEntries(Object.entries(o).map(([id, v]) => [renamed.get(id) ?? id, v])), (id) => byId.has(id));
  const next: FlowState = {
    controls: move(state.controls), issued: move(state.issued), movedAt: move(state.movedAt), missed: move(state.missed),
    tookOff: pick(state.tookOff, (id) => now - (state.tookOff[id]?.at ?? 0) < RELEASE.takeoffSec),
    grounded: flights.filter((f) => !f.airborne).map((f) => f.id),
  };
  const before = new Set([...state.grounded, ...renamed.values()]);
  for (const f of flights) {
    const issued = next.issued[f.id];
    if (f.airborne) {
      if (before.has(f.id)) next.tookOff[f.id] = { at: now, airport: f.departure, cwt: f.cwt };
      if (issued && issued.tookOffAt === undefined) next.issued[f.id] = { ...issued, tookOffAt: now };
      next.movedAt = drop(next.movedAt, f.id);
      next.missed = drop(next.missed, f.id);
      continue;
    }
    if (f.moving) next.movedAt[f.id] ??= now;
    if (issued && now > issued.at + Math.max(issued.lateSec + RELEASE.graceSec, RELEASE.missedSec)) {
      // The slot is free from here on. Nobody else's issued time moves.
      next.missed[f.id] = issued.at;
      next.issued = drop(next.issued, f.id);
      // Out of the gate already: the taxi time is spent. Otherwise it is not known when it will be ready.
      const { readyAt, ...rest } = drop(next.controls[f.id] ?? {}, 'notBefore');
      next.controls[f.id] = next.movedAt[f.id] !== undefined && readyAt !== undefined ? { ...rest, readyAt } : rest;
    }
  }
  return next;
}

/** A flight with a place in the stream. */
interface Placed {
  flight: FlowFlight;
  motion: Motion;
  /** How far a takeoff may still move. Zero once airborne. */
  window: Window;
  takeoff: Sec | null;
  /** Never moved by the scheduler. */
  fixed: boolean;
}

const AIRBORNE: Window = { earlySec: 0, lateSec: 0 };

/** Works out one update. Holds what has been placed so far, and remembers which paths are shared. */
class Planner {
  readonly ctx: FlowContext;
  readonly state: FlowState;
  readonly rules: Map<string, FlowRule>;
  readonly placed: Placed[] = [];
  readonly sides = new Map<string, ArrivalSide>();
  private readonly shares = new Map<string, SharedPath>();

  constructor(state: FlowState, ctx: FlowContext) {
    this.ctx = ctx;
    this.state = state;
    this.rules = new Map(ctx.rules.filter((r) => r.active).map((r) => [r.id, r]));
    for (const [icao, a] of Object.entries(ctx.arrivals)) this.sides.set(icao, new ArrivalSide(a.schedule, a.context));
  }

  matchesOf(f: FlowFlight): { rule: FlowRule; match: FlowMatch }[] {
    return f.matches.flatMap((match) => {
      const rule = this.rules.get(match.rule);
      return rule ? [{ rule, match }] : [];
    });
  }

  private pairs(a: FlowFlight, b: FlowFlight): { rule: FlowRule; a: FlowMatch; b: FlowMatch }[] {
    return this.matchesOf(a).flatMap(({ rule, match }) => {
      const other = b.matches.find((m) => m.rule === rule.id);
      return other && match.streams.some((s) => other.streams.includes(s)) ? [{ rule, a: match, b: other }] : [];
    });
  }

  /** The path two flights share does not depend on when they fly it, so it is worked out once. */
  private shared(rule: FlowRule, a: Placed, b: Placed, aNm: number, bNm: number): { path: SharedPath; swap: boolean } {
    const swap = a.flight.id > b.flight.id;
    const key = `${rule.id} ${swap ? b.flight.id : a.flight.id} ${swap ? a.flight.id : b.flight.id}`;
    let path = this.shares.get(key);
    if (!path) {
      const [p, q, pNm, qNm] = swap ? [b, a, bNm, aNm] : [a, b, aNm, bNm];
      path = sharedPath(p.motion, q.motion, pNm, qNm, rule.pastNm, [p.flight.goal, q.flight.goal]);
      this.shares.set(key, path);
    }
    return { path, swap };
  }

  miles(rule: FlowRule, lead: FlowFlight, trail: FlowFlight): number {
    const { wake } = this.ctx;
    return Math.max(rule.miles, lead.cwt && trail.cwt ? (wake.directlyBehind[lead.cwt]?.[trail.cwt] ?? 0) : wake.unknownNm);
  }

  /** How much later `trail` must be than it is planned, for one rule. */
  short(rule: FlowRule, lead: Placed, trail: Placed, leadNm: number, trailNm: number): Shortage {
    const { path, swap } = this.shared(rule, lead, trail, leadNm, trailNm);
    return shortage(lead.motion, trail.motion, path, swap, this.miles(rule, lead.flight, trail.flight));
  }

  /**
   * Every takeoff time ruled out for a flight. `me` is planned at `at`. When `planning`, the
   * extra spacing and its runway count too. Afterwards the tower keeps takeoffs apart.
   */
  forbidden(me: Placed, at: Sec, own: Window, planning: boolean): Forbidden[] {
    const out: Forbidden[] = [];
    const f = me.flight;
    const runway = this.state.controls[f.id]?.runway;
    for (const other of this.placed) {
      const o = other.flight;
      if (o.id === f.id) continue;
      for (const { rule, a, b } of this.pairs(f, o)) {
        if (a.exempt) continue;
        const more = planning ? rule.extraSec : 0;
        const behind = this.short(rule, other, me, b.nm, a.nm).sec + other.window.lateSec + own.earlySec + more;
        const ahead = this.short(rule, me, other, a.nm, b.nm).sec + own.lateSec + other.window.earlySec + more;
        out.push({ after: at - Math.ceil(ahead), before: at + Math.ceil(behind), rule: `${this.miles(rule, other.flight, f)} nm behind`, otherId: o.id });
      }
      if (!planning) continue;
      const theirs = this.state.controls[o.id]?.runway;
      if (other.takeoff !== null && o.departure === f.departure && (!runway || !theirs || runway === theirs)) {
        out.push({
          after: other.takeoff - takeoffGap(f.cwt, o.cwt, this.ctx.wake), before: other.takeoff + takeoffGap(o.cwt, f.cwt, this.ctx.wake),
          rule: 'Same runway as', otherId: o.id,
        });
      }
    }
    if (!planning) return out;
    // Airborne flights outside every flow still use the runway.
    for (const [id, t] of Object.entries(this.state.tookOff)) {
      if (id === f.id || t.airport !== f.departure || this.placed.some((p) => p.flight.id === id)) continue;
      out.push({ after: -Infinity, before: t.at + takeoffGap(t.cwt, f.cwt, this.ctx.wake), rule: 'Same runway as', otherId: id });
    }
    return out;
  }

  /** The earliest legal takeoff from `from` on, looking at the flights ahead and behind, every rule and any arrival metering. */
  solve(f: FlowFlight, from: Sec): { placed: Placed; at: Sec; why: Forbidden | null; openings: Range[]; arrival: { flight: Arriving; fit: ArrivalFit } | null } | null {
    const own = this.ctx.window;
    const side = f.landing ? this.sides.get(f.arrival) : undefined;
    let base = from;
    let answer: ReturnType<Planner['solve']> = null;
    // A much later takeoff meets other winds, so fly it again from there.
    for (let round = 0; round < 3; round++) {
      const me: Placed = { flight: f, motion: later(f.path(base), from - base), window: own, takeoff: from, fixed: false };
      const forbidden = this.forbidden(me, from, own, true);
      const openings = allowed([[from, Infinity]], forbidden);
      let at = openings[0]?.[0];
      let why = forbidden.find((x) => Math.ceil(x.before) === at && x.after < (at ?? 0)) ?? null;
      let arrival: { flight: Arriving; fit: ArrivalFit } | null = null;
      if (at === undefined) return null;
      if (side && f.landing) {
        const flight = shifted(f.landing(base), from - base);
        const fit = side.fit(flight, { earliest: from, slackSec: 0, forbidden });
        if (!fit) return null;
        arrival = { flight, fit };
        at = fit.takeoff;
        why = fit.why ?? why;
      }
      answer = { placed: { ...me, motion: later(me.motion, at - from), takeoff: at }, at, why, openings: openings.slice(0, RELEASE.openings), arrival };
      if (Math.abs(at - base) <= RELEASE.refreshSec) break;
      base = at;
    }
    return answer;
  }
}

const shifted = (f: Arriving, sec: number): Arriving =>
  sec === 0 ? f : { ...f, options: f.options.map((o) => ({ ...o, stops: o.stops.map((s) => ({ ...s, eta: s.eta + sec })) })) };

interface Outcome extends Omit<DepartureRow, 'crossings' | 'openings' | 'cautions' | 'readyAt' | 'delaySec'> {
  placed: Placed | null;
  openings: Range[];
}

const landingOf = (fit: ArrivalFit | undefined): DepartureRow['landing'] => (fit ? { runway: fit.option.runway, at: fit.times.at(-1) ?? 0 } : null);

function inTrail(lead: Placed, trail: Placed, leadNm: number, now: Sec): number | null {
  const here = distanceAt(lead.motion, now);
  if (!lead.flight.airborne || !trail.flight.airborne || here >= leadNm) return null;
  const on = nearestOn(trail.motion, placeAt(lead.motion, here), RELEASE.sameRouteNm);
  const nm = on ? on.nm - distanceAt(trail.motion, now) : 0;
  return nm > 0 ? nm : null;
}

/** The two nearest flights in the stream of one rule. */
function neighbours(planner: Planner, me: Placed, rule: FlowRule, match: FlowMatch): { ahead: Neighbour | null; behind: Neighbour | null } {
  const mine = timeAt(me.motion, match.nm);
  let ahead: { p: Placed; m: FlowMatch; at: Sec } | null = null;
  let behind: { p: Placed; m: FlowMatch; at: Sec } | null = null;
  for (const p of planner.placed) {
    const m = p.flight.matches.find((x) => x.rule === rule.id);
    if (p.flight.id === me.flight.id || !m?.streams.some((s) => match.streams.includes(s))) continue;
    const at = timeAt(p.motion, m.nm);
    const first = at < mine || (at === mine && byText(p.flight.id, me.flight.id) < 0);
    if (first && (!ahead || at > ahead.at)) ahead = { p, m, at };
    if (!first && (!behind || at < behind.at)) behind = { p, m, at };
  }
  const describe = (other: NonNullable<typeof ahead>, leads: boolean): Neighbour => {
    const [lead, trail, leadNm, trailNm] = leads ? [other.p, me, other.m.nm, match.nm] : [me, other.p, match.nm, other.m.nm];
    const short = planner.short(rule, lead, trail, leadNm, trailNm);
    return {
      id: other.p.flight.id, callsign: nameOf(other.p.flight) ?? '', sec: Math.round(Math.abs(mine - other.at)),
      nm: milesAtFix(lead.motion, trail.motion, leadNm, trailNm), needNm: planner.miles(rule, lead.flight, trail.flight),
      nowNm: inTrail(lead, trail, leadNm, planner.ctx.now), spareSec: Math.floor(-short.sec), spareNm: trailNm - short.nm,
    };
  };
  return { ahead: ahead && describe(ahead, true), behind: behind && describe(behind, false) };
}

function crossingsOf(planner: Planner, me: Placed, delaySec: number): RowCrossing[] {
  return planner.matchesOf(me.flight).map(({ rule, match }) => {
    const at = timeAt(me.motion, match.nm);
    return { rule: rule.id, at, earliest: at - delaySec, groundspeedKt: match.groundspeedKt, altitudeFt: match.altitudeFt, ...neighbours(planner, me, rule, match) };
  });
}

const assumed = (f: FlowFlight): boolean => f.matches.length > 0 && f.matches.every((m) => m.assumed);
const nameOf = (f: FlowFlight | undefined): string | undefined => (f && assumed(f) ? `${f.callsign} (assumed)` : f?.callsign);
const clock = (t: Sec): string => {
  const s = ((Math.floor(t) % 86_400) + 86_400) % 86_400;
  return [s / 3600, (s / 60) % 60, s % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':');
};

/**
 * Unclear flights that would be too close to a release if they belong to its flow. No space is
 * kept for them, so the controller must decide. One in the air is taken as predicted. One on the
 * ground may take off at any time from its earliest, so the times that would conflict are given. Ours.
 */
function cautionsOf(planner: Planner, me: Placed, all: FlowFlight[], earliest: (f: FlowFlight) => Sec): Caution[] {
  const out: Caution[] = [];
  for (const { rule, match } of planner.matchesOf(me.flight)) {
    for (const f of all) {
      const maybe = f.perhaps.find((m) => m.rule === rule.id);
      if (!maybe || f.id === me.flight.id || match.exempt || !maybe.streams.some((s) => match.streams.includes(s))) continue;
      const from = f.airborne ? planner.ctx.now : earliest(f);
      const other: Placed = { flight: f, motion: f.path(from), window: AIRBORNE, takeoff: null, fixed: true };
      const behind = Math.ceil(planner.short(rule, other, me, maybe.nm, match.nm).sec + me.window.earlySec);
      const ahead = Math.ceil(planner.short(rule, me, other, match.nm, maybe.nm).sec + me.window.lateSec);
      if (f.airborne) {
        if (behind > 0 && ahead > 0) out.push({ id: f.id, callsign: f.callsign, rule: rule.id, text: `${f.callsign} might be in this flow, and would be ${Math.min(behind, ahead)} s too close` });
      } else if (ahead > 0) {
        out.push({ id: f.id, callsign: f.callsign, rule: rule.id, text: `${f.callsign} might be in this flow, and would be too close if it takes off from ${clock(Math.max(from, from - behind))} to ${clock(from + ahead)}` });
      }
    }
  }
  return out;
}

/** Airborne pairs that will be too close if nothing changes. Never hidden (PROMPT.md, release algorithm step 2). */
function closePairs(planner: Planner): TooClose[] {
  const out: TooClose[] = [];
  const flying = planner.placed.filter((p) => p.flight.airborne);
  for (const rule of planner.rules.values()) {
    const list = flying
      .flatMap((p) => {
        const match = p.flight.matches.find((m) => m.rule === rule.id);
        return match ? [{ p, match, at: timeAt(p.motion, match.nm) }] : [];
      })
      .sort((a, b) => a.at - b.at || byText(a.p.flight.id, b.p.flight.id));
    for (const [i, lead] of list.entries()) {
      for (const trail of list.slice(i + 1)) {
        if (trail.at - lead.at > 1800) break;
        if (!trail.match.streams.some((s) => lead.match.streams.includes(s))) continue;
        const lose = planner.short(rule, lead.p, trail.p, lead.match.nm, trail.match.nm).sec;
        if (lose <= RELEASE.toleranceSec) continue;
        const togo = trail.at - planner.ctx.now;
        const { slowestAt } = trail.p.flight;
        const kt = (sec: number): number => Math.round((3600 * trail.match.nm) / sec);
        out.push({
          rule: rule.id, lead: { id: lead.p.flight.id, callsign: nameOf(lead.p.flight) ?? '' }, trail: { id: trail.p.flight.id, callsign: nameOf(trail.p.flight) ?? '' },
          sec: Math.round(trail.at - lead.at), nm: trail.match.nm - distanceAt(trail.p.motion, lead.at), loseSec: Math.ceil(lose),
          slowTo: togo > 0 && slowestAt !== null && trail.at + lose <= slowestAt ? { fromKt: kt(togo), toKt: kt(togo + lose) } : null,
        });
      }
    }
  }
  return out;
}

const airborneMotion = (planner: Planner, f: FlowFlight): Motion => {
  const motion = f.path(planner.ctx.now);
  const sta = planner.state.controls[f.id]?.sta;
  const match = f.matches.find((m) => m.rule === sta?.rule);
  return sta && match ? slowed(motion, match.nm, Math.max(0, sta.at - timeAt(motion, match.nm))) : motion;
};

/** Put in the flights that never move by themselves: those in the air, then issued releases. */
function placeFixed(planner: Planner, flights: FlowFlight[]): void {
  const { state, ctx: { now } } = planner;
  for (const f of flights) {
    if (f.airborne) planner.placed.push({ flight: f, motion: airborneMotion(planner, f), window: AIRBORNE, takeoff: state.tookOff[f.id]?.at ?? null, fixed: true });
  }
  for (const f of flights.filter((x) => !x.airborne)) {
    const issued = state.issued[f.id];
    if (!issued) continue;
    // Once the release has passed, only the rest of the window is left.
    const last = issued.at + issued.lateSec;
    const at = Math.min(Math.max(issued.at, now), last);
    const left: Window = { earlySec: at - Math.min(at, Math.max(now, issued.at - issued.earlySec)), lateSec: last - at };
    planner.placed.push({ flight: f, motion: later(f.path(issued.at), at - issued.at), window: left, takeoff: at, fixed: true });
    const side = planner.sides.get(f.arrival);
    if (f.landing && side && !side.has(f.id)) {
      const flight = f.landing(issued.at);
      const fit = side.fit(flight, { earliest: issued.at, slackSec: 0, forbidden: [{ after: issued.at, before: Infinity, rule: 'Issued' }] });
      if (fit) side.place(flight, fit);
    }
  }
}

/**
 * Release times for every departure in the active flows, from all airports together
 * (PROMPT.md, release algorithm). VATSIM approximation: the real program is not public.
 *
 * Flights that cannot be delayed go first: airborne ones, then issued releases, then exempt
 * ones. The rest follow by earliest crossing. A flight nobody has called ready is shown the
 * next time available, but holds nothing, so parked flights do not use up the flow. Those named
 * in `inLine` do hold one, after everybody who is ready.
 */
export function planReleases(state: FlowState, all: FlowFlight[], ctx: FlowContext, inLine: ReadonlySet<string> = new Set()): FlowPlan {
  const { now, window } = ctx;
  const planner = new Planner(state, ctx);
  const flights = all.filter((f) => planner.matchesOf(f).length > 0 || (state.issued[f.id] && !f.airborne)).sort((a, b) => byText(a.id, b.id));

  placeFixed(planner, flights);
  const rows: Outcome[] = [];
  const ground = flights.filter((f) => !f.airborne);

  const readiness = (f: FlowFlight): { from: Sec; ready: boolean } => {
    const c = state.controls[f.id] ?? {};
    const moved = state.movedAt[f.id];
    const readyAt = c.readyAt ?? moved;
    const taxi = 60 * (c.taxiMin ?? ctx.taxiMin[f.departure] ?? ctx.taxiMin.default ?? 0);
    const out = readyAt !== undefined && moved !== undefined ? Math.min(readyAt, moved) : (readyAt ?? now);
    // A missed flight that is out of the gate only needs a new time.
    const earliest = state.missed[f.id] !== undefined && moved !== undefined ? now : out + taxi;
    return { from: Math.max(earliest, now + RELEASE.leadSec, c.notBefore ?? 0), ready: readyAt !== undefined || c.notBefore !== undefined };
  };
  const waiting = ground
    .filter((f) => !state.issued[f.id])
    .map((f) => {
      const { from, ready } = readiness(f);
      const first = planner.matchesOf(f)[0];
      return { f, from, ready, exempt: planner.matchesOf(f).every((m) => m.match.exempt), crossing: first ? timeAt(f.path(from), first.match.nm) : from };
    });
  const rank = (w: (typeof waiting)[number]): number => (w.exempt ? 0 : state.controls[w.f.id]?.first ? 1 : 2);
  waiting.sort((a, b) => Number(b.ready) - Number(a.ready) || rank(a) - rank(b) || a.crossing - b.crossing || byText(a.f.id, b.f.id));

  for (const w of waiting) {
    const { f } = w;
    const found = planner.solve(f, w.from);
    if (found && (w.ready || inLine.has(f.id))) {
      planner.placed.push(found.placed);
      if (found.arrival) planner.sides.get(f.arrival)?.place(found.arrival.flight, found.arrival.fit);
    }
    const other = found?.why?.otherId;
    const landing = found?.arrival?.fit;
    rows.push({
      id: f.id, callsign: f.callsign, departure: f.departure, arrival: f.arrival, window,
      stage: w.ready ? (w.exempt ? 'exempt' : 'ready') : 'notReady',
      earliest: w.from, release: found?.at ?? null,
      why: found && found.at > w.from && found.why ? [found.why.rule, nameOf(planner.placed.find((p) => p.flight.id === other)?.flight) ?? other].filter(Boolean).join(' ') : null,
      safe: null, holds: 'yes', offer: null, offerLanding: null, missedAt: state.missed[f.id] ?? null, openings: found?.openings ?? [],
      landing: landingOf(landing),
      problems: found ? [] : ['No time can be found that keeps every rule'],
      placed: found?.placed ?? null,
    });
  }

  for (const p of planner.placed) if (!p.flight.airborne && state.issued[p.flight.id]) rows.push(recheck(planner, p));

  const waitOf = (row: Omit<Outcome, 'placed'>): Pick<DepartureRow, 'readyAt' | 'delaySec'> => {
    const f = ground.find((x) => x.id === row.id);
    const could = f ? Math.max(earliestOf(state, f, ctx), row.stage === 'issued' ? 0 : now + RELEASE.leadSec) : now;
    return { readyAt: state.controls[row.id]?.readyAt ?? state.movedAt[row.id] ?? null, delaySec: row.release === null ? null : Math.max(0, row.release - could) };
  };
  const departures = rows
    .map(({ placed, ...row }): DepartureRow => ({ ...row, ...waitOf(row), crossings: placed ? crossingsOf(planner, placed, (row.release ?? row.earliest) - row.earliest) : [], cautions: placed ? cautionsOf(planner, placed, all, (f) => readiness(f).from) : [] }))
    .sort((a, b) => (a.release ?? Infinity) - (b.release ?? Infinity) || byText(a.id, b.id));
  const airborne = planner.placed
    .filter((p) => p.flight.airborne)
    .map((p): AirborneRow => ({
      id: p.flight.id, callsign: p.flight.callsign, departure: p.flight.departure, arrival: p.flight.arrival, lost: p.flight.lost, assumed: assumed(p.flight),
      released: state.issued[p.flight.id] ?? null, sta: state.controls[p.flight.id]?.sta?.at ?? null, crossings: crossingsOf(planner, p, 0),
    }))
    .sort((a, b) => (a.crossings[0]?.at ?? 0) - (b.crossings[0]?.at ?? 0) || byText(a.id, b.id));
  return { at: now, departures, airborne, tooClose: closePairs(planner) };
}

/**
 * Whether an issued release still works, whatever has changed since and by however little.
 * The time itself never moves. If it no longer works, a new one is offered.
 */
function recheck(planner: Planner, p: Placed): Outcome {
  const { state, ctx } = planner;
  const f = p.flight;
  const issued = state.issued[f.id];
  const at = p.takeoff ?? 0;
  const slack = ctx.alertSec ?? 0;
  const rules = planner.forbidden(p, at, AIRBORNE, false).filter((r) => r.before - r.after > 2 * slack).map((r) => ({ ...r, after: r.after + slack, before: r.before - slack }));
  const safe = allowed([[-Infinity, Infinity]], rules).find(([low, high]) => low <= at && at <= high) ?? null;
  const problems = planner.matchesOf(f).length > 0 ? [] : ['No longer in any active flow. Its route may have changed'];
  if (!safe) {
    for (const r of rules) {
      if (!(r.after < at && at < r.before)) continue;
      const other = nameOf(planner.placed.find((x) => x.flight.id === r.otherId)?.flight) ?? r.otherId ?? '';
      const [after, before] = [at - r.after + slack, r.before - at + slack];
      problems.push(before <= after ? `Too close behind ${other}: ${Math.ceil(before)} s short` : `Too close ahead of ${other}: ${Math.ceil(after)} s short`);
    }
  }
  const arrivals = ctx.arrivals[f.arrival];
  const slot = arrivals?.schedule.slots.find((s) => s.id === f.id);
  const late = f.landing && slot?.stops[0] ? slot.stops[0].eta - slot.stops[0].sta : 0;
  const lateFor = late > Math.max(p.window.lateSec + 30, RELEASE.arrivalLateSec) ? `Would be ${Math.round(late)} s late for its arrival time at ${f.arrival}` : null;
  if (lateFor) problems.push(lateFor);
  const whole = safe !== null && safe[0] <= at - p.window.earlySec && safe[1] >= at + p.window.lateSec;
  const holds = !safe || lateFor ? 'broken' : whole ? 'yes' : 'tight';

  // A new time must fit round everything fixed. An earlier one must also leave alone what others hold.
  const from = Math.max(ctx.now + RELEASE.leadSec, earliestOf(state, f, ctx));
  const side = planner.sides.get(f.arrival);
  const slotHeld = side?.take(f.id);
  const found = holds === 'broken' ? withOnly(planner, (x) => x.fixed, () => planner.solve(f, from)) : planner.solve(f, from);
  if (slotHeld) side?.put(slotHeld);
  const better = found && (holds === 'broken' || found.at < (issued?.at ?? 0) - RELEASE.earlierSec) ? found.at : null;
  const end = slot?.stops.at(-1);
  return {
    id: f.id, callsign: f.callsign, departure: f.departure, arrival: f.arrival, stage: 'issued', earliest: issued?.at ?? at, release: issued?.at ?? at,
    window: { earlySec: issued?.earlySec ?? 0, lateSec: issued?.lateSec ?? 0 }, why: null, safe, holds, offer: better, offerLanding: better === null ? null : landingOf(found?.arrival?.fit), missedAt: null, openings: [],
    landing: slot && end ? { runway: slot.runway, at: end.sta } : null, problems, placed: p,
  };
}

function earliestOf(state: FlowState, f: FlowFlight, ctx: FlowContext): Sec {
  const c = state.controls[f.id] ?? {};
  const out = Math.min(c.readyAt ?? Infinity, state.movedAt[f.id] ?? Infinity);
  return out === Infinity ? ctx.now + 60 * (ctx.taxiMin.default ?? 0) : out + 60 * (c.taxiMin ?? ctx.taxiMin[f.departure] ?? ctx.taxiMin.default ?? 0);
}

/** Run with some of the placed flights taken out. */
function withOnly<T>(planner: Planner, keep: (p: Placed) => boolean, run: () => T): T {
  const before = planner.placed.splice(0);
  planner.placed.push(...before.filter(keep));
  try {
    return run();
  } finally {
    planner.placed.splice(0, Infinity, ...before);
  }
}

/**
 * The earliest time over its place that keeps an airborne flight spaced from every other
 * airborne flight and issued release, or null. Only used when a controller asks for it.
 */
export function airborneTime(state: FlowState, all: FlowFlight[], ctx: FlowContext, id: string, ruleId: string): Sec | null {
  const planner = new Planner(state, ctx);
  const rule = planner.rules.get(ruleId);
  const f = all.find((x) => x.id === id);
  const match = f?.matches.find((m) => m.rule === ruleId);
  if (!rule || !f?.airborne || !match) return null;
  const plain = f.path(ctx.now);
  const eta = timeAt(plain, match.nm);
  const others = all.flatMap((o): { p: Placed; m: FlowMatch }[] => {
    const m = o.matches.find((x) => x.rule === ruleId);
    const issued = state.issued[o.id];
    if (o.id === id || !m?.streams.some((s) => match.streams.includes(s)) || (!o.airborne && !issued)) return [];
    const p: Placed = o.airborne || !issued
      ? { flight: o, motion: airborneMotion(planner, o), window: AIRBORNE, takeoff: null, fixed: true }
      : { flight: o, motion: o.path(issued.at), window: issued, takeoff: issued.at, fixed: true };
    return [{ p, m }];
  });
  for (let sec = 0; sec <= RELEASE.mostAirborneSec; sec += 5) {
    const me: Placed = { flight: f, motion: slowed(plain, match.nm, sec), window: AIRBORNE, takeoff: null, fixed: true };
    const fits = others.every(({ p, m }) => planner.short(rule, p, me, m.nm, match.nm).sec + p.window.lateSec + rule.extraSec <= 0
        || planner.short(rule, me, p, match.nm, m.nm).sec + p.window.earlySec + rule.extraSec <= 0);
    if (fits) return Math.ceil(eta + sec);
  }
  return null;
}

/** Issue a release. From here on only a controller can change it. */
export function issue(state: FlowState, row: DepartureRow, at: Sec, window: Window, now: Sec): FlowState {
  const moved = at - (row.release ?? at);
  return {
    ...state, missed: drop(state.missed, row.id),
    controls: { ...state.controls, [row.id]: { ...state.controls[row.id], readyAt: state.controls[row.id]?.readyAt ?? state.movedAt[row.id] ?? now } },
    issued: { ...state.issued, [row.id]: { callsign: row.callsign, at, ...window, crossings: Object.fromEntries(row.crossings.map((c) => [c.rule, c.at + moved])) } },
  };
}

/** Take a release back. The flight stays ready and is given a new time. */
export const cancelRelease = (state: FlowState, id: string): FlowState => ({ ...state, issued: pick(state.issued, (x) => x !== id) });

/** Change what is known about a flight. `undefined` clears a field. */
export function setRelease(state: FlowState, id: string, change: { [K in keyof ReleaseControl]?: ReleaseControl[K] | undefined }): FlowState {
  const control = Object.fromEntries(Object.entries({ ...state.controls[id], ...change }).filter(([, v]) => v !== undefined)) as ReleaseControl;
  return { ...state, controls: { ...state.controls, [id]: control } };
}

export interface MoveTrial {
  /** The flight as it would be, or null if no time can be found. */
  row: DepartureRow | null;
  /** Whether it can have exactly the time asked for. */
  exact: boolean;
  /** Why it cannot, in plain words. */
  problems: string[];
  /** Flights without a release that would get another time. Issued ones never move. */
  moved: { callsign: string; from: Sec; to: Sec }[];
  /** Hold the new slot. An issued flight must be given its new release instead. */
  state: FlowState;
}

/**
 * What happens if a controller moves a departure to another wheels-up time, such as by dragging
 * it to another gap. Nothing is changed. The answer never breaks the spacing: if the time does
 * not fit, it is the next one that does. `sooner` lets the controller put it before its usual taxi
 * time, which is only a guess. Ours.
 */
export function tryMove(state: FlowState, all: FlowFlight[], ctx: FlowContext, id: string, wanted: Sec, sooner = false): MoveTrial {
  const before = planReleases(state, all, ctx);
  const held = setRelease(cancelRelease(state, id), id, { notBefore: wanted, first: true, ...(sooner && { readyAt: ctx.now, taxiMin: 0 }) });
  const after = planReleases(held, all, ctx);
  const found = after.departures.find((d) => d.id === id);
  const row = found && found.release !== null ? found : null;
  const problems: string[] = [];
  const exact = row?.release === wanted;
  if (!row) problems.push('No time can be found that keeps every rule');
  else if (!exact) {
    const reason = row.earliest > wanted ? `it cannot take off before ${clock(row.earliest)}` : row.why ? `the first reason is ${row.why}` : 'it would break the spacing';
    problems.push(`${row.callsign} cannot have ${clock(wanted)}: ${reason}. The next time that fits is ${clock(row.release ?? 0)}`);
  }
  const moved = after.departures.flatMap((d) => {
    const old = before.departures.find((x) => x.id === d.id);
    return d.id !== id && d.stage !== 'issued' && d.stage !== 'notReady' && old?.release != null && d.release !== null && Math.abs(d.release - old.release) >= 1
      ? [{ callsign: d.callsign, from: old.release, to: d.release }] : [];
  });
  return { row, exact, problems, moved, state: held };
}

/** The plan as if everyone on the ground were ready after taxi, those really ready first. Holds nothing. Ours. */
export const lineUp = (state: FlowState, all: FlowFlight[], ctx: FlowContext): FlowPlan => planReleases(state, all, ctx, new Set(all.filter((f) => !f.airborne).map((f) => f.id)));

/** Wheels-up times when no departure from an airport may go, because of traffic it cannot move. */
export interface DepartureStop {
  /** The last takeoff before it. */
  from: Sec;
  /** The first takeoff after it. */
  to: Sec;
  because: { id: string; callsign: string; at: Sec }[];
}

export interface StopAndGo {
  airport: string;
  rule: string;
  /** In order, and never overlapping. */
  stops: DepartureStop[];
  /** Everyone from this airport still on the ground, in order of release. From `lineUp`. */
  line: DepartureRow[];
  /** Usual time between two departures in a row, window included. Null with fewer than two in a gap. */
  everySec: number | null;
}

/**
 * When to stop and resume departures from one airport for one flow, and who goes in each gap.
 * The stops come from flights in the air and releases issued elsewhere, and cover every waiting
 * departure: a flight that climbs or cruises differently may still fit inside one. The line is an
 * ordinary release plan. Ours: the real program does not show this in any document we have.
 */
export function stopAndGo(state: FlowState, all: FlowFlight[], ctx: FlowContext, ruleId: string, airport: string, lined = lineUp(state, all, ctx)): StopAndGo {
  const planner = new Planner({ ...state, tookOff: {} }, { ...ctx, rules: ctx.rules.filter((r) => r.id === ruleId) });
  const covered = all.filter((f) => planner.matchesOf(f).length > 0).sort((a, b) => byText(a.id, b.id));
  const ground = covered.filter((f) => !f.airborne && f.departure === airport);
  for (const f of covered) {
    if (f.departure === airport) continue;
    const issued = state.issued[f.id];
    if (f.airborne) planner.placed.push({ flight: f, motion: airborneMotion(planner, f), window: AIRBORNE, takeoff: null, fixed: true });
    else if (issued) planner.placed.push({ flight: f, motion: f.path(issued.at), window: issued, takeoff: issued.at, fixed: true });
  }
  const from = ctx.now + RELEASE.leadSec;
  const single = new Map<string, DepartureStop>();
  const waiting = ground.filter((f) => !state.issued[f.id]);
  // Flights with the same wake, route length, speed, height and time at the place fly alike, so one stands for all.
  const alike = new Map((waiting.length > 0 ? waiting : ground).toReversed().map((f) => [
    JSON.stringify([f.cwt, f.arrival, state.controls[f.id]?.runway, f.matches.map((m) => [m.rule, m.nm, m.at, m.groundspeedKt, m.altitudeFt, m.streams, m.exempt])]), f,
  ]));
  for (const f of alike.values()) {
    const blocked = (at: Sec): Forbidden[] => planner.forbidden({ flight: f, motion: f.path(at), window: ctx.window, takeoff: at, fixed: false }, at, ctx.window, true);
    for (const first of blocked(from)) {
      // Fly it again near the stop itself, because the winds there may be different.
      const x = Math.abs(first.before - from) > RELEASE.refreshSec ? (blocked(first.before).find((y) => y.otherId === first.otherId) ?? first) : first;
      const other = planner.placed.find((p) => p.flight.id === x.otherId);
      const match = other?.flight.matches.find((m) => m.rule === ruleId);
      if (!other || !match || x.before <= from) continue;
      const known = single.get(other.flight.id);
      const because = [{ id: other.flight.id, callsign: nameOf(other.flight) ?? '', at: timeAt(other.motion, match.nm) }];
      single.set(other.flight.id, { from: Math.min(known?.from ?? Infinity, Math.floor(x.after)), to: Math.max(known?.to ?? -Infinity, Math.ceil(x.before)), because });
    }
  }
  const stops: DepartureStop[] = [];
  for (const s of [...single.values()].sort((a, b) => a.from - b.from || a.to - b.to)) {
    const last = stops.at(-1);
    if (!last || s.from >= last.to) stops.push(s);
    else {
      last.to = Math.max(last.to, s.to);
      last.because = [...last.because, ...s.because].sort((a, b) => a.at - b.at);
    }
  }
  const line = lined.departures
    .filter((d) => d.departure === airport && d.release !== null && d.crossings.some((c) => c.rule === ruleId));
  const apart = line.slice(1).flatMap((d, i) => {
    const [a, b] = [line[i]?.release ?? 0, d.release ?? 0];
    return stops.some((s) => s.from < b && s.to > a) ? [] : [b - a];
  }).sort((a, b) => a - b);
  return { airport, rule: ruleId, stops, line, everySec: apart[apart.length >> 1] ?? null };
}

export interface Fit {
  window: Window;
  /** Wheels-up times, earliest first. */
  ranges: Range[];
  /** For each flight already there: the last wheels-up ahead of it, and the first behind it. */
  beside: Record<string, { ahead: Sec; behind: Sec }>;
}

/**
 * Every wheels-up time a flight could be given among the flights in the air and the releases
 * already issued, before or after its present one, for each window asked about. Slots that are only
 * held are left out, because they move. Taxi time is left to the controller. A landing time, if
 * arrivals are metered too, is only checked by `tryMove`. Ours.
 */
export function fitsFor(state: FlowState, all: FlowFlight[], ctx: FlowContext, id: string, windows: Window[]): Fit[] {
  const without = cancelRelease(state, id);
  const f = all.find((x) => x.id === id);
  if (!f || f.airborne) return [];
  const from = ctx.now + RELEASE.leadSec;
  return windows.map((window) => {
    const planner = new Planner(without, { ...ctx, window });
    placeFixed(planner, all.filter((x) => x.id !== id && (planner.matchesOf(x).length > 0 || (without.issued[x.id] && !x.airborne))));
    const rules = (at: Sec): Forbidden[] => planner.forbidden({ flight: f, motion: f.path(at), window, takeoff: at, fixed: false }, at, window, true);
    // Paths flown again near each time, because winds there may differ.
    const near = rules(from).map((x) => (x.after - from > RELEASE.refreshSec ? (rules(Math.floor(x.after)).find((y) => y.otherId === x.otherId && y.rule === x.rule) ?? x) : x));
    const beside: Fit['beside'] = {};
    for (const x of near) {
      if (x.otherId === undefined) continue;
      const known = beside[x.otherId];
      beside[x.otherId] = { ahead: Math.min(known?.ahead ?? Infinity, x.after), behind: Math.max(known?.behind ?? -Infinity, x.before) };
    }
    return { window, ranges: allowed([[from, Infinity]], near), beside };
  });
}
