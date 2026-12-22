import { ARRIVALS } from './arrivals.ts';
import { matchRule, type FlowRule, type FlowSubject } from './flows.ts';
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
  /** Parsed routes, kept between updates. */
  routes: Map<string, Route>;
  now: Sec;
}

export interface Unclear {
  id: string;
  callsign: string;
  departure: string;
  arrival: string;
  rule: string;
  reason: string;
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
    const key = `${plan.departure} ${plan.arrival} ${plan.route}`;
    const route = input.routes.get(key) ?? parseRoute(plan, nav);
    input.routes.set(key, route);
    const home = airportPosition(nav, plan.departure);
    const goal = airportPosition(nav, plan.arrival);
    const type = Object.hasOwn(performance.types, plan.aircraftType) ? performance.types[plan.aircraftType] : undefined;
    const doubt = (reason: string): void => {
      for (const r of rules) {
        if (r.destinations.includes(plan.arrival) && (r.departures.length === 0 || r.departures.includes(plan.departure))) {
          unclear.push({ id, callsign, departure: plan.departure, arrival: plan.arrival, rule: r.id, reason });
        }
      }
    };

    const flying = report.groundspeedKt >= TRACKING.flyingKt;
    const beside = (p: typeof home): boolean => p !== null && distanceNm(p, report.position) <= ARRIVALS.airportRadiusNm;
    const paused = !flying && (report.altitudeFt > TRACKING.highestGroundFt || (track.hasFlown && !beside(home) && !beside(goal)));
    const airborne = flying || paused;
    if (!airborne) {
      if (beside(goal) && !beside(home)) continue; // it has arrived
      if (!beside(home)) {
        doubt(home ? `On the ground, but not at ${plan.departure}` : `${plan.departure || 'Its departure airport'} is not in the FAA data`);
        continue;
      }
    }

    const fieldFt = nav.airports[plan.arrival]?.[2] ?? 0;
    const homeFt = nav.airports[plan.departure]?.[2] ?? 0;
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
    const matches = rules.flatMap((rule) => {
      const result = matchRule(rule, subject, nav);
      if (result && 'unclear' in result) unclear.push({ id, callsign, departure: plan.departure, arrival: plan.arrival, rule: rule.id, reason: result.unclear });
      return result && 'match' in result ? [result.match] : [];
    });
    if (!motion || (matches.length === 0 && !input.keep.has(id))) continue;
    if (paused || track.lostAt !== null) doubt(paused ? 'Stopped in flight. Its times are a guess' : 'Disconnected. Its times are a guess');

    const first = matches[0];
    const slow = performanceFor(plan.aircraftType, performance).profile.slowFactor;
    const metered = input.arrivals[plan.arrival];
    flights.push({
      id, callsign, cwt: type?.[2] ?? null, departure: plan.departure, arrival: plan.arrival, home, goal, airborne,
      moving: !airborne && report.groundspeedKt >= MOVING_KT, lost: track.lostAt !== null, matches,
      path: (takeoff) => fly(takeoff) ?? motion,
      slowestAt: airborne && first ? now + (timeAt(motion, first.nm) - now) / slow : null,
      ...(metered && !airborne && {
        landing: (takeoff: Sec) => matchDeparture({ id, callsign }, plan, metered.landings, { ...metered.match, now: takeoff }),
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
