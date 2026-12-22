import { useEffect, useMemo, useState } from 'react';
import { decodeWinds, windField, type NavData, type ProcedureShard, type Sec, type TrackerState, type Weathered } from '@tbfm/engine';

/** The site publishes new winds hourly. */
const WIND_REFRESH_MS = 20 * 60_000;
const RETRY_MS = 60_000;
const TIMEOUT_MS = 30_000;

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

export interface NavState {
  /** Null until it has loaded. Procedures arrive airport by airport: see `has`. */
  nav: NavData | null;
  winds: Weathered;
  navError: boolean;
  /** When the wind forecast was made, or null without winds. */
  windRun: Sec | null;
  windLoading: boolean;
}

/** Routes, boundaries and winds, shared by every page. Procedures are loaded for flights to these airports. */
export function useNav(tracker: TrackerState, destinations: string[]): NavState {
  const [base, setBase] = useState<Base | null>(null);
  const [navError, setNavError] = useState(false);
  const [winds, setWinds] = useState<Weathered>({ at: null, run: null });
  const [windLoading, setWindLoading] = useState(true);

  const [loadNav] = useState(() => async (signal: AbortSignal) => {
    try {
      const [meta, points, variation, airways, airports, world, centers] = await Promise.all([
        getJson<{ effective: string }>('./nav/meta.json', signal),
        getJson<Base['points']>('./nav/points.json', signal),
        getJson<NonNullable<Base['variation']>>('./nav/variation.json', signal),
        getJson<Base['airways']>('./nav/airways.json', signal),
        getJson<Base['airports']>('./nav/airports.json', signal),
        getJson<NonNullable<Base['world']>>('./nav/world.json', signal),
        getJson<NonNullable<Base['centers']>>('./nav/centers.json', signal),
      ]);
      setBase({ effective: meta.effective, points, variation, airways, airports, world, centers });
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

  const wanted = new Set(destinations);
  const from = Object.values(tracker.tracks).flatMap((t) => (wanted.has(t.report.plan?.arrival ?? '') ? [t.report.plan?.departure ?? ''] : []));
  const shardsWanted = [...new Set([...destinations, ...from].filter((a) => !base || Object.hasOwn(base.airports, a)).map((a) => a.slice(0, 2)))].filter((x) => /^[A-Z0-9]{2}$/.test(x)).sort().join(' ');
  const { procedures, failed } = useProcedures(shardsWanted);
  const nav = useMemo(() => base && { ...base, procedures }, [base, procedures]);
  const error = (navError && !base) || destinations.some((d) => failed.includes(d.slice(0, 2)));
  return useMemo(() => ({ nav, winds, navError: error, windRun: winds.run, windLoading }), [nav, winds, error, windLoading]);
}
