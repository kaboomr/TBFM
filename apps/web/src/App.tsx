import { arrivalsView, type AirportConfig } from '@tbfm/engine';
import kdfw from '../../../config/airports/KDFW.json';
import { FlightTable } from './FlightTable.tsx';
import { utcSeconds } from './format.ts';
import { useFeed, useNow } from './useFeed.ts';

const AIRPORT = kdfw as AirportConfig;
const REPO = 'https://github.com/kaboomr/TBFM';
const STALE_SEC = 60; // Ours: about four missed updates.
const CLOCK_SLOW_SEC = 5;

export function App() {
  const now = useNow();
  const { tracker, prefiles, rejected, error } = useFeed();
  const loaded = tracker.publishedAt > 0;
  const age = Math.round(now - tracker.publishedAt);
  const stale = loaded && age > STALE_SEC;
  const clockSlow = loaded && age < -CLOCK_SLOW_SEC;
  const view = arrivalsView(tracker, prefiles, AIRPORT, now);

  return (
    <>
      <header>
        <div>
          <h1>{AIRPORT.icao} arrivals</h1>
          <p>{AIRPORT.name}</p>
        </div>
        <dl>
          <div>
            <dt>UTC</dt>
            <dd>{utcSeconds(now)}</dd>
          </div>
          <div className={stale || error ? 'bad' : ''}>
            <dt>VATSIM data</dt>
            <dd>{!loaded ? 'none yet' : `${Math.max(0, age)} s old${stale ? ' - STALE' : ''}`}</dd>
          </div>
        </dl>
      </header>

      <main>
        <p className="banner">
          <b>Preview. Do not meter with these times.</b> The simple ETA is straight-line distance divided by current
          groundspeed. It ignores the route, wind and speed changes, and its error has not been measured yet. Single
          controller only: nothing here is shared.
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
        </div>

        {!loaded ? (
          !error && <p className="empty">Loading live traffic…</p>
        ) : (
          <>
            {view.withoutEta.length > 0 && (
              <FlightTable caption="No ETA: disconnected or stopped" flights={view.withoutEta} now={now} empty="" hide={['eta', 'togo']} initialSort="dist" />
            )}
            {view.unknownNearby.length > 0 && (
              <FlightTable caption="Nearby with no usable flight plan" flights={view.unknownNearby} now={now} empty="" hide={['eta', 'togo']} initialSort="dist" />
            )}
            <FlightTable caption="Inbound" flights={view.withEta} now={now} empty={`No flights are inbound to ${AIRPORT.icao} right now.`} initialSort="eta" />
            <FlightTable caption="Not departed" flights={view.notDeparted} now={now} empty="None connected on the ground." hide={['eta', 'togo', 'gs', 'alt']} initialSort="dist" />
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
          Traffic: VATSIM. Airport position: FAA NASR, effective {AIRPORT.navDataEffective}.{' '}
          <a href={REPO}>Source code and limitations</a>
        </p>
      </footer>
    </>
  );
}
