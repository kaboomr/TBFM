import { useState, type ReactNode } from 'react';
import type { Arrival } from '@tbfm/engine';
import { thousands, timeToGo, utc } from './format.ts';

interface Column {
  key: string;
  label: string;
  numeric?: boolean;
  sort: (a: Arrival) => string | number;
  cell: (a: Arrival, now: number) => ReactNode;
}

const ARROWS = { climbing: '↑', descending: '↓', level: '', unknown: '' } as const;

const COLUMNS: Column[] = [
  { key: 'callsign', label: 'Callsign', sort: (a) => a.callsign, cell: (a) => <b>{a.callsign}</b> },
  { key: 'type', label: 'Type', sort: (a) => a.aircraftType, cell: (a) => a.aircraftType || '–' },
  { key: 'from', label: 'From', sort: (a) => a.departure, cell: (a) => a.departure || '–' },
  {
    key: 'eta', label: 'Simple ETA', numeric: true, sort: (a) => a.eta ?? Infinity,
    cell: (a) => (a.eta === null ? '–' : <b>{utc(a.eta)}</b>),
  },
  {
    key: 'togo', label: 'To go (h:mm)', numeric: true, sort: (a) => a.eta ?? Infinity,
    cell: (a, now) => (a.eta === null ? '–' : timeToGo(a.eta - now)),
  },
  { key: 'dist', label: 'Distance (nm)', numeric: true, sort: (a) => a.distanceNm, cell: (a) => thousands(a.distanceNm) },
  {
    key: 'alt', label: 'Altitude (ft)', numeric: true, sort: (a) => a.altitudeFt,
    cell: (a) => (
      <>
        {ARROWS[a.phase] && <span title={a.phase} aria-label={a.phase} role="img">{ARROWS[a.phase]} </span>}
        {thousands(a.altitudeFt)}
      </>
    ),
  },
  { key: 'gs', label: 'Groundspeed (kt)', numeric: true, sort: (a) => a.groundspeedKt, cell: (a) => thousands(a.groundspeedKt) },
  {
    key: 'age', label: 'Position age (s)', numeric: true, sort: (a) => a.positionAgeSec,
    cell: (a) => thousands(a.positionAgeSec),
  },
  { key: 'notes', label: 'Notes', sort: (a) => a.notes.join(), cell: (a) => a.notes.join('. ') },
];

interface Props {
  caption: string;
  flights: Arrival[];
  now: number;
  empty: string;
  /** Column keys to leave out where they would always be blank. */
  hide?: string[];
  initialSort: string;
}

export function FlightTable({ caption, flights, now, empty, hide = [], initialSort }: Props) {
  const [sort, setSort] = useState({ key: initialSort, down: false });
  const columns = COLUMNS.filter((c) => !hide.includes(c.key));
  const by = columns.find((c) => c.key === sort.key);

  // The list arrives in a fixed order and sorting is stable, so equal rows never swap.
  const rows = [...flights];
  if (by) {
    rows.sort((a, b) => {
      const [x, y] = [by.sort(a), by.sort(b)];
      const order = x < y ? -1 : x > y ? 1 : 0;
      return sort.down ? -order : order;
    });
  }

  return (
    <section>
      <h2>
        {caption} <span className="count">{flights.length}</span>
      </h2>
      {rows.length === 0 ? (
        <p className="empty">{empty}</p>
      ) : (
        <div className="scroll" tabIndex={0} role="region" aria-label={caption}>
          <table>
            <thead>
              <tr>
                {columns.map((c) => {
                  const active = c.key === sort.key;
                  return (
                    <th key={c.key} className={c.numeric ? 'num' : ''} aria-sort={active ? (sort.down ? 'descending' : 'ascending') : 'none'}>
                      <button type="button" onClick={() => setSort({ key: c.key, down: active && !sort.down })}>
                        {c.label}
                        <span aria-hidden="true" className="arrow">{active ? (sort.down ? '▼' : '▲') : ''}</span>
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  {columns.map((c) => (
                    <td key={c.key} className={c.numeric ? 'num' : ''}>{c.cell(a, now)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
