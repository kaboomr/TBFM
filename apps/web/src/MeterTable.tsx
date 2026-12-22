import { Fragment, useState, type ReactNode } from 'react';
import { delayOf, landingDelayOf, whyChain, type AirportConfig, type Arrival, type Slot, type SlotStop } from '@tbfm/engine';
import { coarse, delay, nextTime, utcSeconds } from './format.ts';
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
  openId: string | null;
  onOpen: (id: string | null) => void;
}

interface Line {
  s: Slot;
  order: number;
  type: string;
  fix: SlotStop | undefined;
  doubts: string[];
}

interface Column {
  key: string;
  label: string;
  numeric?: boolean;
  sort: (l: Line) => string | number;
  cell: (l: Line, to10: boolean) => ReactNode;
}

const landingOf = (s: Slot): number => s.stops.at(-1)?.sta ?? 0;
const statusOf = (s: Slot): string => (s.lostAt !== null ? 'Disconnected' : s.manual ? 'Set by you' : STATES[s.state]);
const COLUMNS: Column[] = [
  { key: 'order', label: '#', numeric: true, sort: (l) => l.order, cell: (l) => l.order },
  { key: 'callsign', label: 'Callsign', sort: (l) => l.s.callsign, cell: (l) => <b>{l.s.callsign}</b> },
  { key: 'type', label: 'Type', sort: (l) => l.type, cell: (l) => l.type || '–' },
  { key: 'fix', label: 'Meter fix', sort: (l) => l.s.meterFix ?? '~', cell: (l) => <>{l.s.meterFix ?? '–'}{l.s.star && <><br /><small>{l.s.star}</small></>}</> },
  { key: 'runway', label: 'Runway', sort: (l) => l.s.runway, cell: (l) => l.s.runway },
  { key: 'eta', label: 'ETA at fix', numeric: true, sort: (l) => l.fix?.eta ?? Infinity, cell: (l) => (l.fix ? utcSeconds(l.fix.eta) : '–') },
  { key: 'sta', label: 'STA at fix', numeric: true, sort: (l) => l.fix?.sta ?? Infinity, cell: (l, r) => (l.fix ? <b>{utcSeconds(coarse(l.fix.sta, r))}</b> : '–') },
  { key: 'delay', label: 'Delay to absorb', numeric: true, sort: (l) => delayOf(l.s), cell: (l, r) => delay(coarse(delayOf(l.s), r)) },
  { key: 'lands', label: 'STA at runway', numeric: true, sort: (l) => landingOf(l.s), cell: (l, r) => <b>{utcSeconds(coarse(landingOf(l.s), r))}</b> },
  { key: 'total', label: 'Total delay', numeric: true, sort: (l) => landingDelayOf(l.s), cell: (l, r) => delay(coarse(landingDelayOf(l.s), r)) },
  { key: 'confidence', label: 'Confidence', sort: (l) => -l.doubts.length, cell: (l) => (l.doubts.length > 0 ? 'Low' : 'Normal') },
  { key: 'status', label: 'Status', sort: (l) => statusOf(l.s), cell: (l) => statusOf(l.s) },
];

/** Every scheduled flight, in landing order unless sorted another way. */
export function MeterTable({ airport, metering, arrivals, now, openId, onOpen }: Props) {
  const [sort, setSort] = useState({ key: 'order', down: false });
  const [to10, setTo10] = useState(false);
  const { slots } = metering.schedule;
  const broken = new Set([...metering.check.schedule, ...metering.check.live].flatMap((p) => p.ids));
  const by = COLUMNS.find((c) => c.key === sort.key);
  const lines = slots.map((s, i): Line => ({
    s, order: i + 1, type: arrivals.get(s.id)?.aircraftType ?? '', fix: s.stops.find((x) => x.point === s.meterFix), doubts: metering.flights.find((f) => f.id === s.id)?.notes ?? [],
  }));
  if (by) {
    lines.sort((a, b) => {
      const [x, y] = [by.sort(a), by.sort(b)];
      const order = x < y ? -1 : x > y ? 1 : 0;
      return sort.down ? -order : order;
    });
  }
  return (
    <section>
      <div className="row head">
        <h2>Landing order <span className="count">{slots.length}</span></h2>
        <label className="check"><input type="checkbox" checked={to10} onChange={() => setTo10(!to10)} /><span>Show scheduled times to 10 seconds</span></label>
      </div>
      {slots.length === 0 ? (
        <p className="empty">No flights to schedule in the next 3 hours.</p>
      ) : (
        <div className="scroll" tabIndex={0} role="region" aria-label="Landing order">
          <table>
            <thead>
              <tr>
                {COLUMNS.map((c) => {
                  const active = c.key === sort.key;
                  return (
                    <th key={c.key} className={c.numeric ? 'num' : ''} aria-sort={active ? (sort.down ? 'descending' : 'ascending') : 'none'}>
                      <button type="button" onClick={() => setSort({ key: c.key, down: active && !sort.down })}>
                        {c.label}<span aria-hidden="true" className="arrow">{active ? (sort.down ? '▼' : '▲') : ''}</span>
                      </button>
                    </th>
                  );
                })}
                <th className="plainHead">Notes</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const { s } = l;
                const open = openId === s.id;
                return (
                  <Fragment key={s.id}>
                    <tr id={`slot-${s.id}`} className={`${broken.has(s.id) ? 'broken' : ''} ${open ? 'opened' : ''}`}>
                      {COLUMNS.map((c) => (
                        <td key={c.key} className={c.numeric ? 'num' : ''}>
                          {c.key === 'callsign' ? <button type="button" className="open" aria-expanded={open} onClick={() => onOpen(open ? null : s.id)}>{c.cell(l, to10)}</button> : c.cell(l, to10)}
                        </td>
                      ))}
                      <td className="notes">{[...s.warnings, ...earlyJoin(s), ...l.doubts].join('. ')}</td>
                    </tr>
                    {open && (
                      <tr className="details">
                        <td colSpan={COLUMNS.length + 1}>
                          <SlotDetails slot={s} before={slots[l.order - 2]} airport={airport} metering={metering} now={now} />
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
      <p className="hint">Low confidence means the route, type or wind is uncertain. Normal does not mean accurate: the ETA error has not been measured yet.</p>
    </section>
  );
}

/** "DAL1 waits for AAL2, which waits for SWA3, which is on its ETA." */
function Chain({ metering, id }: { metering: Metering; id: string }) {
  const chain = whyChain(metering.schedule, id);
  const last = chain.at(-1);
  if (!last || !chain[0]?.why) return null;
  return (
    <p>
      <b>Why this time:</b>{' '}
      {chain.filter((c) => c.why).map((c) => `${c.callsign} at ${c.point.replace('RWY', 'runway')}: ${c.why}${c.leader ? ` ${c.leader}` : ''}`).join('. Then ')}.
      {last.why === null ? ` ${last.callsign} is not waiting for anyone.` : ''}
    </p>
  );
}

export function SlotDetails({ slot, before, airport, metering, now }: { slot: Slot; before: Slot | undefined; airport: AirportConfig; metering: Metering; now: number }) {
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
      <Chain metering={metering} id={id} />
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
