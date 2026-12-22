import { useEffect, useState, type FormEvent } from 'react';
import { placeText, type FlowPlace, type FlowRule } from '@tbfm/engine';
import { nextTime, utc, utcSeconds } from './format.ts';
import type { Flows } from './useFlows.ts';

const words = (s: string): string[] => s.toUpperCase().split(/[\s,]+/).filter(Boolean);
const number = (s: string): number | null => (s.trim() === '' || !Number.isFinite(Number(s)) ? null : Number(s));

type Text = Record<'name' | 'destinations' | 'centers' | 'a' | 'b' | 'miles' | 'bands' | 'departures' | 'lowest' | 'highest' | 'types' | 'from' | 'to' | 'extra' | 'past' | 'exempt' | 'reason' | 'requestedBy' | 'providedBy', string>;

const textOf = (r: FlowRule): Text => ({
  name: r.name, destinations: r.destinations.join(' '), centers: r.centers.join(' '),
  a: r.place.kind === 'fix' ? r.place.fix : r.place.kind === 'line' ? r.place.from : r.place.leaving,
  b: r.place.kind === 'fix' ? '' : r.place.kind === 'line' ? r.place.to : r.place.entering,
  miles: String(r.miles), bands: r.bandsFt.map((f) => f / 100).join(' '), departures: r.departures.join(' '),
  lowest: r.lowestFt === null ? '' : String(r.lowestFt / 100), highest: r.highestFt === null ? '' : String(r.highestFt / 100), types: r.types.join(' '),
  from: r.from === null ? '' : utc(r.from).replace(':', ''), to: r.to === null ? '' : utc(r.to).replace(':', ''),
  extra: String(r.extraSec), past: String(r.pastNm), exempt: r.exempt.join(' '), reason: r.reason, requestedBy: r.requestedBy, providedBy: r.providedBy,
});

/** Our own form for one flow. It shows who would be covered, and why, before it is switched on. */
export function FlowForm({ rule, flows, now, onDraft, onSave, onCancel }: {
  rule: FlowRule; flows: Flows; now: number; onDraft: (destinations: string[]) => void; onSave: (rule: FlowRule) => void; onCancel: () => void;
}) {
  const [text, setText] = useState(() => textOf(rule));
  const [kind, setKind] = useState(rule.place.kind);
  const [centerUse, setCenterUse] = useState(rule.centerUse);
  const [streams, setStreams] = useState(rule.streams);

  const [a, b] = [text.a.trim().toUpperCase(), text.b.trim().toUpperCase()];
  const place: FlowPlace = kind === 'fix' ? { kind, fix: a } : kind === 'line' ? { kind, from: a, to: b } : { kind, leaving: a, entering: b };
  const from = text.from ? nextTime(text.from, now) : null;
  const hundreds = (s: string): number | null => { const n = number(s); return n === null ? null : n * 100; };
  const draft: FlowRule = {
    ...rule, name: text.name.trim() || `${words(text.destinations).join(' ')} over ${placeText(place)}`, destinations: words(text.destinations), centers: words(text.centers), centerUse, place,
    miles: number(text.miles) ?? 0, streams, bandsFt: words(text.bands).map((x) => Number(x) * 100).filter(Number.isFinite), departures: words(text.departures),
    lowestFt: hundreds(text.lowest), highestFt: hundreds(text.highest), types: words(text.types), from, to: text.to ? nextTime(text.to, from ?? now) : null,
    extraSec: number(text.extra) ?? 0, pastNm: number(text.past) ?? 0, exempt: words(text.exempt), reason: text.reason, requestedBy: text.requestedBy, providedBy: text.providedBy,
  };
  const destinations = draft.destinations.filter((d) => /^[A-Z0-9]{4}$/.test(d)).join(' ');
  useEffect(() => {
    onDraft(destinations ? destinations.split(' ') : []);
    return () => onDraft([]);
  }, [destinations, onDraft]);

  const found = flows.preview(draft);
  const badTime = [text.from, text.to].some((t) => t !== '' && nextTime(t, now) === null);
  const problems = [...(found?.problems ?? []), ...(badTime ? ['Give times as HHMM'] : [])];
  const save = (active: boolean) => (e: FormEvent): void => {
    e.preventDefault();
    if (problems.length === 0) onSave({ ...draft, active });
  };
  const field = (key: keyof Text, label: string, hint = '', width = '9rem'): React.ReactNode => (
    <label>
      {label}
      <input value={text[key]} placeholder={hint} style={{ width }} onChange={(e) => setText({ ...text, [key]: e.target.value })} />
    </label>
  );

  return (
    <form className="controls" aria-label="Flow" onSubmit={save(true)}>
      <div className="row">
        {field('destinations', 'Going to', 'KCLT')}
        <label>
          And
          <select value={centerUse} onChange={(e) => setCenterUse(e.target.value as FlowRule['centerUse'])}>
            <option value="either">leaving from or crossing</option>
            <option value="departs">leaving from</option>
            <option value="transits">crossing, not leaving from</option>
          </select>
        </label>
        {field('centers', 'Centers (blank for any)', 'ZTL')}
      </div>
      <div className="row">
        <label>
          Spaced at
          <select value={kind} onChange={(e) => setKind(e.target.value as FlowPlace['kind'])}>
            <option value="fix">a fix</option>
            <option value="line">a line between two points</option>
            <option value="boundary">a center boundary</option>
          </select>
        </label>
        {field('a', kind === 'fix' ? 'Fix' : kind === 'line' ? 'From (fix or lat/long)' : 'Leaving', kind === 'boundary' ? 'ZTL' : 'CNTLR')}
        {kind !== 'fix' && field('b', kind === 'line' ? 'To' : 'Entering', kind === 'boundary' ? 'ZME' : '3400N08200W')}
        {field('miles', 'Miles in trail', '20', '6rem')}
        <label>
          Space
          <select value={streams} onChange={(e) => setStreams(e.target.value as FlowRule['streams'])}>
            <option value="one">all flights as one stream</option>
            <option value="altitude">each altitude band separately</option>
            <option value="route">each route into the fix separately</option>
            <option value="engine">jets and props separately</option>
          </select>
        </label>
        {streams === 'altitude' && field('bands', 'Split at (hundreds of ft)', '240 350')}
      </div>
      <details>
        <summary>Times, filters, exempt flights and notes</summary>
        <div className="row">
          {field('name', 'Name', draft.name, '14rem')}
          {field('from', 'Crossing from (UTC)', 'HHMM', '7rem')}
          {field('to', 'Crossing until (UTC)', 'HHMM', '7rem')}
          {field('departures', 'Only from airports')}
          {field('types', 'Only types', 'JET or B738')}
          {field('lowest', 'Lowest (hundreds of ft)', '', '6rem')}
          {field('highest', 'Highest (hundreds of ft)', '', '6rem')}
        </div>
        <div className="row">
          {field('extra', 'Extra spacing (s), provisional', '', '7rem')}
          {field('past', 'Hold spacing this far past (nm)', '', '7rem')}
          {field('exempt', 'Never delay (callsigns)')}
          {field('requestedBy', 'Asked for by')}
          {field('providedBy', 'Applied by')}
          {field('reason', 'Reason', '', '16rem')}
        </div>
      </details>
      {problems.length > 0 ? (
        <ul className="hint">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
      ) : found && (
        <div>
          <p className="hint">
            {found.traffic.flights.length === 0 ? 'No flight on the network matches now.' : `${found.traffic.flights.length} matching now:`}
          </p>
          {found.traffic.flights.length > 0 && (
            <div className="scroll">
              <table>
                <thead><tr className="plain"><th>Callsign</th><th>From</th><th>To</th><th>Now</th><th className="num">Crosses</th><th>Why it matches</th></tr></thead>
                <tbody>
                  {found.traffic.flights.map((f) => (
                    <tr key={f.id}>
                      <td><b>{f.callsign}</b></td><td>{f.departure}</td><td>{f.arrival}</td><td>{f.airborne ? 'Flying' : 'On the ground'}</td>
                      <td className="num">{f.airborne ? '' : 'about '}{utcSeconds(f.matches[0]?.at ?? 0)}</td>
                      <td className="notes">{f.matches[0]?.why.join(', ')}{f.matches[0]?.exempt ? ', never delayed' : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {found.traffic.unclear.length > 0 && (
            <>
              <p className="hint"><b>Might match, but it is not clear:</b></p>
              <ul className="hint">{found.traffic.unclear.map((u) => <li key={u.id + u.reason}>{u.callsign}, {u.departure} to {u.arrival}: {u.reason}</li>)}</ul>
            </>
          )}
        </div>
      )}
      <div className="row">
        <button type="submit" disabled={problems.length > 0}>Save and switch on</button>
        <button type="button" disabled={problems.length > 0} onClick={save(false)}>Save, switched off</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
