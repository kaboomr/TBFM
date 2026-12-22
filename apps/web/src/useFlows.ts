import { useCallback, useEffect, useMemo, useReducer } from 'react';
import {
  airborneTime, cancelRelease, checkFlows, choiceKey, directionsKnown, emptyFlowState, fitsFor, flowFlights, issue, lineUp, planReleases, renamed, ruleProblems, runwaysInUse, setRelease, stopAndGo, trackReleases, tryMove,
  type AirportConfig, type DepartureRow, type Fit, type FlowChoice, type FlowContext, type FlowFlight, type FlowPlan, type FlowProblem, type FlowRule, type FlowState, type FlowTraffic, type InUse, type Issued, type MoveTrial, type ReleaseControl, type Route, type StopAndGo, type TrackerState, type Unclear, type Wake, type Window,
} from '@tbfm/engine';
import defaults from '../../../config/flows/defaults.json';
import wake from '../../../config/wake.json';
import { utcSeconds } from './format.ts';
import { PERFORMANCE } from './useEtas.ts';
import type { Kept, LogEntry, Reserved } from './useMetering.ts';
import type { NavState } from './useNav.ts';

/** Saved flows for each center: one file in config/flows for each, named after it. */
const FILES = import.meta.glob<{ rules: Partial<FlowRule>[] }>('../../../config/flows/Z*.json', { eager: true, import: 'default' });

/** A flow, and the center whose list it is kept in. */
export interface Preset extends FlowRule {
  owner: string;
}

/** No cushion: spacing is planned as if everyone takes off exactly on time. Early and late takeoffs are for the controller. */
export const EXACT: Window = { earlySec: defaults.windowSec.value, lateSec: defaults.windowSec.value };
/** Every departure airport at once, on the ladder. */
export const ALL = 'ALL';
/** An issued release is flagged once it is short by more than this. */
export const ALERT_SEC = defaults.alertSec.value;
const KEY = 'tbfm-flows';
/** Releases saved longer ago than this are thrown away. Rules and settings are kept. Ours, as for arrivals. */
const KEEP_SEC = 5 * 60;

export const blankRule = (id: string, owner = 'ZTL'): Preset => ({
  id, owner, name: '', active: false, destinations: [], centers: [owner], centerUse: 'either', place: { kind: 'fix', fix: '' }, miles: 20, streams: 'one', bandsFt: [],
  departures: [], lowestFt: null, highestFt: null, types: [], from: null, to: null, extraSec: defaults.extraSec.value, pastNm: defaults.pastNm.value, assumeNm: defaults.assumeNm.value,
  exempt: [], reason: '', requestedBy: '', providedBy: '',
});

interface Saved {
  rules: Preset[];
  /** The center whose flows are listed. */
  center: string;
  taxiMin: Record<string, number>;
  /** Departure runways a controller has set, by airport. Anywhere else they are worked out. */
  departing: Record<string, string[]>;
  /** Airports whose arrival metering a flow must also meet. */
  metered: string[];
  flow: FlowState;
  /** Unclear flights a controller has included or excluded. */
  choices: Record<string, FlowChoice>;
  /** Landing times held for issued releases. */
  landings: Record<string, { at: number; runway: string; release: number }>;
  log: LogEntry[];
}

interface State extends Saved {
  at: number;
}

type Action =
  | { type: 'update'; flights: FlowFlight[]; now: number }
  | { type: 'set'; change: Partial<Pick<Saved, 'rules' | 'taxiMin' | 'metered' | 'center' | 'departing'>>; text: string }
  | { type: 'choose'; key: string; choice: FlowChoice | null; text: string }
  | { type: 'flow'; flow: FlowState; text: string; landing?: { id: string; at: number; runway: string; release: number } };

function start(): State {
  const fresh: State = {
    at: 0, taxiMin: { default: defaults.taxiMin.value }, departing: {}, metered: [], choices: {}, flow: emptyFlowState(), landings: {}, log: [], center: 'ZTL',
    rules: Object.entries(FILES).flatMap(([path, file]) => {
      const owner = /(Z[A-Z]{2})\.json$/.exec(path)?.[1] ?? 'ZTL';
      return file.rules.map((r, i) => ({ ...blankRule(owner === 'ZTL' ? `example-${i + 1}` : `example-${owner}-${i + 1}`, owner), ...r }));
    }),
  };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as (Saved & { version: number; at: number }) | null;
    if (saved?.version !== 1) return fresh;
    const recent = Date.now() / 1000 - saved.at < KEEP_SEC;
    // Older versions kept a release window and extra seconds.
    const flow = { ...saved.flow, issued: Object.fromEntries(Object.entries(saved.flow.issued).map(([id, r]) => [id, { ...r, ...EXACT }])) };
    return { ...fresh, rules: saved.rules.map((r) => renamed({ ...blankRule(r.id), ...r, extraSec: defaults.extraSec.value })), center: saved.center ?? 'ZTL', taxiMin: saved.taxiMin, metered: saved.metered, ...(recent && { departing: saved.departing ?? {}, flow, choices: saved.choices ?? {}, landings: saved.landings, log: saved.log }) };
  } catch {
    return fresh;
  }
}

function reduce(state: State, action: Action): State {
  switch (action.type) {
    case 'update': {
      const next = trackReleases(state.flow, action.flights, action.now);
      // Keep the old one if nothing changed, or the whole plan is worked out twice at every update.
      const flow = JSON.stringify(next) === JSON.stringify(state.flow) ? state.flow : next;
      const lost = Object.keys(state.flow.missed).length < Object.keys(flow.missed).length
        ? action.flights.filter((f) => flow.missed[f.id] !== undefined && state.flow.missed[f.id] === undefined).map((f) => ({ at: action.now, text: `${f.callsign} missed its release. The slot is free` }))
        : [];
      return { ...state, at: action.now, flow, log: [...lost, ...state.log] };
    }
    case 'set': return { ...state, ...action.change, log: [{ at: state.at, text: action.text }, ...state.log] };
    case 'choose': {
      const others = Object.fromEntries(Object.entries(state.choices).filter(([k]) => k !== action.key));
      return { ...state, choices: action.choice ? { ...others, [action.key]: action.choice } : others, log: [{ at: state.at, text: action.text }, ...state.log] };
    }
    case 'flow': {
      const { landing } = action;
      return { ...state, flow: action.flow, log: [{ at: state.at, text: action.text }, ...state.log], landings: landing ? { ...state.landings, [landing.id]: landing } : state.landings };
    }
  }
}

/** A release as it was given. */
export interface Given {
  issued: Issued;
  landing: Saved['landings'][string] | undefined;
}

export interface Flows extends Saved {
  plan: FlowPlan | null;
  /** The same with a planned time for everyone who is not ready yet. For showing only. */
  line: FlowPlan | null;
  unclear: Unclear[];
  /** Every flight a flow covers, with its path, for the map. */
  flights: FlowFlight[];
  /** False just after the page opens, until flights have been seen twice. No times are given before that. */
  settled: boolean;
  problems: FlowProblem[];
  /** Flights a rule would cover, before it is switched on. */
  preview: (rule: FlowRule) => { traffic: FlowTraffic; problems: string[] } | null;
  setRules: (rules: Preset[], text: string) => void;
  setCenter: (center: string) => void;
  setTaxi: (taxiMin: Record<string, number>, text: string) => void;
  /** The runways an airport departs from now, and how we know. */
  inUse: Record<string, InUse | null>;
  /** Null goes back to working it out. */
  setDeparting: (icao: string, runways: string[] | null, text: string) => void;
  setMetered: (metered: string[], text: string) => void;
  /** Count an unclear flight, leave it out, or (null) go back to the usual treatment. */
  choose: (flight: Unclear, choice: FlowChoice | null) => void;
  control: (row: { id: string; callsign: string }, change: { [K in keyof ReleaseControl]?: ReleaseControl[K] | undefined }, text: string) => void;
  /** What giving a departure a wheels-up time would do. Changes nothing. */
  tryMove: (id: string, wheelsUp: number) => MoveTrial | null;
  /** Only flights in the air and released ones. */
  ladder: FlowPlan | null;
  /** Every wheels-up time a flight could be given. */
  fitFor: (id: string) => Fit | null;
  /** When to stop and resume departures from one airport, and who goes in each gap. */
  stopAndGo: (rule: string, airport: string) => StopAndGo | null;
  give: (row: DepartureRow, at: number) => void;
  cancel: (row: DepartureRow) => void;
  /** Undo a move: the release exactly as it was, with any landing time it held. */
  putBack: (id: string, was: Given) => void;
  /** Find a time over the place for an airborne flight. False if there is none. */
  giveAirborne: (row: { id: string; callsign: string }, rule: string) => boolean;
  /** Issued releases to one airport that also hold a landing time. */
  reserved: Record<string, Reserved[]>;
}

export type FlowStore = [State, (action: Action) => void];
export const useFlowStore = (): FlowStore => useReducer(reduce, undefined, start);

/** Flow rules and releases. Runs whichever page is open, so that a release is never left unwatched. */
export function useFlows([state, dispatch]: FlowStore, tracker: TrackerState, { nav, winds }: NavState, kept: Record<string, Kept>, airports: AirportConfig[]): Flows {
  const { rules, flow, taxiMin, metered, landings, choices, departing } = state;
  const now = tracker.publishedAt;
  const settled = useMemo(() => directionsKnown(tracker), [tracker]);
  const ready = nav !== null && now > 0 && settled;
  const routes = useMemo(() => ({ nav, cache: new Map<string, Route>() }), [nav]);

  /** What the flight predictions need from the arrival side. Not the schedule, which changes more often. */
  const landingSetup = metered.map((icao) => {
    const m = kept[icao]?.metering;
    return m ? `${icao} ${m.settings.landings.map((l) => l.id).join(',')} ${Object.keys(m.context.network.points).length}` : '';
  }).join(';');
  const arrivalInputs = useMemo(() => {
    if (!nav) return {};
    return Object.fromEntries(metered.flatMap((icao) => {
      const airport = airports.find((a) => a.icao === icao);
      const m = kept[icao]?.metering;
      if (!airport || !m || m.schedule.at === 0 || !Object.hasOwn(nav.procedures, icao)) return [];
      const active = m.settings.landings.flatMap((l) => airport.landings.filter((x) => x.id === l.id));
      return [[icao, { landings: active, match: { airport, network: m.context.network, nav, performance: PERFORMANCE, weather: winds, now } }]];
    }));
  }, [nav, winds, now, metered, landingSetup, airports]); // eslint-disable-line react-hooks/exhaustive-deps

  const inUse = useMemo((): Record<string, InUse | null> => {
    if (!nav || !now) return {};
    const from = new Set(Object.values(tracker.tracks).map((t) => t.report.plan?.departure ?? ''));
    return Object.fromEntries([...from].map((a) => [a, runwaysInUse(a, nav, tracker, departing[a], winds.at, now)]));
  }, [nav, now, tracker, winds, departing]);
  const ownRunways = JSON.stringify(Object.entries(flow.controls).flatMap(([id, c]) => (c.runway ? [[id, c.runway]] : [])));
  const issuedIds = Object.keys(flow.issued).sort().join(' ');
  const trafficFor = useCallback((use: FlowRule[], keep: Set<string>): FlowTraffic | null => {
    if (!nav || !now) return null;
    // Without its procedures a route would be read wrongly.
    const loaded = use.filter((r) => ruleProblems(r, nav).length === 0 && r.destinations.every((d) => Object.hasOwn(nav.procedures, d) || !d.startsWith('K')));
    return flowFlights({
      departing: inUse, runways: Object.fromEntries(JSON.parse(ownRunways) as [string, string][]), tracker, rules: loaded, nav, performance: PERFORMANCE, weather: winds, taxiMin, arrivals: arrivalInputs, keep, choices, routes: routes.cache, now,
    });
  }, [nav, now, tracker, winds, taxiMin, arrivalInputs, routes, choices, inUse, ownRunways]);
  const active = useMemo(() => rules.filter((r) => r.active), [rules]);
  const traffic = useMemo(() => trafficFor(active, new Set(issuedIds.split(' ').filter(Boolean))), [trafficFor, active, issuedIds]);

  useEffect(() => {
    if (traffic) dispatch({ type: 'update', flights: traffic.flights, now });
  }, [traffic, now, dispatch]);

  const context = useMemo((): FlowContext => ({
    rules: active, wake: wake as unknown as Wake, window: EXACT, alertSec: ALERT_SEC, taxiMin, now,
    arrivals: Object.fromEntries(metered.flatMap((icao) => {
      const m = kept[icao]?.metering;
      return m && m.schedule.at > 0 ? [[icao, { schedule: m.schedule, context: m.context }]] : [];
    })),
  }), [active, taxiMin, now, metered, kept]);
  const plan = useMemo(() => (ready && traffic ? planReleases(flow, traffic.flights, context) : null), [ready, traffic, flow, context]);
  const problems = useMemo(() => (plan && traffic ? checkFlows(plan, flow, traffic.flights, context) : []), [plan, traffic, flow, context]);

  const line = useMemo(() => (plan && traffic && plan.departures.some((d) => d.stage === 'notReady') ? lineUp(flow, traffic.flights, context) : plan), [plan, traffic, flow, context]);
  const ladder = useMemo(() => (plan && traffic ? planReleases(flow, traffic.flights.filter((f) => f.airborne || flow.issued[f.id]), context) : null), [plan, traffic, flow, context]);
  const fit = useCallback((id: string) => (ready && traffic ? (fitsFor(flow, traffic.flights, context, id, [EXACT])[0] ?? null) : null), [ready, traffic, flow, context]);
  const move = useCallback((id: string, wheelsUp: number) => (ready && traffic ? tryMove(flow, traffic.flights, context, id, wheelsUp, true) : null), [ready, traffic, flow, context]);
  const stops = useCallback((rule: string, airport: string) => (line && traffic ? stopAndGo(flow, traffic.flights, context, rule, airport, line) : null), [line, traffic, flow, context]);

  useEffect(() => {
    try {
      const { at, log, ...rest } = state;
      localStorage.setItem(KEY, JSON.stringify({ version: 1, at, ...rest, log: log.slice(0, 50) }));
    } catch {
      // Full or blocked storage only means a reload starts again.
    }
  }, [state]);

  const reserved = useMemo(() => {
    const out: Record<string, Reserved[]> = {};
    for (const [id, r] of Object.entries(flow.issued)) {
      const landing = landings[id];
      const plan = tracker.tracks[id]?.report.plan;
      if (!landing || landing.release !== r.at || !plan || r.tookOffAt !== undefined) continue;
      (out[plan.arrival] ??= []).push({ id, callsign: r.callsign, plan, release: r.at, landAt: landing.at, runway: landing.runway });
    }
    return out;
  }, [flow.issued, landings, tracker]);

  return {
    ...state, plan, line, problems, settled, reserved, unclear: traffic?.unclear ?? [], flights: traffic?.flights ?? [],
    preview: (rule) => {
      if (!nav) return null;
      const wrong = ruleProblems(rule, nav);
      const found = wrong.length === 0 ? trafficFor([{ ...rule, active: true }], new Set()) : null;
      return { traffic: found ?? { flights: [], unclear: [] }, problems: wrong };
    },
    setRules: (next, text) => dispatch({ type: 'set', change: { rules: next }, text }),
    setCenter: (next) => dispatch({ type: 'set', change: { center: next }, text: `Showing the flows of ${next}` }),
    tryMove: move, stopAndGo: stops, ladder, fitFor: fit,
    setTaxi: (next, text) => dispatch({ type: 'set', change: { taxiMin: next }, text }),
    inUse,
    setDeparting: (icao, runways, text) => dispatch({ type: 'set', change: { departing: { ...Object.fromEntries(Object.entries(departing).filter(([a]) => a !== icao)), ...(runways && { [icao]: runways }) } }, text }),
    setMetered: (next, text) => dispatch({ type: 'set', change: { metered: next }, text }),
    choose: (u, choice) => {
      const flow = rules.find((r) => r.id === u.rule)?.name ?? '';
      dispatch({ type: 'choose', key: choiceKey(u.rule, u.id), choice, text: `${u.callsign} ${choice === 'include' ? 'included in' : choice === 'exclude' ? 'left out of' : 'no longer decided for'} ${flow}` });
    },
    control: (row, change, text) => dispatch({ type: 'flow', flow: setRelease(flow, row.id, change), text: `${row.callsign} ${text}` }),
    give: (row, at) => {
      const held = at === row.offer ? row.offerLanding : row.landing;
      const landing = held ? { landing: { id: row.id, release: at, ...held } } : {};
      dispatch({ type: 'flow', flow: issue(cancelRelease(flow, row.id), row, at, EXACT, now), text: `${row.callsign} released at ${utcSeconds(at)}`, ...landing });
    },
    cancel: (row) => dispatch({ type: 'flow', flow: cancelRelease(flow, row.id), text: `${row.callsign} release cancelled` }),
    putBack: (id, { issued, landing }) => dispatch({
      type: 'flow', flow: { ...flow, issued: { ...flow.issued, [id]: issued } }, text: `${issued.callsign} put back to its release at ${utcSeconds(issued.at)}`, ...(landing && { landing: { id, ...landing } }),
    }),
    giveAirborne: (row, rule) => {
      const at = traffic && airborneTime(flow, traffic.flights, context, row.id, rule);
      if (!at) return false;
      dispatch({ type: 'flow', flow: setRelease(flow, row.id, { sta: { rule, at } }), text: `${row.callsign} given ${utcSeconds(at)} over the place` });
      return true;
    },
  };
}
