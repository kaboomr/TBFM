import type { ReactNode } from 'react';
import { JOIN } from '@tbfm/engine';
import { utc, utcSeconds } from './format.ts';
import type { FeedState } from './useFeed.ts';
import type { NavState } from './useNav.ts';

const REPO = 'https://github.com/kaboomr/TBFM';
const STALE_SEC = 60; // Ours: about four missed updates.
const CLOCK_SLOW_SEC = 5;

export interface Status {
  name: string;
  value: string;
  bad: boolean;
}

/** What every page shows: the state of the data, and warnings that must never be hidden. */
export function Shell({ title, subtitle, status, feed, nav, now, effective, tabs, children }: {
  title: ReactNode; subtitle: string; status: Status[]; feed: FeedState; nav: NavState; now: number; effective: string; tabs: ReactNode; children: ReactNode;
}) {
  const { tracker, error } = feed;
  const loaded = tracker.publishedAt > 0;
  const age = Math.round(now - tracker.publishedAt);
  const stale = loaded && age > STALE_SEC;
  const clockSlow = loaded && age < -CLOCK_SLOW_SEC;
  const noWind = !nav.windLoading && nav.windRun === null;
  const oldWind = nav.windRun !== null && now - nav.windRun > JOIN.oldWindSec;
  const items: Status[] = [
    ...status,
    { name: 'UTC', bad: false, value: utcSeconds(now) },
    { name: 'VATSIM data', bad: stale || error !== null, value: !loaded ? 'none yet' : `${Math.max(0, age)} s old${stale ? ' - STALE' : ''}` },
    { name: 'Wind forecast', bad: noWind || oldWind, value: nav.windRun !== null ? `${utc(nav.windRun)}Z${oldWind ? ' - OLD' : ''}` : noWind ? 'NONE' : 'loading' },
  ];
  return (
    <>
      {tabs}
      <header>
        <div>
          <h1>{title}</h1>
          <p>{subtitle}</p>
        </div>
        <dl>
          {items.map((s) => (
            <div key={s.name} className={s.bad ? 'bad' : ''}>
              <dt>{s.name}</dt>
              <dd>{s.value}</dd>
            </div>
          ))}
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
          {nav.navError && (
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

        {children}
      </main>
      <footer>
        <p>
          <b>For flight simulation only.</b> Never use for real-world air traffic control or navigation. Unofficial. Not
          affiliated with or endorsed by the FAA or VATSIM.
        </p>
        <p>
          Traffic: VATSIM. Airports, routes, center boundaries and STAR limits: FAA NASR and CIFP, effective {effective}. Winds:
          NOAA RAP. Wake spacing: FAA JO 7110.65BB paras 3-9-6 and 5-5-4. Approach speeds: FAA aircraft database. Climb and cruise speeds are our own assumptions.{' '}
          <a href={REPO}>Source code and limitations</a>
        </p>
      </footer>
    </>
  );
}
