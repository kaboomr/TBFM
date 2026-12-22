import { useState } from 'react';
import { arrivalsView, JOIN, type AirportConfig, type Arrival } from '@tbfm/engine';
import { FlightTable, type Row } from './FlightTable.tsx';
import { utc, utcSeconds } from './format.ts';
import { MeterControls } from './MeterControls.tsx';
import { MeterTable } from './MeterTable.tsx';
import { useEtas } from './useEtas.ts';
import { useFeed, useNow, type FeedState } from './useFeed.ts';
import { HORIZON_SEC, logTime, useMetering } from './useMetering.ts';

/** Every file in config/airports becomes an airport here. */
const AIRPORTS = Object.values(import.meta.glob<AirportConfig>('../../../config/airports/*.json', { eager: true, import: 'default' }));
const CHOSEN = 'tbfm-airport';
const REPO = 'https://github.com/kaboomr/TBFM';
const STALE_SEC = 60; // Ours: about four missed updates.
const CLOCK_SLOW_SEC = 5;

export function App() {
  const feed = useFeed();
  const [icao, setIcao] = useState(() => {
    try {
      return localStorage.getItem(CHOSEN) ?? 'KDFW';
    } catch {
      return 'KDFW';
    }
  });
  const airport = AIRPORTS.find((a) => a.icao === icao) ?? AIRPORTS[0];
  const choose = (next: string): void => {
    setIcao(next);
    try {
      localStorage.setItem(CHOSEN, next);
    } catch {
      // Only means the choice is not remembered.
    }
  };
  // Each airport has its own schedule, so changing airport starts the page again.
  return airport ? <AirportPage key={airport.icao} airport={airport} feed={feed} onChoose={choose} /> : null;
}

function AirportPage({ airport: AIRPORT, feed, onChoose }: { airport: AirportConfig; feed: FeedState; onChoose: (icao: string) => void }) {
  const now = useNow();
  const { tracker, prefiles, rejected, error } = feed;
  const loaded = tracker.publishedAt > 0;
  const age = Math.round(now - tracker.publishedAt);
  const stale = loaded && age > STALE_SEC;
  const clockSlow = loaded && age < -CLOCK_SLOW_SEC;
  const view = arrivalsView(tracker, prefiles, AIRPORT, now);
  const etas = useEtas(tracker, AIRPORT);
  const metering = useMetering(tracker, view, etas, AIRPORT);
  const { schedule, check: result } = metering;
  const running = schedule.at > 0;
  const arrivals = new Map([...view.withEta, ...view.withoutEta].map((a) => [a.id, a]));
  const scheduled = new Set([...schedule.slots, ...schedule.unscheduled].map((s) => s.id));
  const later = view.withEta.filter((a) => !scheduled.has(a.id));
  const reasons = new Map(schedule.unscheduled.map((u) => [u.id, u.reason]));
  const unscheduled = view.withEta.filter((a) => reasons.has(a.id)).map((a) => ({ ...a, notes: [reasons.get(a.id) ?? '', ...a.notes] }));
  /** Frozen flights whose times no longer fit: only a controller may move them. */
  const stuck = [...new Set(result.schedule.flatMap((p) => p.ids))].flatMap((id) => schedule.slots.filter((s) => s.id === id && s.state === 'frozen'));
  const noWind = !etas.windLoading && etas.windRun === null;
  const oldWind = etas.windRun !== null && now - etas.windRun > JOIN.oldWindSec;
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = (list: Arrival[]): Row[] => list.map((a) => ({ ...a, model: etas.byId.get(a.id) }));
  const details = { now, openId, onOpen: setOpenId };

  return (
    <>
      <header>
        <div>
          <h1>
            <select aria-label="Airport" value={AIRPORT.icao} onChange={(e) => onChoose(e.target.value)}>
              {AIRPORTS.map((a) => <option key={a.icao}>{a.icao}</option>)}
            </select>{' '}
            arrivals
          </h1>
          <p>{AIRPORT.name}</p>
        </div>
        <dl>
          <div className={result.schedule.length > 0 ? 'bad' : ''}>
            <dt>Schedule</dt>
            <dd>{!running ? 'none yet' : result.schedule.length > 0 ? `${result.schedule.length} NOT VALID` : 'Valid'}</dd>
          </div>
          <div className={result.live.length > 0 ? 'bad' : ''}>
            <dt>Live spacing</dt>
            <dd>{!running ? 'none yet' : result.live.length > 0 ? `${result.live.length} too close` : 'OK'}</dd>
          </div>
          <div>
            <dt>UTC</dt>
            <dd>{utcSeconds(now)}</dd>
          </div>
          <div className={stale || error ? 'bad' : ''}>
            <dt>VATSIM data</dt>
            <dd>{!loaded ? 'none yet' : `${Math.max(0, age)} s old${stale ? ' - STALE' : ''}`}</dd>
          </div>
          <div className={noWind || oldWind ? 'bad' : ''}>
            <dt>Wind forecast</dt>
            <dd>{etas.windRun !== null ? `${utc(etas.windRun)}Z${oldWind ? ' - OLD' : ''}` : noWind ? 'NONE' : 'loading'}</dd>
          </div>
        </dl>
      </header>

      <main>
        <p className="banner">
          <b>Preview. Single controller only:</b> nothing here is shared, so another controller sees different times. ETAs
          follow the filed route with forecast winds. Their error has not been measured yet, so do not rely on these
          times for metering.
        </p>
        <div role="alert">
          {error && (
            <p className="banner bad">
              <b>Cannot read VATSIM data:</b> {error}. {loaded ? 'The list below is not live. ' : ''}Trying again.
            </p>
          )}
          {stale && !error && (
            <p className="banner bad">
              <b>The data is old.</b> VATSIM may have stopped updating, or this computer's clock may be fast.
            </p>
          )}
          {clockSlow && (
            <p className="banner bad">
              <b>This computer's clock is slow</b> by at least {-age} seconds, so the times to go are wrong.
            </p>
          )}
          {etas.navError && (
            <p className="banner bad">
              <b>Cannot load the route data,</b> so only the simple ETA is shown. Trying again.
            </p>
          )}
          {noWind && (
            <p className="banner bad">
              <b>No wind forecast.</b> ETAs assume the present groundspeed in cruise and still air elsewhere. Trying again.
            </p>
          )}
          {oldWind && (
            <p className="banner bad">
              <b>The wind forecast is old,</b> so ETAs may be off.
            </p>
          )}
        </div>

        <MeterControls airport={AIRPORT} metering={metering} now={now} />
        {running && (result.schedule.length > 0 || result.live.length > 0) && (
          <div className="banner bad">
            {result.schedule.length > 0 && (
              <>
                <b>The schedule breaks these rules:</b>
                <ul>{result.schedule.slice(0, 8).map((p) => <li key={p.text}>{p.text}</li>)}</ul>
                {result.schedule.length > 8 && <p>And {result.schedule.length - 8} more.</p>}
                {stuck.length > 0 && (
                  <p>
                    Frozen times never move on their own.{' '}
                    <button type="button" onClick={() => metering.apply({ kind: 'release', ids: stuck.map((s) => s.id), text: `New times for ${stuck.map((s) => s.callsign).join(', ')}` })}>
                      Give new times to {stuck.length === 1 ? stuck[0]?.callsign : `these ${stuck.length} flights`}
                    </button>
                  </p>
                )}
              </>
            )}
            {result.live.length > 0 && (
              <>
                <b>On present ETAs, these flights will be too close:</b>
                <ul>{result.live.slice(0, 8).map((p) => <li key={p.text}>{p.text}</li>)}</ul>
                {result.live.length > 8 && <p>And {result.live.length - 8} more.</p>}
              </>
            )}
          </div>
        )}

        {!loaded ? (
          !error && <p className="empty">Loading live traffic…</p>
        ) : (
          <>
            {view.withoutEta.length > 0 && (
              <FlightTable caption="No ETA: disconnected or stopped" flights={rows(view.withoutEta)} {...details} empty="" hide={['eta', 'togo', 'simple', 'flying']} initialSort="dist" />
            )}
            {view.unknownNearby.length > 0 && (
              <FlightTable caption="Nearby with no usable flight plan" flights={rows(view.unknownNearby)} {...details} empty="" hide={['eta', 'togo', 'simple', 'flying']} initialSort="dist" />
            )}
            {unscheduled.length > 0 && (
              <FlightTable caption="Not scheduled: find these a place by hand" flights={rows(unscheduled)} {...details} empty="" hide={['flying']} initialSort="eta" />
            )}
            {running && <MeterTable airport={AIRPORT} metering={metering} arrivals={arrivals} now={now} />}
            {(!running || later.length > 0) && (
              <FlightTable
                caption={running ? `Landing in more than ${HORIZON_SEC / 3600} hours: no times yet` : 'Inbound'}
                flights={rows(later)} {...details} empty={`No flights are inbound to ${AIRPORT.icao} right now.`} hide={['flying']} initialSort="eta"
              />
            )}
            <FlightTable caption="Not departed" flights={rows(view.notDeparted)} {...details} empty="None connected on the ground." hide={['eta', 'togo', 'simple', 'gs', 'alt']} initialSort="dist" />
            {metering.log.length > 0 && (
              <details className="log">
                <summary>Changes you made ({metering.log.length})</summary>
                <ul>{metering.log.map((e, i) => <li key={metering.log.length - i}>{logTime(e)} {e.text}</li>)}</ul>
              </details>
            )}
            <p className="summary">
              On the ground at {AIRPORT.icao}: {view.onAirport.length} ({view.onAirport.filter((a) => a.status === 'landed').length} landed
              since you opened this page). Filed but not connected: {view.prefiledCount}.
              {rejected > 0 && ` Unreadable records in the feed: ${rejected}.`}
            </p>
          </>
        )}
      </main>

      <footer>
        <p>
          <b>For flight simulation only.</b> Never use for real-world air traffic control or navigation. Unofficial. Not
          affiliated with or endorsed by the FAA or VATSIM.
        </p>
        <p>
          Traffic: VATSIM. Airports, routes and STAR limits: FAA NASR and CIFP, effective {AIRPORT.navDataEffective}. Winds:
          NOAA RAP. Wake spacing: FAA JO 7110.65BB para 5-5-4. Approach speeds: FAA aircraft database. Climb and cruise speeds are our own assumptions.{' '}
          <a href={REPO}>Source code and limitations</a>
        </p>
      </footer>
    </>
  );
}
