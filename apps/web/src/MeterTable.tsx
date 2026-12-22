import { Fragment, useState } from 'react';
import { delayOf, landingDelayOf, type AirportConfig, type Arrival, type Slot } from '@tbfm/engine';
import { delay, nextTime, utcSeconds } from './format.ts';
import type { Change, Metering } from './useMetering.ts';

/** Delay needed before a join that comes before the meter fix. Smaller ones are left out of the notes. Ours. */
const EARLY_DELAY_SEC = 30;

/** Transitions can join well before the meter fix, so the time there matters first. */
function earlyJoin(s: Slot): string[] {
  const fix = s.stops.findIndex((x) => x.point === s.meterFix);
  const join = s.stops.slice(0, Math.max(0, fix)).find((x) => x.sta - x.eta >= EARLY_DELAY_SEC);
  return join ? [`Cross ${join.point} at ${utcSeconds(join.sta)}: lose ${delay(join.sta - join.eta)} before it`] : [];
}

const STATES = { planned: 'Planned', sequenceFrozen: 'Order frozen', frozen: 'Frozen' } as const;

interface Props {
  airport: AirportConfig;
  metering: Metering;
  arrivals: Map<string, Arrival>;
  now: number;
}

/** Every scheduled flight in landing order. */
export function MeterTable({ airport, metering, arrivals, now }: Props) {
  const [openId, setOpenId] = useState<string | null>(null);
  const { slots } = metering.schedule;
  const broken = new Set([...metering.check.schedule, ...metering.check.live].flatMap((p) => p.ids));
  return (
    <section>
      <h2>Landing order <span className="count">{slots.length}</span></h2>
      {slots.length === 0 ? (
        <p className="empty">No flights to schedule in the next 3 hours.</p>
      ) : (
        <div className="scroll" tabIndex={0} role="region" aria-label="Landing order">
          <table>
            <thead>
              <tr className="plain">
                <th className="num">#</th>
                <th>Callsign</th>
                <th>Type</th>
                <th>STAR</th>
                <th>Meter fix</th>
                <th className="num">Time at fix</th>
                <th className="num">Delay (m:ss)</th>
                <th>Runway</th>
                <th className="num">Landing</th>
                <th className="num">Total delay</th>
                <th>State</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {slots.map((s, i) => {
                const a = arrivals.get(s.id);
                const fix = s.stops.find((x) => x.point === s.meterFix);
                const notes = [...s.warnings, ...earlyJoin(s), ...(metering.flights.find((f) => f.id === s.id)?.notes ?? [])];
                return (
                  <Fragment key={s.id}>
                    <tr className={broken.has(s.id) ? 'broken' : ''}>
                      <td className="num">{i + 1}</td>
                      <td>
                        <button type="button" className="open" aria-expanded={openId === s.id} onClick={() => setOpenId(openId === s.id ? null : s.id)}>
                          <b>{s.callsign}</b>
                        </button>
                      </td>
                      <td>{a?.aircraftType || '–'}</td>
                      <td>{s.star ?? '–'}</td>
                      <td>{s.meterFix ?? '–'}</td>
                      <td className="num">{fix ? <b>{utcSeconds(fix.sta)}</b> : '–'}</td>
                      <td className="num">{delay(delayOf(s))}</td>
                      <td>{s.runway}</td>
                      <td className="num"><b>{utcSeconds(s.stops.at(-1)?.sta ?? 0)}</b></td>
                      <td className="num">{delay(landingDelayOf(s))}</td>
                      <td>{s.manual ? 'Set by you' : STATES[s.state]}</td>
                      <td className="notes">{notes.join('. ')}</td>
                    </tr>
                    {openId === s.id && (
                      <tr className="details">
                        <td colSpan={12}>
                          <SlotDetails slot={s} before={slots[i - 1]} airport={airport} metering={metering} now={now} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function SlotDetails({ slot, before, airport, metering, now }: { slot: Slot; before: Slot | undefined; airport: AirportConfig; metering: Metering; now: number }) {
  const [waiting, setWaiting] = useState<{ change: Change; problems: string[] } | null>(null);
  const [land, setLand] = useState('');
  const callsign = (id: string | null): string =>
    metering.schedule.slots.find((s) => s.id === id)?.callsign ?? metering.schedule.passed.find((p) => p.id === id)?.callsign ?? '';
  const control = metering.schedule.controls[slot.id];
  const runways = metering.settings.landings.flatMap((l) => airport.landings.find((c) => c.id === l.id)?.runways ?? []);

  /** A change that breaks a rule is only made after the controller has seen what it breaks. */
  const ask = (change: Change): void => {
    const problems = metering.preview(change);
    if (problems.length === 0) {
      metering.apply(change);
      setWaiting(null);
    } else setWaiting({ change, problems });
  };
  const { callsign: me, id } = slot;

  return (
    <>
      <table aria-label={`Times for ${me}`}>
        <thead>
          <tr>
            <th>Place</th>
            <th className="num">Scheduled</th>
            <th className="num">ETA</th>
            <th className="num">Delay</th>
            <th>Why not earlier</th>
          </tr>
        </thead>
        <tbody>
          {slot.stops.map((s) => (
            <tr key={s.point}>
              <td>{s.point.replace('RWY', 'Runway')}</td>
              <td className="num"><b>{utcSeconds(s.sta)}</b></td>
              <td className="num">{utcSeconds(s.eta)}</td>
              <td className="num">{delay(s.sta - s.eta)}</td>
              <td>{s.why ? `${s.why}${s.whyId ? ` ${callsign(s.whyId)}` : ''}` : s.sta - s.eta >= 10 ? 'Delay taken here for a later place, or carried from an earlier one' : 'On its ETA'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row">
        <button type="button" onClick={() => ask({ kind: 'release', ids: [id], text: `${me} given a new time` })}>Find a new time</button>
        {before && (
          <button type="button" onClick={() => ask({ kind: 'swap', first: id, second: before.id, text: `${me} moved ahead of ${before.callsign}` })}>
            Move ahead of {before.callsign}
          </button>
        )}
        <button
          type="button" aria-pressed={control?.priority ?? false}
          onClick={() => ask({ kind: 'control', id, callsign: me, control: { priority: !control?.priority }, text: `${me} priority ${control?.priority ? 'off' : 'on'}` })}
        >
          {control?.priority ? 'Remove priority' : 'Give priority'}
        </button>
        <label>
          Runway
          <select value={control?.runway ?? ''} onChange={(e) => ask({ kind: 'control', id, callsign: me, control: { runway: e.target.value }, text: `${me} on ${e.target.value || 'any runway'}` })}>
            <option value="">Any</option>
            {[...new Set(runways)].map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </label>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            const landAt = nextTime(land, now);
            if (landAt !== null) ask({ kind: 'control', id, callsign: me, control: { landAt, runway: slot.runway }, text: `${me} set to land at ${land}` });
          }}
        >
          <label>
            Land at (UTC, HHMMSS)
            <input required inputMode="numeric" pattern="([01]\d|2[0-3])[0-5]\d([0-5]\d)?" value={land} onChange={(e) => setLand(e.target.value)} />
          </label>
          <button type="submit">Set</button>
        </form>
      </div>
      {waiting && (
        <div className="banner bad" role="alert">
          <b>Before you do this:</b>
          <ul>{waiting.problems.map((p) => <li key={p}>{p}</li>)}</ul>
          <div className="row">
            <button type="button" onClick={() => { metering.apply(waiting.change); setWaiting(null); }}>Do it anyway</button>
            <button type="button" onClick={() => setWaiting(null)}>Cancel</button>
          </div>
        </div>
      )}
    </>
  );
}
