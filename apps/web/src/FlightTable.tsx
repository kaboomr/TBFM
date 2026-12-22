import { Fragment, useId, useState, type ReactNode } from 'react';
import type { Arrival } from '@tbfm/engine';
import { FlightDetails } from './FlightDetails.tsx';
import { thousands, timeToGo, utc } from './format.ts';
import type { FlightEta } from './useEtas.ts';

export type Row = Arrival & { model: FlightEta | undefined };

interface Column {
  key: string;
  label: string;
  numeric?: boolean;
  sort: (a: Row) => string | number;
  cell: (a: Row, now: number) => ReactNode;
}

const ARROWS = { climbing: '↑', descending: '↓', level: '', unknown: '' } as const;

const etaOf = (a: Row): number | null => a.model?.prediction.crossings.at(-1)?.eta ?? null;
/** From take-off to landing, for flights not yet airborne. */
function flyingTime(a: Row): number | null {
  const eta = etaOf(a);
  return a.model?.fromTakeoff && eta !== null ? eta - a.model.start : null;
}
const notesOf = (a: Row): string => [...new Set([...a.notes, ...(a.model?.prediction.reasons ?? [])])].join('. ');

const COLUMNS: Column[] = [
  { key: 'callsign', label: 'Callsign', sort: (a) => a.callsign, cell: (a) => <b>{a.callsign}</b> },
  { key: 'type', label: 'Type', sort: (a) => a.aircraftType, cell: (a) => a.aircraftType || '–' },
  { key: 'from', label: 'From', sort: (a) => a.departure, cell: (a) => a.departure || '–' },
  {
    key: 'eta', label: 'ETA', numeric: true, sort: (a) => etaOf(a) ?? a.eta ?? Infinity,
    cell: (a) => (etaOf(a) === null ? '–' : <b>{utc(etaOf(a) ?? 0)}</b>),
  },
  {
    key: 'togo', label: 'To go (h:mm)', numeric: true, sort: (a) => etaOf(a) ?? a.eta ?? Infinity,
    cell: (a, now) => (etaOf(a) === null ? '–' : timeToGo((etaOf(a) ?? 0) - now)),
  },
  { key: 'simple', label: 'Simple ETA', numeric: true, sort: (a) => a.eta ?? Infinity, cell: (a) => (a.eta === null ? '–' : utc(a.eta)) },
  {
    key: 'flying', label: 'Flying time (h:mm)', numeric: true, sort: (a) => flyingTime(a) ?? Infinity,
    cell: (a) => (flyingTime(a) === null ? '–' : timeToGo(flyingTime(a) ?? 0)),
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
  { key: 'notes', label: 'Notes', sort: notesOf, cell: notesOf },
];

interface Props {
  caption: string;
  flights: Row[];
  now: number;
  empty: string;
  /** Column keys to leave out where they would always be blank. */
  hide?: string[];
  initialSort: string;
  openId: string | null;
  onOpen: (id: string | null) => void;
}

export function FlightTable({ caption, flights, now, empty, hide = [], initialSort, openId, onOpen }: Props) {
  const base = useId();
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
                <Fragment key={a.id}>
                  <tr>
                    {columns.map((c) => (
                      <td key={c.key} className={c.numeric ? 'num' : c.key === 'notes' ? 'notes' : ''}>
                        {c.key === 'callsign' && a.model ? (
                          <button
                            type="button" className="open" aria-expanded={openId === a.id} aria-controls={`${base}-details`}
                            onClick={() => onOpen(openId === a.id ? null : a.id)}
                          >
                            {c.cell(a, now)}
                          </button>
                        ) : (
                          c.cell(a, now)
                        )}
                      </td>
                    ))}
                  </tr>
                  {openId === a.id && a.model && (
                    <tr id={`${base}-details`} className="details">
                      <td colSpan={columns.length}>
                        <FlightDetails callsign={a.callsign} model={a.model} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
