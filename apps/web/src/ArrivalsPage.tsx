import { useState } from 'react';
import { arrivalsView, type AirportConfig, type Arrival } from '@tbfm/engine';
import { FlightTable, type Row } from './FlightTable.tsx';
import { MeterControls } from './MeterControls.tsx';
import { MeterTable } from './MeterTable.tsx';
import { Shell } from './Shell.tsx';
import { useNow, type FeedState } from './useFeed.ts';
import { HORIZON_SEC, logTime, type Kept } from './useMetering.ts';
import type { NavState } from './useNav.ts';

export function ArrivalsPage({ airport: AIRPORT, airports, feed, kept, nav, onChoose, tabs }: {
  airport: AirportConfig; airports: AirportConfig[]; feed: FeedState; kept: Kept; nav: NavState; onChoose: (icao: string) => void; tabs: React.ReactNode;
}) {
  const now = useNow();
  const { tracker, prefiles, rejected, error } = feed;
  const loaded = tracker.publishedAt > 0;
  const view = arrivalsView(tracker, prefiles, AIRPORT, now);
  const { etas, metering } = kept;
  const { schedule, check: result } = metering;
  const running = schedule.at > 0;
  const arrivals = new Map([...view.withEta, ...view.withoutEta, ...view.notDeparted].map((a) => [a.id, a]));
  const scheduled = new Set([...schedule.slots, ...schedule.unscheduled].map((s) => s.id));
  const later = view.withEta.filter((a) => !scheduled.has(a.id));
  const reasons = new Map(schedule.unscheduled.map((u) => [u.id, u.reason]));
  const unscheduled = view.withEta.filter((a) => reasons.has(a.id)).map((a) => ({ ...a, notes: [reasons.get(a.id) ?? '', ...a.notes] }));
  /** Frozen flights whose times no longer fit: only a controller may move them. */
  const stuck = [...new Set(result.schedule.flatMap((p) => p.ids))].flatMap((id) => schedule.slots.filter((s) => s.id === id && s.state === 'frozen'));
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = (list: Arrival[]): Row[] => list.map((a) => ({ ...a, model: etas.byId.get(a.id) }));
  const details = { now, openId, onOpen: setOpenId };

  return (
    <Shell
      feed={feed} nav={nav} now={now} tabs={tabs} effective={AIRPORT.navDataEffective}
      title={<><select aria-label="Airport" value={AIRPORT.icao} onChange={(e) => onChoose(e.target.value)}>{airports.map((a) => <option key={a.icao}>{a.icao}</option>)}</select> arrivals</>}
      subtitle={AIRPORT.name}
      status={[
        { name: 'Schedule', bad: result.schedule.length > 0, value: !running ? 'none yet' : result.schedule.length > 0 ? `${result.schedule.length} NOT VALID` : 'Valid' },
        { name: 'Live spacing', bad: result.live.length > 0, value: !running ? 'none yet' : result.live.length > 0 ? `${result.live.length} too close` : 'OK' },
      ]}
    >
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
    </Shell>
  );
}
