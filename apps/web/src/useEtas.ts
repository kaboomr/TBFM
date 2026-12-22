import { useEffect, useMemo, useState } from 'react';
import {
  decodeWinds, parseRoute, predict, predictFromTakeoff, TRACKING, windField,
  type AirportConfig, type FlightPlan, type NavData, type PerformanceData, type Prediction, type ProcedureShard, type Route, type Sec, type TrackerState, type Weathered,
} from '@tbfm/engine';
import aircraft from '../../../config/performance/aircraft.json';
import profiles from '../../../config/performance/profiles.json';

export const PERFORMANCE = { ...profiles, types: aircraft.types } as unknown as PerformanceData;
/** The site publishes new winds hourly. */
const WIND_REFRESH_MS = 20 * 60_000;
const RETRY_MS = 60_000;
const TIMEOUT_MS = 30_000;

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
  navError: boolean;
  /** When the wind forecast was made, or null without winds. */
  windRun: Sec | null;
  windLoading: boolean;
}

async function get(path: string, signal: AbortSignal): Promise<Response> {
  const res = await fetch(path, { cache: 'no-cache', signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
  if (!res.ok) throw new Error(`the server answered ${res.status}`);
  return res;
}
const getJson = async <T,>(path: string, signal: AbortSignal): Promise<T> => (await get(path, signal)).json() as Promise<T>;

/** Runs a job now and again after a wait that the job chooses, until the page closes. */
function useRepeating(job: (signal: AbortSignal) => Promise<number | null>): void {
  useEffect(() => {
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async (): Promise<void> => {
      const wait = await job(stop.signal);
      if (wait !== null && !stop.signal.aborted) timer = setTimeout(() => void run(), wait);
    };
    timer = setTimeout(() => void run(), 0);
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  }, [job]);
}

type Base = Omit<NavData, 'procedures'>;

/** SIDs and STARs come in small files by the first two letters of the airport. */
function useProcedures(wanted: string): { procedures: ProcedureShard; failed: string[] } {
  const [failed, setFailed] = useState<string[]>([]);
  const [shards, setShards] = useState<Record<string, ProcedureShard>>({});
  const missing = wanted.split(' ').filter((s) => s && !Object.hasOwn(shards, s)).join(' ');
  useEffect(() => {
    if (!missing) return;
    const stop = new AbortController();
    const load = async (): Promise<void> => {
      const got = await Promise.all(
        missing.split(' ').map(async (s) => {
          try {
            return [s, await getJson<ProcedureShard>(`./nav/procedures/${s}.json`, stop.signal)] as const;
          } catch (e) {
            // No file means no procedures there, which is normal. Anything else is tried again.
            return e instanceof Error && e.message.endsWith(' 404') ? ([s, {}] as const) : null;
          }
        }),
      );
      if (stop.signal.aborted) return;
      const found = Object.fromEntries(got.filter((g) => g !== null));
      if (Object.keys(found).length > 0) setShards((old) => ({ ...old, ...found }));
      setFailed(missing.split(' ').filter((_, i) => got[i] === null));
      if (got.includes(null)) timer = setTimeout(() => void load(), RETRY_MS);
    };
    let timer = setTimeout(() => void load(), 0);
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  }, [missing]);
  const procedures = useMemo(() => Object.assign({}, ...Object.values(shards)) as ProcedureShard, [shards]);
  return { procedures, failed };
}

export function useEtas(tracker: TrackerState, airport: AirportConfig): Etas {
  const [base, setBase] = useState<Base | null>(null);
  const [navError, setNavError] = useState(false);
  const [winds, setWinds] = useState<Weathered>({ at: null, run: null });
  const [windLoading, setWindLoading] = useState(true);

  const [loadNav] = useState(() => async (signal: AbortSignal) => {
    try {
      const [meta, points, airways, airports] = await Promise.all([
        getJson<{ effective: string }>('./nav/meta.json', signal),
        getJson<Base['points']>('./nav/points.json', signal),
        getJson<Base['airways']>('./nav/airways.json', signal),
        getJson<Base['airports']>('./nav/airports.json', signal),
      ]);
      setBase({ effective: meta.effective, points, airways, airports });
      setNavError(false);
      return null;
    } catch {
      if (!signal.aborted) setNavError(true);
      return RETRY_MS;
    }
  });
  const [loadWinds] = useState(() => async (signal: AbortSignal) => {
    try {
      const grid = decodeWinds(await (await get('./winds.bin', signal)).arrayBuffer());
      setWinds({ at: windField(grid), run: grid.run });
      return WIND_REFRESH_MS;
    } catch {
      return RETRY_MS; // keep the last good winds: the engine flags them when old
    } finally {
      if (!signal.aborted) setWindLoading(false);
    }
  });
  useRepeating(loadNav);
  useRepeating(loadWinds);

  const inbound = Object.values(tracker.tracks).filter((t) => t.report.plan?.arrival === airport.icao);
  const shardsWanted = [...new Set([airport.icao, ...inbound.map((t) => t.report.plan?.departure ?? '')].map((a) => a.slice(0, 2)))]
    .filter((s) => /^[A-Z0-9]{2}$/.test(s))
    .sort()
    .join(' ');
  const { procedures, failed } = useProcedures(shardsWanted);

  /** Parsed routes, kept until the plan or the navigation data changes. */
  const routes = useMemo(() => ({ nav: base && { ...base, procedures }, cache: new Map<string, Route>() }), [base, procedures]);

  const byId = useMemo(() => {
    const result = new Map<string, FlightEta>();
    const { nav, cache } = routes;
    if (!nav || !Object.hasOwn(procedures, airport.icao)) return result;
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
          : predictFromTakeoff(plan, route, PERFORMANCE, nav.airports[plan.departure]?.[2] ?? 0, field, winds, now);
      if (prediction) result.set(t.report.id, { route, prediction, fromTakeoff: !flying, start: now });
    }
    return result;
  }, [tracker, airport, routes, procedures, winds]);

  return {
    byId,
    nav: Object.hasOwn(procedures, airport.icao) ? routes.nav : null,
    winds,
    navError: (navError && !base) || failed.includes(airport.icao.slice(0, 2)),
    windRun: winds.run,
    windLoading,
  };
}
