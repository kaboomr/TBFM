import { fixGap, runwayGap, runwayGroups, type Crosser, type Gap, type Wake } from './gaps.ts';
import type { Arriving, Option, Stop } from './match.ts';
import type { Network } from './network.ts';
import { rateForbidden, solve, type Forbidden, type Solution, type Step } from './solve.ts';
import type { AirportConfig, Sec } from './types.ts';

/** Our assumptions. PROMPT.md and docs/design.md say which rules come from the papers. */
export const SCHEDULE = {
  /** A flight moves to another runway only to land this much sooner. */
  switchRunwaySec: 30,
  /** At the sequence freeze, a runway change must save this much over all flights. */
  allocationSec: 60,
  /** Most flights given a full runway trial in one update, to bound the work. */
  trialsPerUpdate: 3,
  /** Stands in for the meter fix to runway time of a flight with no fix ahead. */
  noFixTransitSec: 12 * 60,
  /** A reconnecting pilot gets the old slot back within this time. */
  holdLostSec: 5 * 60,
  /** Later than its time by more than this, a frozen flight gets a warning. */
  lateSec: 30,
  /** Delay that vectors can absorb on top of slowing down. More needs a hold. */
  vectorSec: 180,
  /** Order frozen, but the runway now costs this much more than another, as when it closes: move. */
  leaveRunwaySec: 300,
  /** Most delay per second left before the first place. Slower than this is a hold. */
  delayPerSec: 0.5,
  keepPassedSec: 30 * 60,
};

export interface ActiveLanding {
  id: string;
  /** Arrivals per hour. */
  rate: number;
  /** Null for the landing in use now. Later ones start a flow change. */
  from: Sec | null;
}

export interface Block {
  /** A network point id, `RWY 26R`, or `*` for every runway. */
  point: string;
  from: Sec;
  to: Sec;
}

export interface Settings {
  landings: ActiveLanding[];
  blocked: Block[];
  /** Extra seconds between every pair, everywhere. */
  extraSec: number;
}

/** A controller's instructions for one flight. */
export interface Control {
  /** Only use this runway. */
  runway?: string;
  priority?: boolean;
  /** Land at this time. Applied once, then frozen. */
  landAt?: Sec;
  /** Stay behind this flight. Used to swap two flights. */
  follow?: string;
}

export type SlotState = 'planned' | 'sequenceFrozen' | 'frozen';

export interface SlotStop extends Stop {
  /** `groundspeedKt` is the speed the time was planned with. This is the latest one. */
  liveKt: number;
  sta: Sec;
  /** Stop before this one, even once it has been passed. */
  from: string | null;
  /** What stops this time being earlier, and the flight that causes it. */
  why: string | null;
  whyId: string | null;
}

export interface Slot {
  id: string;
  callsign: string;
  cwt: string | null;
  landing: string;
  runway: string;
  star: string | null;
  /** Null once passed, or if there is none. */
  meterFix: string | null;
  /** Places still ahead. The last is the runway. */
  stops: SlotStop[];
  state: SlotState;
  /** Set by a controller. */
  manual: boolean;
  speedSec: number;
  lostAt: Sec | null;
  warnings: string[];
}

/** A flight that has gone over a place. Flights behind it must still keep their distance. */
export interface Passed extends Crosser {
  id: string;
  callsign: string;
  point: string;
  at: Sec;
  /** When it was meant to be there. */
  sta: Sec;
}

export interface Schedule {
  at: Sec;
  /** In landing order. */
  slots: Slot[];
  passed: Passed[];
  /** Every arriving flight without a time, and why. Must always be shown. */
  unscheduled: { id: string; callsign: string; reason: string }[];
  controls: Record<string, Control>;
}

export interface ScheduleContext {
  airport: AirportConfig;
  network: Network;
  wake: Wake;
  settings: Settings;
  now: Sec;
}

export const emptySchedule = (at: Sec): Schedule => ({ at, slots: [], passed: [], unscheduled: [], controls: {} });

/** Delay at the first place still ahead: what the controller has to work with now. */
export const delayOf = (s: Slot): number => (s.stops[0] ? s.stops[0].sta - s.stops[0].eta : 0);
export const landingDelayOf = (s: Slot): number => {
  const last = s.stops.at(-1);
  return last ? last.sta - last.eta : 0;
};
export const needsHold = (s: Slot, now: Sec): boolean =>
  delayOf(s) > Math.min(s.speedSec + SCHEDULE.vectorSec, SCHEDULE.delayPerSec * ((s.stops[0]?.eta ?? now) - now));

interface Placed extends Crosser {
  id: string;
  callsign: string;
  at: Sec;
  eta: Sec;
  leg: string;
  from: string | null;
  /** Already over this place. */
  passed: boolean;
  /** Other flights need not stay behind it just because its ETA is earlier. */
  manual: boolean;
  /** A late flight also blocks the time it will really be there. */
  ghost: boolean;
}

function without(control: Control | undefined, key: keyof Control): Control {
  return Object.fromEntries(Object.entries(control ?? {}).filter(([k]) => k !== key));
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** When each runway is in use, turned into forbidden times. A change of direction leaves a gap. */
export function closures(airport: AirportConfig, settings: Settings): Record<string, Forbidden[]> {
  const out: Record<string, Forbidden[]> = {};
  const active = settings.landings.map((l, i) => {
    const config = airport.landings.find((c) => c.id === l.id);
    const before = airport.landings.find((c) => c.id === settings.landings[i - 1]?.id);
    const gap = before && config && before.flow !== config.flow ? airport.flowChangeGapMin.value * 60 : 0;
    return { runways: config?.runways ?? [], from: l.from === null ? -Infinity : l.from + gap, to: settings.landings[i + 1]?.from ?? Infinity };
  });
  for (const runway of new Set(active.flatMap((a) => a.runways))) {
    let shutFrom = -Infinity;
    const list: Forbidden[] = [];
    for (const a of active) {
      if (!a.runways.includes(runway)) continue;
      if (a.from > shutFrom) list.push({ after: shutFrom, before: a.from, rule: `Runway ${runway} not in use yet` });
      shutFrom = a.to - 1;
    }
    if (shutFrom < Infinity) list.push({ after: shutFrom, before: Infinity, rule: `Runway ${runway} no longer in use` });
    out[runway] = list;
  }
  return out;
}

/** Everything placed so far, by place. */
class Board {
  readonly ctx: ScheduleContext;
  readonly groups: Record<string, string>;
  readonly shut: Record<string, Forbidden[]>;
  readonly at = new Map<string, Placed[]>();
  readonly slots = new Map<string, Slot>();
  readonly landings: Sec[] = [];
  /** Landing order agreed before, for flights whose sequence is frozen. */
  readonly agreed = new Map<string, Map<string, Sec>>();
  private readonly overtaken = new Map<string, Set<string>>();

  constructor(ctx: ScheduleContext, passed: Passed[]) {
    this.ctx = ctx;
    this.groups = runwayGroups(ctx.airport.runways.value, ctx.wake);
    this.shut = closures(ctx.airport, ctx.settings);
    for (const p of passed) {
      // Rates count landings where they were planned, so that a landing a few seconds off
      // its time does not put later frozen times over the limit.
      if (p.point.startsWith('RWY ')) this.landings.push(p.sta);
      this.put(p.point, { ...p, eta: p.at, leg: '', from: null, passed: true, manual: false, ghost: false });
      this.overtaken.set(p.point, (this.overtaken.get(p.point) ?? new Set()).add(p.id));
    }
    this.landings.sort((a, b) => a - b);
  }

  /** Runways that share a wake share a list. */
  private key(point: string): string {
    const runway = point.startsWith('RWY ') ? point.slice(4) : null;
    return runway ? `RWY ${this.groups[runway] ?? runway}` : point;
  }

  private put(point: string, p: Placed): void {
    const key = this.key(point);
    const list = this.at.get(key) ?? [];
    if (list.length === 0) this.at.set(key, list);
    list.push(p);
    if (key.startsWith('RWY ') && !p.ghost && !p.passed) {
      this.landings.push(p.at);
      this.landings.sort((a, b) => a - b);
    }
  }

  add(slot: Slot): void {
    this.slots.set(slot.id, slot);
    for (const s of slot.stops) {
      const p = { id: slot.id, callsign: slot.callsign, cwt: slot.cwt, groundspeedKt: s.groundspeedKt, eta: s.eta, leg: s.leg, from: s.from, passed: false, manual: slot.manual };
      this.put(s.point, { ...p, at: s.sta, ghost: false });
      if (slot.state === 'frozen' && s.eta > s.sta) this.put(s.point, { ...p, at: s.eta, ghost: true });
    }
  }

  gap(point: string, leader: Crosser, follower: Crosser): Gap {
    const { airport, network, wake, settings } = this.ctx;
    return point.startsWith('RWY ')
      ? runwayGap(leader, follower, airport.spacing, wake, settings.extraSec)
      : fixGap(leader, follower, network.points[point]?.spacingNm ?? airport.spacing.fixNm.value, wake, settings.extraSec);
  }

  /** First come, first served at a place: agreed order if frozen, else ETA, then flight id. */
  private comesAfter(id: string, stop: Stop, other: Placed): boolean {
    if (other.passed) return true;
    const mine = this.agreed.get(id)?.get(stop.point);
    const theirs = this.agreed.get(other.id)?.get(stop.point);
    if (mine !== undefined && theirs !== undefined && mine !== theirs) return mine > theirs;
    return stop.eta > other.eta || (stop.eta === other.eta && byText(id, other.id) > 0);
  }

  /** Every time this flight cannot be at a place, with the reason. */
  forbidden(flight: Arriving, stop: Stop, from: string | null, follow: Set<string>, free: boolean): Forbidden[] {
    const { point } = stop;
    const runway = point.startsWith('RWY ');
    const me: Crosser = { cwt: flight.cwt, groundspeedKt: stop.groundspeedKt };
    const out: Forbidden[] = [];
    for (const p of this.at.get(this.key(point)) ?? []) {
      if (p.id === flight.id) continue;
      const after = this.gap(point, p, me);
      // On the same leg nobody can pass, so whoever has begun it stays ahead.
      const sameLeg = from !== null && p.from === from && p.leg === stop.leg;
      const begun = sameLeg && (this.overtaken.get(from)?.has(p.id) ?? false);
      const natural = !free && !p.manual && (!runway || sameLeg) && this.comesAfter(flight.id, stop, p);
      const behind = follow.has(p.id) || begun || p.passed || natural;
      out.push({
        after: behind ? -Infinity : p.at - this.gap(point, me, p).sec,
        before: p.at + after.sec,
        rule: `${after.nm} nm behind`,
        otherId: p.id,
      });
    }
    for (const b of this.ctx.settings.blocked) {
      if (b.point === point || (runway && b.point === '*')) out.push({ after: b.from - 1, before: b.to, rule: 'Blocked period' });
    }
    if (runway) {
      const { settings, airport } = this.ctx;
      const minutes = airport.rateWindowMin.value;
      // During a change both rates are known. The lower one is used throughout (ours).
      const rate = Math.min(...settings.landings.map((l) => l.rate));
      const never: Forbidden[] = [{ after: -Infinity, before: Infinity, rule: 'Runway not in use' }];
      out.push(...(this.shut[point.slice(4)] ?? never), ...rateForbidden(this.landings, Math.max(1, Math.floor((rate * minutes) / 60)), minutes * 60));
    }
    return out;
  }

  /** Forget a flight, so that it can be given another place. */
  remove(id: string): void {
    for (const s of this.slots.get(id)?.stops ?? []) {
      const key = this.key(s.point);
      this.at.set(key, (this.at.get(key) ?? []).filter((p) => p.id !== id));
      const i = key.startsWith('RWY ') ? this.landings.indexOf(s.sta) : -1;
      if (i >= 0) this.landings.splice(i, 1);
    }
    this.slots.delete(id);
  }

  /**
   * Earliest legal times for one way of landing. With `takeoff`, that comes first in the
   * chain, and the times returned begin with it.
   */
  try(flight: Arriving, option: Option, froms: (string | null)[], control: Control, free = false, takeoff: Step | null = null): Solution | null {
    const follow = new Set(control.follow ? [control.follow] : []);
    // Each pass either succeeds or adds one flight to stay behind, so this always ends.
    for (;;) {
      const steps: Step[] = option.stops.map((s, i) => ({
        earliest: s.eta,
        slackSec: s.slackSec,
        forbidden: this.forbidden(flight, s, froms[i] ?? null, follow, free),
      }));
      const last = steps.at(-1);
      if (last && control.landAt !== undefined) {
        last.forbidden.push({ after: -Infinity, before: control.landAt, rule: 'Set by controller' });
        last.forbidden.push({ after: control.landAt, before: Infinity, rule: 'Set by controller' });
      }
      if (takeoff) steps.unshift(takeoff);
      const found = solve(steps);
      if (!found) return null;
      const passes = this.swapped(flight.id, option.stops, froms, takeoff ? found.times.slice(1) : found.times);
      if (!passes || follow.has(passes)) return found;
      follow.add(passes);
    }
  }

  /** A flight this one would overtake, or be overtaken by, on a leg they both fly. */
  private swapped(id: string, stops: Stop[], froms: (string | null)[], times: Sec[]): string | null {
    for (let i = 1; i < stops.length; i++) {
      const [before, here] = [stops[i - 1], stops[i]];
      if (!before || !here) continue;
      const first = new Map((this.at.get(this.key(before.point)) ?? []).filter((p) => !p.ghost).map((p) => [p.id, p.at]));
      for (const p of this.at.get(this.key(here.point)) ?? []) {
        const then = first.get(p.id);
        if (p.id === id || p.ghost || then === undefined || p.from !== froms[i] || p.leg !== here.leg) continue;
        if (then < (times[i - 1] ?? 0) !== p.at < (times[i] ?? 0)) return p.id;
      }
    }
    return null;
  }

  /** TP-2014 eqs. 20-23: earliest landing with spacing at the meter fix only. */
  earliestLanding(flight: Arriving, options: Option[]): Sec {
    return Math.min(
      ...options.map((o) => {
        const fix = o.stops.find((s) => s.point === o.meterFix) ?? o.stops.at(-1);
        const end = o.stops.at(-1);
        if (!fix || !end) return Infinity;
        let t = fix.eta;
        if (fix !== end) {
          for (const p of this.at.get(fix.point) ?? []) {
            if (this.comesAfter(flight.id, fix, p)) t = Math.max(t, p.at + this.gap(fix.point, p, { cwt: flight.cwt, groundspeedKt: fix.groundspeedKt }).sec);
          }
        }
        return t + end.eta - fix.eta;
      }),
    );
  }
}

/** Where each stop is flown from, remembered after that place has been passed. */
const fromsOf = (option: Option, previous: Slot | undefined): (string | null)[] =>
  option.stops.map((s, i) => option.stops[i - 1]?.point ?? previous?.stops.find((p) => p.point === s.point)?.from ?? null);

function toSlot(flight: Arriving, option: Option, times: Sec[], why: (Forbidden | null)[], froms: (string | null)[], state: SlotState, manual: boolean): Slot {
  return {
    id: flight.id, callsign: flight.callsign, cwt: flight.cwt, landing: option.landing, runway: option.runway, star: option.star,
    meterFix: option.meterFix, state, manual, speedSec: option.speedSec, lostAt: null, warnings: [],
    stops: option.stops.map((s, i) => ({
      ...s, liveKt: s.groundspeedKt, sta: times[i] ?? s.eta, from: froms[i] ?? null, why: why[i]?.rule ?? null, whyId: why[i]?.otherId ?? null,
    })),
  };
}

const at = (slot: Slot | undefined, point: string): SlotStop | undefined => slot?.stops.find((s) => s.point === point);

/** Time to the meter fix, which is what both freezes are measured from (Wong pp. 8-9). */
function secondsToFix(option: Pick<Option, 'stops' | 'meterFix'>, now: Sec): number {
  const stop = option.stops.find((s) => s.point === option.meterFix) ?? option.stops[0];
  if (!stop) return 0;
  return stop.eta - now - (stop === option.stops.at(-1) ? SCHEDULE.noFixTransitSec : 0);
}

/** Give a frozen flight its present ETAs and keep its times. Null if its way in has changed. */
function carry(slot: Slot, flight: Arriving): Slot | null {
  const option = flight.options.find((o) => o.runway === slot.runway);
  if (!option) {
    const ahead = new Set(flight.options.flatMap((o) => o.stops.map((s) => s.point)));
    const left = slot.stops.filter((s, i) => i === slot.stops.length - 1 || ahead.has(s.point));
    return { ...slot, cwt: flight.cwt, stops: left, lostAt: null, warnings: [`Runway ${slot.runway} is no longer in use. Give it a new time`] };
  }
  const stops: SlotStop[] = [];
  for (const s of option.stops) {
    const old = at(slot, s.point);
    if (!old) return null;
    stops.push({ ...old, eta: s.eta, liveKt: s.groundspeedKt });
  }
  return { ...slot, cwt: flight.cwt, star: option.star, meterFix: option.meterFix, speedSec: option.speedSec, stops, lostAt: null, warnings: [] };
}

/** Times for every flight, given the runways some must use. Same input, same output. */
function arrange(
  flights: Arriving[], held: Slot[], old: Map<string, Slot>, passed: Passed[], controls: Record<string, Control>,
  locks: Map<string, string>, ctx: ScheduleContext,
): { board: Board; failed: { id: string; callsign: string; reason: string }[] } {
  const board = new Board(ctx, passed);
  const failed: { id: string; callsign: string; reason: string }[] = [];
  for (const s of old.values()) if (s.state !== 'planned') board.agreed.set(s.id, new Map(s.stops.map((x) => [x.point, x.sta])));

  const choose = (flight: Arriving, control: Control): void => {
    const previous = old.get(flight.id);
    const locked = control.runway ?? locks.get(flight.id) ?? (previous?.state === 'sequenceFrozen' ? previous.runway : undefined);
    const own = flight.options.filter((o) => o.runway === locked);
    const options = own.length > 0 ? own : flight.options;
    const usual = options.find((o) => o.runway === previous?.runway) ?? options.toSorted((a, b) => (a.stops.at(-1)?.eta ?? 0) - (b.stops.at(-1)?.eta ?? 0))[0];
    const bestOf = (list: Option[]): { option: Option; froms: (string | null)[]; found: Solution } | null => {
      let best: { option: Option; froms: (string | null)[]; found: Solution } | null = null;
      let bestLand = Infinity;
      for (const option of list) {
        const froms = fromsOf(option, previous);
        const found = board.try(flight, option, froms, control);
        if (!found) continue;
        const land = (found.times.at(-1) ?? 0) - (option === usual ? SCHEDULE.switchRunwaySec : 0);
        if (land < bestLand) [best, bestLand] = [{ option, froms, found }, land];
      }
      return best;
    };
    let best = bestOf(options);
    // Only a controller's own choice of runway may leave a flight waiting for one that is closed.
    if (control.runway === undefined && control.landAt === undefined && own.length > 0) {
      const other = bestOf(flight.options);
      const landing = (x: typeof best): Sec => x?.found.times.at(-1) ?? Infinity;
      if (landing(other) < landing(best) - SCHEDULE.leaveRunwaySec) best = other;
    }
    if (!best && control.landAt !== undefined && options[0]) {
      // The controller's time breaks a rule or cannot be reached. Keep it, or the nearest
      // reachable time, and let the checker name what it breaks.
      const option = usual ?? options[0];
      const froms = fromsOf(option, previous);
      const first = option.stops[0]?.eta ?? 0;
      const shift = Math.max(0, control.landAt - (option.stops.at(-1)?.eta ?? 0));
      const slack = option.stops.reduce((sum, s) => sum + s.slackSec, 0);
      let lost = Math.max(0, shift - slack);
      const times = option.stops.map((s) => {
        if (s.eta > first) lost = Math.min(shift, lost + s.slackSec);
        return s.eta + lost;
      });
      best = { option, froms, found: { times, why: option.stops.map(() => ({ after: 0, before: 0, rule: 'Set by controller' })) } };
    }
    if (!best) {
      failed.push({ id: flight.id, callsign: flight.callsign, reason: control.runway !== undefined && own.length > 0 ? `No legal time on runway ${control.runway}, which you chose` : 'No legal time found on any runway' });
      return;
    }
    const left = secondsToFix(best.option, ctx.now) / 60;
    const { staMin, sequenceMin } = ctx.airport.freeze;
    const manual = control.landAt !== undefined || control.follow !== undefined;
    // A first guess is never frozen: off its route it is straight to the airport, and can be 20 minutes too early.
    const state = control.landAt !== undefined ? 'frozen' : flight.unsure ? 'planned' : left <= staMin.value ? 'frozen' : left <= staMin.value + sequenceMin.value ? 'sequenceFrozen' : 'planned';
    board.add(toSlot(flight, best.option, best.found.times, best.found.why, best.froms, state, manual));
  };

  // Priority (Wong Table 7): passed, then frozen, manual, sequence frozen, priority, the rest.
  for (const s of held) board.add(s);
  const changed: Arriving[] = [];
  const open: Arriving[] = [];
  for (const f of flights) {
    const slot = old.get(f.id);
    if (slot?.state !== 'frozen' || controls[f.id]?.landAt !== undefined) {
      open.push(f);
      continue;
    }
    const kept = carry(slot, f);
    if (kept) board.add(kept);
    else changed.push(f);
  }
  for (const f of changed) {
    // A new route inside the freeze: keep the landing time if it can still be met.
    const slot = old.get(f.id);
    const landAt = slot?.stops.at(-1)?.sta;
    const option = f.options.find((o) => o.runway === slot?.runway);
    const froms = option ? fromsOf(option, slot) : [];
    const found = option && landAt !== undefined ? board.try(f, option, froms, { landAt }) : null;
    if (option && found) board.add({ ...toSlot(f, option, found.times, found.why, froms, 'frozen', slot?.manual ?? false), warnings: ['Route changed, landing time kept'] });
    else {
      choose(f, controls[f.id] ?? {});
      board.slots.get(f.id)?.warnings.push('Route changed, new time given');
    }
  }
  const control = (f: Arriving): Control => controls[f.id] ?? {};
  for (const f of open.filter((x) => control(x).landAt !== undefined)) choose(f, control(f));
  const agreedLanding = (f: Arriving): Sec => old.get(f.id)?.stops.at(-1)?.sta ?? Infinity;
  const rest: Arriving[] = [];
  const ordered: Arriving[] = [];
  for (const f of open) if (control(f).landAt === undefined) (old.get(f.id)?.state === 'sequenceFrozen' ? ordered : rest).push(f);
  for (const f of ordered.sort((a, b) => agreedLanding(a) - agreedLanding(b) || byText(a.id, b.id))) choose(f, control(f));

  // Pushback-adjusted first come, first served (TP-2014 pp. 20-22): the next flight at each
  // meter fix, taking the one that could land first.
  for (const group of [rest.filter((f) => control(f).priority), rest.filter((f) => !control(f).priority)]) {
    const queues = new Map<string, Arriving[]>();
    const fixEta = (f: Arriving): Sec => f.options[0]?.stops.find((s) => s.point === f.options[0]?.meterFix)?.eta ?? f.options[0]?.stops[0]?.eta ?? 0;
    for (const f of group) {
      const key = f.options[0]?.meterFix ?? f.id;
      queues.set(key, [...(queues.get(key) ?? []), f]);
    }
    for (const q of queues.values()) q.sort((a, b) => fixEta(a) - fixEta(b) || byText(a.id, b.id));
    const waiting = new Set(group.map((f) => f.id));
    while (waiting.size > 0) {
      let next: { flight: Arriving; land: Sec } | null = null;
      for (const q of queues.values()) {
        let flight = q.find((f) => waiting.has(f.id));
        if (!flight) continue;
        const leader = control(flight).follow;
        if (leader && waiting.has(leader)) flight = group.find((f) => f.id === leader) ?? flight;
        const land = board.earliestLanding(flight, flight.options);
        if (!next || land < next.land || (land === next.land && (fixEta(flight) - fixEta(next.flight) || byText(flight.id, next.flight.id)) < 0)) next = { flight, land };
      }
      if (!next) break;
      waiting.delete(next.flight.id);
      choose(next.flight, control(next.flight));
    }
  }
  return { board, failed };
}

const total = (b: Board): number => [...b.slots.values()].reduce((sum, s) => sum + (s.stops.at(-1)?.sta ?? 0), 0);

/**
 * One update. Frozen flights keep their times, everything else is worked out afresh around
 * them. Combines TP-2014 PAFCFS with the freezes and priorities of Wong 2000.
 *
 * `gone` says why a flight seen before is missing: landed, or lost from the feed.
 */
export function schedule(
  previous: Schedule, flights: Arriving[], gone: { landed: Set<string>; lost: Set<string> }, ctx: ScheduleContext,
): Schedule {
  const { now } = ctx;
  const known = new Map(flights.map((f) => [f.id, f]));
  const old = new Map<string, Slot>();
  const held: Slot[] = [];
  const passed = previous.passed.filter((p) => now - p.at < SCHEDULE.keepPassedSec);
  const controls: Record<string, Control> = {};
  const lost: Schedule['unscheduled'] = [];

  for (const slot of previous.slots) {
    let flight = known.get(slot.id);
    let id = slot.id;
    if (!flight && slot.state === 'frozen') {
      // Same callsign, new login: give the slot back if the flight can still make it.
      flight = flights.find((f) => f.callsign === slot.callsign && !previous.slots.some((s) => s.id === f.id));
      const option = flight?.options.find((o) => o.runway === slot.runway);
      if (flight && option?.stops.every((s) => s.eta <= (at(slot, s.point)?.sta ?? -Infinity) + SCHEDULE.lateSec)) id = flight.id;
      else if (flight) continue;
    }
    const ahead = new Set(flight?.options.flatMap((o) => o.stops.map((s) => s.point)));
    const landed = !flight && gone.landed.has(slot.id);
    if (flight || landed) {
      for (const s of slot.stops) {
        const runway = s.point.startsWith('RWY ');
        // Gone past, not merely bypassed by a shortcut.
        if ((runway && landed) || (!runway && !ahead.has(s.point) && s.eta <= now + 60)) {
          passed.push({ id, callsign: slot.callsign, cwt: slot.cwt, groundspeedKt: s.groundspeedKt, point: s.point, at: Math.min(s.eta, now), sta: s.sta });
        }
      }
    }
    if (flight) {
      old.set(id, { ...slot, id });
      const control = previous.controls[slot.id];
      if (control) controls[id] = control;
    } else if (!landed && slot.state === 'frozen') {
      const lostAt = slot.lostAt ?? now;
      if (now - lostAt < SCHEDULE.holdLostSec) held.push({ ...slot, lostAt, warnings: ['Disconnected. Slot held for 5 minutes'] });
    } else if (!landed && gone.lost.has(slot.id)) lost.push({ id, callsign: slot.callsign, reason: 'Disconnected' });
  }
  for (const f of flights) {
    const control = previous.controls[f.id];
    if (control) controls[f.id] = control;
  }

  const usable = flights.filter((f) => f.options.length > 0);
  const locks = new Map<string, string>();
  let result = arrange(usable, held, old, passed, controls, locks, ctx);

  // Runway allocation at the sequence freeze (Wong pp. 38-45): keep the runway that gives the
  // lowest sum of landing times over all flights.
  const entering = [...result.board.slots.values()].filter((s) => s.state === 'sequenceFrozen' && old.get(s.id)?.state === 'planned' && !controls[s.id]?.runway);
  for (const slot of entering.sort((a, b) => byText(a.id, b.id)).slice(0, SCHEDULE.trialsPerUpdate)) {
    for (const option of known.get(slot.id)?.options ?? []) {
      if (option.runway === result.board.slots.get(slot.id)?.runway) continue;
      const trial = arrange(usable, held, old, passed, controls, new Map(locks).set(slot.id, option.runway), ctx);
      if (trial.failed.length <= result.failed.length && total(trial.board) < total(result.board) - SCHEDULE.allocationSec) {
        locks.set(slot.id, option.runway);
        result = trial;
      }
    }
  }

  const slots = [...result.board.slots.values()].sort((a, b) => (a.stops.at(-1)?.sta ?? 0) - (b.stops.at(-1)?.sta ?? 0) || byText(a.id, b.id));
  for (const s of slots) {
    const late = s.lostAt === null ? s.stops.find((x) => x.eta - x.sta > SCHEDULE.lateSec) : undefined;
    if (late) s.warnings.push(`Cannot make its time at ${late.point}: ${Math.round(late.eta - late.sta)} s late`);
    if (needsHold(s, now)) s.warnings.push('Needs a hold: more delay than speed and vectors can absorb');
  }
  // A landing time is applied once, and then the slot is frozen with it.
  for (const id of Object.keys(controls)) controls[id] = without(controls[id], 'landAt');
  return {
    at: now,
    slots,
    passed,
    controls,
    unscheduled: [
      ...flights.filter((f) => f.options.length === 0).map((f) => ({ id: f.id, callsign: f.callsign, reason: f.notes.join('. ') || 'No arrival time' })),
      ...result.failed,
      ...lost,
    ].sort((a, b) => byText(a.callsign, b.callsign)),
  };
}

export interface ArrivalFit {
  option: Option;
  takeoff: Sec;
  /** What stops the takeoff or a later place being any earlier. */
  why: Forbidden | null;
  times: Sec[];
}

/** The metered arrivals of one airport, as a flight still on the ground sees them. */
export class ArrivalSide {
  private readonly board: Board;

  constructor(s: Schedule, ctx: ScheduleContext) {
    this.board = new Board(ctx, s.passed);
    for (const slot of s.slots) this.board.add(slot);
  }

  has(id: string): boolean {
    return this.board.slots.has(id);
  }

  /** Take a flight out for a moment. Give the result to `put` to restore it. */
  take(id: string): Slot | undefined {
    const slot = this.board.slots.get(id);
    this.board.remove(id);
    return slot;
  }

  put(slot: Slot): void {
    this.board.add(slot);
  }

  /**
   * Earliest landing, and the takeoff that gives it, around every flight that has a time.
   * `flight` holds times for a takeoff at `takeoff.earliest`. One chain from takeoff to
   * runway, docs/design.md section 5. The delay is taken on the ground if that lands as soon.
   */
  fit(flight: Arriving, takeoff: Step): ArrivalFit | null {
    let best: ArrivalFit | null = null;
    const landing = (x: ArrivalFit | null): Sec => x?.times.at(-1) ?? Infinity;
    for (const option of flight.options) {
      const froms = fromsOf(option, undefined);
      const found = this.board.try(flight, option, froms, {}, true, takeoff);
      if (!found) continue;
      const rigid = { ...option, stops: option.stops.map((s) => ({ ...s, slackSec: 0 })) };
      const onGround = this.board.try(flight, rigid, froms, {}, true, takeoff);
      const { times, why } = onGround && (onGround.times.at(-1) ?? Infinity) <= (found.times.at(-1) ?? 0) ? onGround : found;
      const fit: ArrivalFit = { option, takeoff: times[0] ?? takeoff.earliest, times: times.slice(1), why: why.findLast((w) => w !== null) ?? null };
      if (landing(fit) < landing(best)) best = fit;
    }
    return best;
  }

  place(flight: Arriving, { option, times }: ArrivalFit): void {
    this.board.add(toSlot(flight, option, times, [], fromsOf(option, undefined), 'frozen', true));
  }
}

/** Forget the times of these flights, so that the next update finds new ones around the rest. */
export const release = (s: Schedule, ids: string[]): Schedule => ({ ...s, slots: s.slots.filter((x) => !ids.includes(x.id)) });

export const setControl = (s: Schedule, id: string, change: Control): Schedule => ({
  ...s,
  controls: { ...s.controls, [id]: { ...s.controls[id], ...change } },
});

/** Put `first` ahead of `second`. Both get new times; nobody else frozen moves. */
export function swap(s: Schedule, first: string, second: string): Schedule {
  const controls = { ...s.controls, [first]: without(s.controls[first], 'follow') };
  return setControl({ ...release(s, [first, second]), controls }, second, { follow: first });
}
