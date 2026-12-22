import { useCallback, useEffect, useMemo, useReducer } from 'react';
import {
  buildNetwork, check, emptySchedule, landingDelayOf, matchDeparture, matchFlight, release, schedule, setControl, smooth, swap, tuned,
  type ActiveLanding, type AirportConfig, type Arriving, type ArrivalsView, type CheckResult, type Control, type FlightPlan, type NavData, type Schedule, type ScheduleContext, type Settings, type Smoothing, type TrackerState, type Tuning, type Wake,
} from '@tbfm/engine';
import wake from '../../../config/wake.json';
import { utc, utcSeconds } from './format.ts';
import { PERFORMANCE, type Etas } from './useEtas.ts';

/** Flights landing later than this are listed but not given a time yet. Ours. */
export const HORIZON_SEC = 3 * 3600;
/** A saved schedule older than this is thrown away. Ours, the same as the hold for a lost pilot. */
const KEEP_SEC = 5 * 60;

export type Change =
  | { kind: 'control'; id: string; callsign: string; control: Control; text: string }
  | { kind: 'release'; ids: string[]; text: string }
  | { kind: 'swap'; first: string; second: string; text: string };

/** A flight still on the ground that has been given a release and a landing time by the flows page. */
export interface Reserved {
  id: string;
  callsign: string;
  plan: FlightPlan;
  /** Wheels-up. */
  release: number;
  landAt: number;
  runway: string;
}

export interface LogEntry {
  at: number;
  text: string;
}

interface State {
  schedule: Schedule;
  smoothing: Smoothing;
  settings: Settings;
  /** Spacing and freeze values the controller has changed. */
  tuning: Tuning;
  /** The last flights used, so a change can be applied between updates. */
  flights: Arriving[];
  log: LogEntry[];
  /** Releases already in the schedule, by flight. */
  reserved: Record<string, number>;
}

type Action =
  | { type: 'update'; flights: Arriving[]; departures: { of: Reserved; flight: Arriving }[]; landed: Set<string>; lost: Set<string>; now: number }
  | { type: 'settings'; settings?: Settings; tuning?: Tuning; text: string }
  | { type: 'change'; change: Change };

const key = (airport: AirportConfig): string => `tbfm-${airport.icao}`;
export const defaultLanding = (airport: AirportConfig, id = airport.landings[0]?.id ?? '', from: number | null = null): ActiveLanding => ({
  id,
  rate: Object.values(airport.landings.find((l) => l.id === id)?.rates.value ?? {})[0] ?? 60,
  from,
});

/** Callsigns and times only. The feed's names and CIDs never get this far. */
function start(airport: AirportConfig): State {
  const settings: Settings = { landings: [defaultLanding(airport)], blocked: [], extraSec: airport.spacing.extraSec.value };
  const fresh: State = { schedule: emptySchedule(0), smoothing: {}, settings, tuning: {}, flights: [], log: [], reserved: {} };
  try {
    const saved = JSON.parse(localStorage.getItem(key(airport)) ?? 'null') as (Omit<State, 'flights'> & { version: number }) | null;
    if (saved?.version !== 3 || !saved.settings.landings.every((l) => airport.landings.some((c) => c.id === l.id))) return fresh;
    const recent = Date.now() / 1000 - saved.schedule.at < KEEP_SEC;
    return { ...fresh, settings: saved.settings, tuning: saved.tuning ?? {}, ...(recent && { schedule: saved.schedule, smoothing: saved.smoothing, log: saved.log, reserved: saved.reserved }) };
  } catch {
    return fresh;
  }
}

const NONE = { landed: new Set<string>(), lost: new Set<string>() };

function applied(s: Schedule, change: Change): Schedule {
  switch (change.kind) {
    case 'control': {
      // A new instruction only takes effect on a flight whose old time is given up.
      return setControl(change.control.landAt === undefined ? release(s, [change.id]) : s, change.id, change.control);
    }
    case 'release': return release(s, change.ids);
    case 'swap': return swap(s, change.first, change.second);
  }
}

export interface Metering extends State {
  check: CheckResult;
  context: ScheduleContext;
  /** What a change would break that is not broken now, in words. */
  preview: (change: Change) => string[];
  apply: (change: Change) => void;
  setSettings: (settings: Settings, text: string) => void;
  setTuning: (tuning: Tuning, text: string) => void;
  /** Mean landing delay caused by the extra spacing, or null if there is none. */
  extraCostSec: number | null;
}

/** Everything the pages need about one metered airport. */
export interface Kept {
  etas: Etas;
  metering: Metering;
}

type Setup = Pick<ScheduleContext, 'airport' | 'network'>;
const setups = new WeakMap<NavData, Map<string, Setup>>();
/** The airport with the controller's own spacing, and its network. Kept, because every update needs it. */
function setupOf(plain: AirportConfig, nav: NavData | null, tuning: Tuning): Setup {
  const airport = tuned(plain, tuning);
  if (!nav) return { airport, network: { points: {}, byName: {} } };
  const known = setups.get(nav) ?? new Map<string, Setup>();
  setups.set(nav, known);
  const id = plain.icao + JSON.stringify(tuning);
  const setup = known.get(id) ?? { airport, network: buildNetwork(airport, nav) };
  known.set(id, setup);
  return setup;
}

export function useMetering(tracker: TrackerState, view: ArrivalsView, etas: Etas, plain: AirportConfig, reserved: Reserved[]): Metering {
  const contextOf = (settings: Settings, tuning: Tuning, now: number): ScheduleContext => ({ ...setupOf(plain, etas.nav, tuning), wake: wake as unknown as Wake, settings, now });

  const reduce = (state: State, action: Action): State => {
    switch (action.type) {
      case 'update': {
        const calm = smooth(state.smoothing, action.flights);
        // Once a change of direction is complete, the new landing is simply the landing.
        const [, next] = state.settings.landings;
        const over = next?.from && action.now > next.from + plain.flowChangeGapMin.value * 60;
        const settings = over ? { ...state.settings, landings: [{ ...next, from: null }] } : state.settings;
        // A release that was cancelled, changed or missed gives its landing time back.
        const holding = new Map(action.departures.map((d) => [d.of.id, d.of]));
        const flying = new Set(action.flights.map((f) => f.id));
        const gone = Object.entries(state.reserved).filter(([id, at]) => !flying.has(id) && holding.get(id)?.release !== at).map(([id]) => id);
        let before = release(state.schedule, gone);
        for (const { of } of action.departures) {
          if (!before.slots.some((s) => s.id === of.id)) before = setControl(before, of.id, { landAt: of.landAt, runway: of.runway });
        }
        const flights = [...calm.flights, ...action.departures.map((d) => d.flight)];
        const reserved = Object.fromEntries(action.departures.map((d) => [d.of.id, d.of.release]));
        return { ...state, settings, reserved, smoothing: calm.state, flights, schedule: schedule(before, flights, action, contextOf(settings, state.tuning, action.now)) };
      }
      case 'settings': {
        const { schedule: s, flights, log } = state;
        const { settings = state.settings, tuning = state.tuning } = action;
        return { ...state, settings, tuning, log: [{ at: s.at, text: action.text }, ...log], schedule: s.at ? schedule(s, flights, NONE, contextOf(settings, tuning, s.at)) : s };
      }
      case 'change': {
        const { schedule: s, flights, settings, tuning, log } = state;
        return { ...state, log: [{ at: s.at, text: action.change.text }, ...log], schedule: schedule(applied(s, action.change), flights, NONE, contextOf(settings, tuning, s.at)) };
      }
    }
  };
  const [state, dispatch] = useReducer(reduce, plain, start);
  const { settings, tuning } = state;
  const { airport, network } = setupOf(plain, etas.nav, tuning);

  const landingIds = settings.landings.map((l) => l.id).join(' ');
  const { nav, winds, byId } = etas;
  const now = tracker.publishedAt;
  const arriving = useMemo(() => {
    if (!nav) return null;
    const landings = landingIds.split(' ').flatMap((id) => airport.landings.filter((l) => l.id === id));
    return Object.values(tracker.tracks).flatMap((t) => {
      const eta = byId.get(t.report.id)?.prediction.crossings.at(-1)?.eta;
      if (t.report.plan?.arrival !== airport.icao || t.lostAt !== null || (eta !== undefined && eta > now + HORIZON_SEC)) return [];
      return [{ id: t.report.id, match: () => matchFlight(t, landings, { airport, network, nav, performance: PERFORMANCE, weather: winds, now }) }];
    });
  }, [tracker, nav, winds, byId, landingIds, airport, network, now]);

  const grounded = useCallback((d: Reserved): Arriving => {
    const landings = landingIds.split(' ').flatMap((id) => airport.landings.filter((l) => l.id === id));
    if (!nav) return { id: d.id, callsign: d.callsign, cwt: null, options: [], notes: ['Route data not loaded'] };
    // Past its release it can only leave from now on.
    return matchDeparture({ id: d.id, callsign: d.callsign }, d.plan, landings, { airport, network, nav, performance: PERFORMANCE, weather: winds, now: Math.max(d.release, now) });
  }, [airport, network, nav, winds, landingIds, now]);

  const airborne = view.withEta.map((a) => a.id).join(' ');
  const landed = view.onAirport.map((a) => a.id).join(' ');
  const lost = view.withoutEta.map((a) => a.id).join(' ');
  useEffect(() => {
    if (!arriving || !now) return;
    const flying = new Set(airborne.split(' '));
    dispatch({
      type: 'update', now, landed: new Set(landed.split(' ')), lost: new Set(lost.split(' ')),
      flights: arriving.filter((f) => flying.has(f.id)).map((f) => f.match()),
      departures: reserved.filter((d) => !flying.has(d.id)).map((of) => {
        const flight = grounded(of);
        return { of, flight: { ...flight, notes: [`On the ground. Release ${utcSeconds(of.release)}`, ...flight.notes] } };
      }),
    });
  }, [arriving, airborne, landed, lost, now, reserved, grounded]);

  useEffect(() => {
    if (!state.schedule.at) return;
    const { schedule: s, smoothing, log, reserved } = state;
    try {
      localStorage.setItem(key(airport), JSON.stringify({ version: 3, schedule: s, smoothing, reserved, settings: state.settings, tuning: state.tuning, log: log.slice(0, 50) }));
    } catch {
      // Full or blocked storage only means a reload starts again.
    }
  }, [state, airport]);

  const context = contextOf(settings, tuning, state.schedule.at);
  const result = useMemo(() => check(state.schedule, state.flights, contextOf(settings, tuning, state.schedule.at)), [state.schedule, state.flights, settings, network]); // eslint-disable-line react-hooks/exhaustive-deps
  const extraCostSec = useMemo(() => {
    if (settings.extraSec === 0 || state.flights.length === 0) return null;
    const mean = (extraSec: number): number => {
      const { slots } = schedule(emptySchedule(state.schedule.at), state.flights, NONE, contextOf({ ...settings, extraSec }, tuning, state.schedule.at));
      return slots.reduce((sum, s) => sum + landingDelayOf(s), 0) / Math.max(1, slots.length);
    };
    return Math.max(0, mean(settings.extraSec) - mean(0));
  }, [state.schedule.at, state.flights, settings, network]); // eslint-disable-line react-hooks/exhaustive-deps

  return useMemo(() => ({
    ...state,
    check: result,
    context,
    extraCostSec,
    preview: (change) => {
      const after = schedule(applied(state.schedule, change), state.flights, NONE, context);
      const old = new Set(result.schedule.map((p) => p.ids.join() + p.point));
      const texts = check(after, state.flights, context).schedule.filter((p) => !old.has(p.ids.join() + p.point)).map((p) => p.text);
      const wanted = change.kind === 'control' ? change.control.landAt : undefined;
      const got = change.kind === 'control' ? after.slots.find((s) => s.id === change.id)?.stops.at(-1)?.sta : undefined;
      if (wanted !== undefined && got !== undefined && got !== wanted) {
        texts.unshift(`${change.text.split(' ')[0]} cannot land at ${utcSeconds(wanted)}. The nearest it can reach is ${utcSeconds(got)}`);
      }
      const lostPlace = after.unscheduled.filter((u) => !state.schedule.unscheduled.some((x) => x.id === u.id));
      return [...texts, ...lostPlace.map((u) => `${u.callsign} would have no time: ${u.reason}`)];
    },
    apply: (change) => dispatch({ type: 'change', change }),
    setSettings: (next, text) => dispatch({ type: 'settings', settings: next, text }),
    setTuning: (next, text) => dispatch({ type: 'settings', tuning: next, text }),
  }), [state, result, extraCostSec, network]); // eslint-disable-line react-hooks/exhaustive-deps
}

export const logTime = (e: LogEntry): string => utc(e.at);
