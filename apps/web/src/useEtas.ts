import { useMemo } from 'react';
import {
  elevationOf, parseRoute, predict, predictFromTakeoff, TRACKING,
  type AirportConfig, type FlightPlan, type NavData, type PerformanceData, type Prediction, type Route, type Sec, type TrackerState, type Weathered,
} from '@tbfm/engine';
import aircraft from '../../../config/performance/aircraft.json';
import profiles from '../../../config/performance/profiles.json';
import type { NavState } from './useNav.ts';

export const PERFORMANCE = { ...profiles, types: aircraft.types } as unknown as PerformanceData;

export interface FlightEta {
  route: Route;
  prediction: Prediction;
  /** Not airborne yet: times count from take-off, as if it were now. */
  fromTakeoff: boolean;
  /** Time the prediction starts from. */
  start: Sec;
}

export interface Etas {
  byId: Map<string, FlightEta>;
  /** Null until the routes for this airport have loaded. */
  nav: NavData | null;
  winds: Weathered;
}

export function useEtas(tracker: TrackerState, airport: AirportConfig, { nav: all, winds }: NavState): Etas {
  const nav = all && Object.hasOwn(all.procedures, airport.icao) ? all : null;
  /** Parsed routes, kept until the plan or the navigation data changes. */
  const routes = useMemo(() => ({ nav, cache: new Map<string, Route>() }), [nav]);

  const byId = useMemo(() => {
    const result = new Map<string, FlightEta>();
    const { nav, cache } = routes;
    if (!nav) return result;
    const routeOf = (plan: FlightPlan): Route => {
      const key = `${plan.departure} ${plan.arrival} ${plan.route}`;
      const route = cache.get(key) ?? parseRoute(plan, nav);
      cache.set(key, route);
      return route;
    };
    const now = tracker.publishedAt;
    const field = airport.elevationFt.value;
    for (const t of Object.values(tracker.tracks)) {
      const plan = t.report.plan;
      if (plan?.arrival !== airport.icao || t.lostAt !== null) continue;
      const route = routeOf(plan);
      const flying = t.report.groundspeedKt >= TRACKING.flyingKt;
      const prediction = flying
        ? predict(t, route, PERFORMANCE, field, winds, now)
        : t.hasFlown
          ? null
          : predictFromTakeoff(plan, route, PERFORMANCE, elevationOf(nav, plan.departure), field, winds, now);
      if (prediction) result.set(t.report.id, { route, prediction, fromTakeoff: !flying, start: now });
    }
    return result;
  }, [tracker, airport, routes, winds]);

  return useMemo(() => ({ byId, nav, winds }), [byId, nav, winds]);
}
