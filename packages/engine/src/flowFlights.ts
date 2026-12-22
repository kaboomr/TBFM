import { ARRIVALS } from './arrivals.ts';
import { climbingOn, elevationOf, type InUse } from './departures.ts';
import { matchRule, type FlowMatch, type FlowRule, type FlowSubject } from './flows.ts';
import { distanceNm } from './geo.ts';
import { matchDeparture, type MatchContext } from './match.ts';
import { motionOf, SHARED, timeAt, type Motion } from './motion.ts';
import { airportPosition, type NavData } from './navdata.ts';
import { performanceFor, type PerformanceData } from './performance.ts';
import { predict, predictFromTakeoff, type Weathered } from './predict.ts';
import type { FlowFlight } from './releases.ts';
import { parseRoute, type Route } from './route.ts';
import { positionAt, TRACKING, type TrackerState } from './tracker.ts';
import type { Landing, Sec } from './types.ts';

export interface FlowInputs {
  tracker: TrackerState;
  rules: FlowRule[];
  nav: NavData;
  performance: PerformanceData;
  weather: Weathered;
  taxiMin: Record<string, number>;
  /** Metered destinations. */
  arrivals: Record<string, { landings: Landing[]; match: MatchContext }>;
  /** Flights to keep even if no rule covers them any more. */
  keep: Set<string>;
  /** Runways each airport is departing from, if known. */
  departing?: Record<string, InUse | null>;
  /** The runway a controller has entered for a flight, by flight id. */
  runways?: Record<string, string>;
  /** What a controller has decided about unclear flights, by `choiceKey`. */
  choices: Record<string, FlowChoice>;
  /** Parsed routes, kept between updates. */
  routes: Map<string, Route>;
  now: Sec;
}

export type FlowChoice = 'include' | 'exclude';
export const choiceKey = (rule: string, id: string): string => `${rule} ${id}`;

export interface Unclear {
  id: string;
  callsign: string;
  departure: string;
  arrival: string;
  rule: string;
  reason: string;
  airborne: boolean;
  /**
   * `assumed`: space is kept for it until a controller decides. `open`: no space is kept, but
   * releases it could conflict with say so. The other two are a controller's choice.
   */
  status: 'assumed' | 'open' | 'included' | 'excluded';
  /** How far from the place its predicted path passes. Null if it does not come near, or there is no path. */
  offNm: number | null;
  /** Without a path past the place there is nothing to keep space for. */
  canInclude: boolean;
}

export interface FlowTraffic {
  flights: FlowFlight[];
  /** Might be in a flow, but the route or position is not clear. Must always be shown. */
  unclear: Unclear[];
}

/** Every flight that a rule covers, with its predicted path, from the live feed. */
export function flowFlights(input: FlowInputs): FlowTraffic {
  const { tracker, rules, nav, performance, weather, now } = input;
  const flights: FlowFlight[] = [];
  const unclear: Unclear[] = [];
  const destinations = new Set(rules.flatMap((r) => r.destinations));

  for (const track of Object.values(tracker.tracks)) {
    const { report } = track;
    const { id, callsign, plan } = report;
    if (!plan || (!destinations.has(plan.arrival) && !input.keep.has(id))) continue;
    const own = input.runways?.[id];
    const flying = report.groundspeedKt >= TRACKING.flyingKt;
    // In the air, what it is doing says more than what the airport is doing.
    const departing = flying || track.hasFlown ? climbingOn(plan, track, nav, now) : own ? [own] : input.departing?.[plan.departure]?.runways;
    const key = `${plan.departure} ${plan.arrival} ${plan.route} ${departing?.join('/') ?? ''}`;
    let route = input.routes.get(key) ?? parseRoute(plan, nav, departing && { departing });
    input.routes.set(key, route);
    let home = airportPosition(nav, plan.departure);
    if (!home && !track.hasFlown) {
      // In no list of airports, so take it from where the aircraft is parked.
      home = report.position;
      route = { ...route, origin: { name: plan.departure, position: home } };
    }
    const goal = airportPosition(nav, plan.arrival);
    const type = Object.hasOwn(performance.types, plan.aircraftType) ? performance.types[plan.aircraftType] : undefined;
    const about = { id, callsign, departure: plan.departure, arrival: plan.arrival };
    /** No path can be predicted, so all we can do is to list it. */
    const list = (reason: string): void => {
      for (const r of rules) {
        if (r.destinations.includes(plan.arrival) && (r.departures.length === 0 || r.departures.includes(plan.departure))) {
          const excluded = input.choices[choiceKey(r.id, id)] === 'exclude';
          unclear.push({ ...about, rule: r.id, reason, airborne: false, status: excluded ? 'excluded' : 'open', offNm: null, canInclude: false });
        }
      }
    };

    const beside = (p: typeof home): boolean => p !== null && distanceNm(p, report.position) <= ARRIVALS.airportRadiusNm;
    const paused = !flying && (report.altitudeFt > TRACKING.highestGroundFt || (track.hasFlown && !beside(home) && !beside(goal)));
    const airborne = flying || paused;
    if (!airborne) {
      if (beside(goal) && !beside(home)) continue; // it has arrived
      if (!beside(home)) {
        list(home ? `On the ground, but not at ${plan.departure}` : `${plan.departure || 'Its departure airport'} is not an airport we know`);
        continue;
      }
    }

    const fieldFt = elevationOf(nav, plan.arrival);
    const homeFt = airportPosition(nav, plan.departure) ? elevationOf(nav, plan.departure) : report.altitudeFt;
    const cache = new Map<Sec, Motion | null>();
    const fly = (takeoff: Sec): Motion | null => {
      const at = airborne ? now : takeoff;
      let motion = cache.get(at);
      if (motion === undefined) {
        const p = airborne
          ? predict(track, route, performance, fieldFt, weather, now, SHARED.everyNm)
          : predictFromTakeoff(plan, route, performance, homeFt, fieldFt, weather, at, SHARED.everyNm);
        const start = airborne
          ? { position: positionAt(track, now), time: now, groundspeedKt: report.groundspeedKt, altitudeFt: report.altitudeFt }
          : { position: home ?? report.position, time: at, groundspeedKt: performance.profiles[type?.[0] ?? 'jet'].initialCasKt, altitudeFt: homeFt, name: plan.departure };
        motion = p && p.crossings.length > 0 ? motionOf(start, p) : null;
        cache.set(at, motion);
      }
      return motion;
    };
    const taxiSec = 60 * (input.taxiMin[plan.departure] ?? input.taxiMin.default ?? 0);
    const usual = now + taxiSec;
    const motion = fly(usual);
    const subject: FlowSubject = { callsign, plan, engine: type?.[0] ?? null, route, motion, airborne };
    const guess = paused ? 'Stopped in flight. Its times are a guess' : track.lostAt !== null ? 'Disconnected. Its times are a guess' : null;
    const matches: FlowMatch[] = [];
    const perhaps: FlowMatch[] = [];
    for (const rule of rules) {
      const result = matchRule(rule, subject, nav);
      if (!result) continue;
      const clear = 'match' in result && !guess;
      if (clear) {
        matches.push(result.match);
        continue;
      }
      const maybe = 'match' in result ? { ...result.match, offNm: 0 } : result.perhaps;
      const choice = input.choices[choiceKey(rule.id, id)];
      const status = choice === 'exclude' ? 'excluded'
        : choice === 'include' && maybe ? 'included'
          // Only flights in the air. One on the ground can wait until it is called ready.
          : airborne && maybe && maybe.offNm <= rule.assumeNm ? 'assumed' : 'open';
      const reason = 'match' in result ? guess ?? '' : result.unclear;
      unclear.push({ ...about, rule: rule.id, reason, airborne, status, offNm: maybe?.offNm ?? null, canInclude: maybe !== null });
      if (maybe && status === 'included') matches.push({ ...maybe, why: [...maybe.why, 'included by you'] });
      if (maybe && status === 'assumed') matches.push({ ...maybe, assumed: true });
      if (maybe && status === 'open') perhaps.push(maybe);
    }
    if (!motion || (matches.length === 0 && perhaps.length === 0 && !input.keep.has(id))) continue;

    const first = matches[0];
    const slow = performanceFor(plan.aircraftType, performance).profile.slowFactor;
    const metered = input.arrivals[plan.arrival];
    flights.push({
      id, callsign, cwt: type?.[2] ?? null, departure: plan.departure, arrival: plan.arrival, home, goal, airborne,
      moving: !airborne && report.groundspeedKt >= MOVING_KT, lost: track.lostAt !== null, matches, perhaps,
      path: (takeoff) => fly(takeoff) ?? motion,
      ...(route.sid && !airborne && { sid: route.sid }),
      slowestAt: airborne && first ? now + (timeAt(motion, first.nm) - now) / slow : null,
      ...(metered && !airborne && {
        landing: (takeoff: Sec) => matchDeparture({ id, callsign }, plan, metered.landings, { ...metered.match, now: takeoff }, departing),
      }),
    });
  }
  return { flights, unclear };
}

/**
 * False until most flights in the air have been seen twice, so that we know which way they are
 * going. Before that an overflight can seem to miss the place, and leave a gap that is not there.
 * Ours. True again about 15 s after opening the page or waking the computer.
 */
export function directionsKnown(tracker: TrackerState): boolean {
  const flying = Object.values(tracker.tracks).filter((t) => t.lostAt === null && t.report.groundspeedKt >= TRACKING.flyingKt);
  return flying.filter((t) => t.trackDeg !== null).length * 2 >= flying.length;
}

/** Rolling this fast on the ground counts as taxiing. Ours. */
const MOVING_KT = 5;
