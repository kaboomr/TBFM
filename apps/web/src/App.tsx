import { useState } from 'react';
import { arrivalsView, JOIN, type AirportConfig, type Arrival } from '@tbfm/engine';
import kdfw from '../../../config/airports/KDFW.json';
import { FlightTable, type Row } from './FlightTable.tsx';
import { utc, utcSeconds } from './format.ts';
import { useEtas } from './useEtas.ts';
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
  const etas = useEtas(tracker, AIRPORT);
  const noWind = !etas.windLoading && etas.windRun === null;
  const oldWind = etas.windRun !== null && now - etas.windRun > JOIN.oldWindSec;
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = (list: Arrival[]): Row[] => list.map((a) => ({ ...a, model: etas.byId.get(a.id) }));
  const details = { now, openId, onOpen: setOpenId };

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
          <div className={noWind || oldWind ? 'bad' : ''}>
            <dt>Wind forecast</dt>
            <dd>{etas.windRun !== null ? `${utc(etas.windRun)}Z${oldWind ? ' - OLD' : ''}` : noWind ? 'NONE' : 'loading'}</dd>
          </div>
        </dl>
      </header>

      <main>
        <p className="banner">
          <b>Preview. Do not meter with these times.</b> The ETA follows the filed route with forecast winds. The simple
          ETA is straight-line distance divided by current groundspeed, for comparison. The error of neither has been
          measured yet. Single controller only: nothing here is shared.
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
            <FlightTable caption="Inbound" flights={rows(view.withEta)} {...details} empty={`No flights are inbound to ${AIRPORT.icao} right now.`} hide={['flying']} initialSort="eta" />
            <FlightTable caption="Not departed" flights={rows(view.notDeparted)} {...details} empty="None connected on the ground." hide={['eta', 'togo', 'simple', 'gs', 'alt']} initialSort="dist" />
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
          NOAA RAP. Approach speeds: FAA aircraft database. Climb and cruise speeds are our own assumptions.{' '}
          <a href={REPO}>Source code and limitations</a>
        </p>
      </footer>
    </>
  );
}
