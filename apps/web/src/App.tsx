import { memo, useCallback, useEffect, useState } from 'react';
import { arrivalsView, type AirportConfig } from '@tbfm/engine';
import { ArrivalsPage } from './ArrivalsPage.tsx';
import { FlowsPage } from './FlowsPage.tsx';
import { useEtas } from './useEtas.ts';
import { useFeed, type FeedState } from './useFeed.ts';
import { useFlows, useFlowStore } from './useFlows.ts';
import { useMetering, type Kept, type Reserved } from './useMetering.ts';
import { useNav, type NavState } from './useNav.ts';

/** Every file in config/airports becomes an airport here. */
const AIRPORTS = Object.values(import.meta.glob<AirportConfig>('../../../config/airports/*.json', { eager: true, import: 'default' }));
const CHOSEN = 'tbfm-airport';
const NOBODY: Reserved[] = [];

const remember = (icao: string): void => {
  try {
    localStorage.setItem(CHOSEN, icao);
  } catch {
    // Only means the choice is not remembered.
  }
};
const remembered = (): string => {
  try {
    return localStorage.getItem(CHOSEN) ?? 'KDFW';
  } catch {
    return 'KDFW';
  }
};

/** Runs one airport's schedule and shows nothing. Every page reads the result, so they always agree. */
const Keeper = memo(function Keeper({ airport, feed, nav, reserved, onChange }: {
  airport: AirportConfig; feed: FeedState; nav: NavState; reserved: Reserved[]; onChange: (icao: string, kept: Kept) => void;
}) {
  const { tracker, prefiles } = feed;
  const view = arrivalsView(tracker, prefiles, airport, tracker.publishedAt);
  const etas = useEtas(tracker, airport, nav);
  const metering = useMetering(tracker, view, etas, airport, reserved);
  useEffect(() => onChange(airport.icao, { etas, metering }), [airport, etas, metering, onChange]);
  return null;
});

export function App() {
  const feed = useFeed();
  const [page, setPage] = useState<'arrivals' | 'flows'>(() => (location.hash === '#flows' ? 'flows' : 'arrivals'));
  const [icao, setIcao] = useState(remembered);
  /** Destinations of the flow being written, so that its routes load before it is switched on. */
  const [draft, setDraft] = useState<string[]>([]);
  const [kept, setKept] = useState<Record<string, Kept>>({});
  const keep = useCallback((id: string, k: Kept) => setKept((old) => ({ ...old, [id]: k })), []);
  const airport = AIRPORTS.find((a) => a.icao === icao) ?? AIRPORTS[0];

  const store = useFlowStore();
  const [{ rules, metered }] = store;
  const nav = useNav(feed.tracker, [...new Set([airport?.icao ?? '', ...metered, ...draft, ...rules.flatMap((r) => (r.active ? r.destinations : []))])].filter(Boolean));
  const flows = useFlows(store, feed.tracker, nav, kept, AIRPORTS);
  const running = AIRPORTS.filter((a) => a === airport || metered.includes(a.icao));

  useEffect(() => {
    const follow = (): void => setPage(location.hash === '#flows' ? 'flows' : 'arrivals');
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);

  const alerts = flows.plan?.departures.filter((d) => d.holds !== 'yes' || d.missedAt !== null).length ?? 0;
  const tabs = (
    <nav aria-label="Pages">
      <a href="#arrivals" aria-current={page === 'arrivals' ? 'page' : undefined}>Arrivals</a>
      <a href="#flows" aria-current={page === 'flows' ? 'page' : undefined}>Flows and releases{alerts > 0 && page !== 'flows' ? ` (${alerts} to look at)` : ''}</a>
    </nav>
  );
  const mine = airport && kept[airport.icao];

  return (
    <>
      {running.map((a) => <Keeper key={a.icao} airport={a} feed={feed} nav={nav} reserved={flows.reserved[a.icao] ?? NOBODY} onChange={keep} />)}
      {page === 'flows' ? (
        <FlowsPage feed={feed} nav={nav} flows={flows} airports={AIRPORTS} onDraft={setDraft} tabs={tabs} />
      ) : (
        airport && mine && (
          <ArrivalsPage key={airport.icao} airport={airport} airports={AIRPORTS} feed={feed} kept={mine} nav={nav} tabs={tabs} onChoose={(next) => { setIcao(next); remember(next); }} />
        )
      )}
    </>
  );
}
