import type { Wake } from './gaps.ts';
import type { Network } from './network.ts';
import type { Schedule, Settings, Slot } from './schedule.ts';
import type { AirportConfig, Sec } from './types.ts';

/**
 * Final check of a finished schedule. It works everything out again from the times alone
 * and shares no code with the scheduler, so a mistake there cannot hide itself.
 */
export const CHECK = {
  /** This close to a place, a flight early for its time will not lose the rest. Ours. */
  settledSec: 300,
  /** Live gaps short by less than this are not reported. Ours. */
  liveToleranceSec: 5,
};

export interface Problem {
  rule: 'spacing' | 'rate' | 'order' | 'speed' | 'delay' | 'runway' | 'blocked' | 'missing';
  point: string;
  /** Flight ids, leader first. */
  ids: string[];
  text: string;
}

export interface CheckResult {
  /** Planned times that break a rule. Empty means the schedule is valid. */
  schedule: Problem[];
  /** Pairs that will not really be spaced if flights carry on as they are. */
  live: Problem[];
}

export interface CheckContext {
  airport: AirportConfig;
  network: Network;
  wake: Wake;
  settings: Settings;
  now: Sec;
}

interface Over {
  id: string;
  callsign: string;
  cwt: string | null;
  speed: number;
  liveSpeed: number;
  /** Planned time. */
  planned: Sec;
  live: Sec;
  done: boolean;
}

function neededNm(point: string, lead: string | null, trail: string | null, { airport, network, wake }: CheckContext): number {
  const isRunway = point.startsWith('RWY ');
  let nm = isRunway ? airport.spacing.runwayNm.value : (network.points[point]?.spacingNm ?? airport.spacing.fixNm.value);
  if (lead === null || trail === null) nm = Math.max(nm, wake.unknownNm);
  else nm = Math.max(nm, (isRunway ? wake.onApproach : wake.directlyBehind)[lead]?.[trail] ?? 0);
  return isRunway ? nm + airport.spacing.runwayBufferNm.value : nm;
}

function neededSec(point: string, lead: Over, trail: Over, which: 'speed' | 'liveSpeed', ctx: CheckContext): number {
  const isRunway = point.startsWith('RWY ');
  const speed = isRunway ? trail[which] : Math.min(lead[which], trail[which]);
  const seconds = (neededNm(point, lead.cwt, trail.cwt, ctx) / speed) * 3600;
  // The extra time is there to be used up by errors, so the live check asks only for the minimum.
  return seconds + (which === 'speed' ? ctx.settings.extraSec : 0) + (isRunway ? ctx.airport.spacing.occupancySec.value : 0);
}

/** Runway that this one shares wake with, found from the thresholds. */
function sharedWith(point: string, ctx: CheckContext): string {
  const list = ctx.airport.runways.value;
  const me = list[point.slice(4)];
  if (!me) return point;
  const across = (p: { lat: number; lon: number }): number => {
    const angle = ((me.trueDeg + 90) * Math.PI) / 180;
    return ((p.lon - me.lon) * Math.cos((me.lat * Math.PI) / 180) * Math.sin(angle) + (p.lat - me.lat) * Math.cos(angle)) * 60 * 6076.1;
  };
  const near = Object.entries(list).filter(([, r]) => r.trueDeg === me.trueDeg && Math.abs(across(r)) < ctx.wake.sameRunwayFt);
  return `RWY ${near.map(([n]) => n).sort().join('/')}`;
}

function crossings(s: Schedule, ctx: CheckContext): Map<string, Over[]> {
  const map = new Map<string, Over[]>();
  const add = (point: string, o: Over): void => {
    const key = point.startsWith('RWY ') ? sharedWith(point, ctx) : point;
    map.set(key, [...(map.get(key) ?? []), o]);
  };
  for (const p of s.passed) add(p.point, { id: p.id, callsign: p.callsign, cwt: p.cwt, speed: p.groundspeedKt, liveSpeed: p.groundspeedKt, planned: p.sta, live: p.at, done: true });
  for (const f of s.slots) {
    for (const x of f.stops) {
      const live = x.eta - ctx.now <= CHECK.settledSec ? x.eta : Math.max(x.eta, x.sta);
      add(x.point, { id: f.id, callsign: f.callsign, cwt: f.cwt, speed: x.groundspeedKt, liveSpeed: x.liveKt, planned: x.sta, live, done: false });
    }
  }
  return map;
}

function spacing(map: Map<string, Over[]>, when: 'planned' | 'live', toleranceSec: number, ctx: CheckContext): Problem[] {
  const out: Problem[] = [];
  for (const [point, list] of map) {
    const sorted = list.toSorted((a, b) => a[when] - b[when] || (a.id < b.id ? -1 : 1));
    for (let i = 0; i < sorted.length; i++) {
      // Every later flight, not just the next: a small one can be two places behind a heavy.
      for (let j = i + 1; j < sorted.length; j++) {
        const [a, b] = [sorted[i], sorted[j]];
        if (!a || !b || (a.done && b.done)) continue;
        const have = b[when] - a[when];
        if (have > 600) break; // more than any gap can be
        const need = neededSec(point, a, b, when === 'live' ? 'liveSpeed' : 'speed', ctx);
        if (have >= need - toleranceSec - 1e-6) continue;
        // Times given after a flight went past were spaced from its real time, not its planned
        // one. Whether flights are really spaced is what the live check is for.
        if (when === 'planned' && (a.done || b.done)) {
          const real = (a.done ? b.planned : b.live) - (a.done ? a.live : a.planned);
          if (real >= need || -real >= neededSec(point, b, a, 'speed', ctx)) continue;
        }
        const nm = neededNm(point, a.cwt, b.cwt, ctx);
        out.push({
          rule: 'spacing', point, ids: [a.id, b.id],
          text: `${b.callsign} is ${Math.round(have)} s behind ${a.callsign} at ${point}. Needs ${Math.ceil(need)} s for ${nm} nm`,
        });
      }
    }
  }
  return out;
}

function perFlight(f: Slot, ctx: CheckContext): Problem[] {
  const out: Problem[] = [];
  const add = (rule: Problem['rule'], point: string, text: string): void => void out.push({ rule, point, ids: [f.id], text: `${f.callsign}: ${text}` });
  const { stops } = f;
  if (f.lostAt === null && f.state !== 'frozen' && !f.manual) {
    stops.forEach((s, i) => {
      const p = stops[i - 1];
      if (s.sta < s.eta) add('speed', s.point, `time at ${s.point} is before it can be there`);
      if (p && s.sta - p.sta < s.eta - p.eta) add('speed', s.point, `not enough time to fly from ${p.point} to ${s.point}`);
    });
    const [fix, end] = [stops.find((s) => s.point === f.meterFix), stops.at(-1)];
    const late = fix && end ? end.sta - end.eta - (fix.sta - fix.eta) : 0;
    if (late > ctx.airport.terminalDelaySec.value) add('delay', f.meterFix ?? '', `${late} s of delay after the meter fix`);
  }
  for (const b of ctx.settings.blocked) {
    for (const s of stops) {
      const applies = b.point === s.point || (b.point === '*' && s.point.startsWith('RWY '));
      if (applies && s.sta >= b.from && s.sta < b.to) add('blocked', s.point, `${s.point} is blocked at its time`);
    }
  }
  const land = stops.at(-1)?.sta ?? 0;
  const { landings } = ctx.settings;
  const usable = landings.some((l, i) => {
    const config = ctx.airport.landings.find((c) => c.id === l.id);
    const before = ctx.airport.landings.find((c) => c.id === landings[i - 1]?.id);
    const wait = before && config && before.flow !== config.flow ? ctx.airport.flowChangeGapMin.value * 60 : 0;
    return (config?.runways.includes(f.runway) ?? false) && (l.from === null || land >= l.from + wait) && land < (landings[i + 1]?.from ?? Infinity);
  });
  if (!usable) add('runway', `RWY ${f.runway}`, `runway ${f.runway} is not in use at its landing time`);
  return out;
}

/** Flights on the same leg must arrive in the order they started it. */
function order(slots: Slot[]): Problem[] {
  const out: Problem[] = [];
  const legs = new Map<string, { slot: Slot; start: Sec; end: Sec; point: string }[]>();
  for (const slot of slots) {
    slot.stops.forEach((s, i) => {
      const p = slot.stops[i - 1];
      if (!p) return;
      const key = `${p.point}>${s.leg}>${s.point}`;
      legs.set(key, [...(legs.get(key) ?? []), { slot, start: p.sta, end: s.sta, point: s.point }]);
    });
  }
  for (const list of legs.values()) {
    list.sort((a, b) => a.start - b.start);
    for (let i = 1; i < list.length; i++) {
      const [a, b] = [list[i - 1], list[i]];
      if (a && b && a.start < b.start && a.end > b.end) {
        out.push({ rule: 'order', point: b.point, ids: [a.slot.id, b.slot.id], text: `${b.slot.callsign} would have to pass ${a.slot.callsign} before ${b.point}` });
      }
    }
  }
  return out;
}

/** Landings in every window of the site's length, not only fixed ones. */
function rate(map: Map<string, Over[]>, ctx: CheckContext): Problem[] {
  const all = [...map].filter(([p]) => p.startsWith('RWY ')).flatMap(([, l]) => l).sort((a, b) => a.planned - b.planned);
  const windowSec = ctx.airport.rateWindowMin.value * 60;
  const perHour = Math.min(...ctx.settings.landings.map((l) => l.rate));
  const most = Math.max(1, Math.floor((perHour * windowSec) / 3600));
  const out: Problem[] = [];
  for (let i = 0; i + most < all.length; i++) {
    const [a, b] = [all[i], all[i + most]];
    if (a && b && !b.done && b.planned - a.planned < windowSec) {
      out.push({ rule: 'rate', point: '*', ids: all.slice(i, i + most + 1).map((o) => o.id), text: `More than ${most} landings in ${windowSec / 60} minutes, from ${a.callsign} to ${b.callsign}` });
    }
  }
  return out;
}

/** `arriving` lists every flight that should have a time, or a reason for not having one. */
export function check(s: Schedule, arriving: { id: string; callsign: string }[], ctx: CheckContext): CheckResult {
  const map = crossings(s, ctx);
  const seen = new Set([...s.slots.map((f) => f.id), ...s.unscheduled.map((f) => f.id)]);
  const missing = arriving
    .filter((f) => !seen.has(f.id))
    .map((f): Problem => ({ rule: 'missing', point: '', ids: [f.id], text: `${f.callsign} is not in the schedule or the unscheduled list` }));
  return {
    schedule: [...spacing(map, 'planned', 0, ctx), ...rate(map, ctx), ...order(s.slots), ...s.slots.flatMap((f) => perFlight(f, ctx)), ...missing],
    live: spacing(map, 'live', CHECK.liveToleranceSec, ctx),
  };
}
