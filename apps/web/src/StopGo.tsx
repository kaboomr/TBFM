import { useMemo, useState } from 'react';
import { placeText, type DepartureRow, type FlowRule } from '@tbfm/engine';
import { delay, utcSeconds } from './format.ts';
import type { Flows } from './useFlows.ts';

/** Shown in the bar at least this far ahead. */
const LEAST_SEC = 45 * 60;
/** Flights named in one gap before the rest are folded away. */
const FIRST = 6;

interface Props {
  flows: Flows;
  rule: FlowRule;
  now: number;
  chosen: string | null;
  onChoose: (id: string) => void;
}

/** When to stop and resume departures from one airport for one flow, and who goes in each gap. All times are wheels-up. */
export function StopGo(props: Props) {
  const { flows, rule } = props;
  const [picked, setPicked] = useState('');
  const count = new Map<string, number>();
  for (const d of flows.plan?.departures ?? []) if (d.crossings.some((c) => c.rule === rule.id)) count.set(d.departure, (count.get(d.departure) ?? 0) + 1);
  const airports = [...count.keys()].sort((a, b) => (count.get(b) ?? 0) - (count.get(a) ?? 0) || (a < b ? -1 : 1));
  const airport = airports.includes(picked) ? picked : airports[0];
  if (airport === undefined) return null;
  return (
    <section className="stopgo" aria-label={`Stop and go for ${airport}`}>
      <div className="row head">
        <h2>Stop and go: {airports.length > 1
          ? <select aria-label="Departure airport" value={airport} onChange={(e) => setPicked(e.target.value)}>{airports.map((a) => <option key={a} value={a}>{a} ({count.get(a)})</option>)}</select>
          : airport} <span className="count">{rule.name}</span></h2>
      </div>
      <Periods {...props} airport={airport} />
    </section>
  );
}

function Periods({ flows, rule, now, chosen, onChoose, airport }: Props & { airport: string }) {
  const { stopAndGo } = flows;
  const [all, setAll] = useState(false);
  const plan = useMemo(() => stopAndGo(rule.id, airport), [stopAndGo, rule.id, airport]);
  if (!plan) return null;

  const stops = plan.stops.filter((s) => s.to > now);
  const stopped = stops[0] && stops[0].from < now ? stops[0] : null;
  const next = stopped ? null : stops[0];
  const place = placeText(rule.place);
  const names = (s: (typeof stops)[number]): string => s.because.map((b) => `${b.callsign} at ${place} ${utcSeconds(b.at)}`).join(', ');
  const between = (from: number, to: number): DepartureRow[] => plan.line.filter((d) => (d.release ?? 0) >= from && (d.release ?? 0) <= to);
  /** Go, stop, go, and so on, from now on. */
  const periods = [
    ...(stopped ? [] : [{ go: true, from: now, to: stops[0]?.from ?? Infinity, why: '' }]),
    ...stops.flatMap((s, i) => [{ go: false, from: s.from, to: s.to, why: names(s) }, { go: true, from: s.to, to: stops[i + 1]?.from ?? Infinity, why: '' }]),
  ];
  const last = plan.line.at(-1)?.release ?? now;
  const end = Math.max(now + LEAST_SEC, (stops.at(-1)?.to ?? now) + 600);
  const x = (t: number): string => `${(100 * (Math.min(end, Math.max(now, t)) - now)) / (end - now)}%`;
  const chip = (d: DepartureRow) => (
    <button key={d.id} type="button" className="chip" aria-pressed={chosen === d.id} onClick={() => onChoose(d.id)}>
      <b>{d.callsign}</b> {d.stage === 'issued' ? '' : 'try '}{utcSeconds(d.release ?? 0)}{d.stage === 'issued' ? ' released' : ''}
    </button>
  );
  return (
    <>
      <p className="answer" role="status">
        {stopped ? <><strong className="stopText">STOP</strong> Resume at <strong>{utcSeconds(stopped.to)}</strong>, in {delay(stopped.to - now)}.</>
          : next ? <><strong className="goText">GO</strong> Stop after <strong>{utcSeconds(next.from)}</strong>, in {delay(next.from - now)}. Resume at <strong>{utcSeconds(next.to)}</strong>.</>
            : <><strong className="goText">GO</strong> No stop needed.</>}
        {plan.everySec !== null && <> While going, one about every <strong>{delay(plan.everySec)}</strong>.</>}
      </p>
      <div className="bar" aria-hidden="true">
        {stops.map((s) => <span key={s.from} className="stop" style={{ left: x(s.from), width: `calc(${x(s.to)} - ${x(s.from)})` }}>STOP</span>)}
        {plan.line.filter((d) => d.stage === 'issued' && (d.release ?? 0) < end).map((d) => <i key={d.id} className={chosen === d.id ? 'mine' : ''} style={{ left: x(d.release ?? 0) }} />)}
      </div>
      <div className="row ends" aria-hidden="true"><small>Now</small><small>{utcSeconds(end).slice(0, 5)}</small></div>
      <table>
        <tbody>
          {periods.map((p) => {
            const list = between(p.go ? p.from : p.from + 1, p.go ? p.to : p.to - 1);
            return (
              <tr key={p.from === now ? 'now' : p.from} className={p.go ? '' : 'stopRow'}>
                  <th scope="row" className={p.go ? 'goText' : 'stopText'}>{p.go ? 'GO' : 'STOP'}</th>
                  <td className="when">{p.from === now ? 'now' : utcSeconds(p.from)} {p.to === Infinity ? 'on' : `to ${utcSeconds(p.to)}`}</td>
                  <td>
                    {!p.go && <span>For {p.why}. {list.length > 0 && 'These still fit: '}</span>}
                    {p.go && list.length === 0 && <span className="hint">{last > p.to ? 'Too short for another departure.' : 'Nobody left to go.'}</span>}
                    {p.go && list.length > 0 && <span className="howMany">{list.length} {list.length === 1 ? 'departure' : 'departures'}{p.to === Infinity && list.length > 1 ? `, last at ${utcSeconds(last)}` : ''}</span>}
                    {list.length > 0 && <span className="chips">{(all ? list : list.slice(0, FIRST)).map(chip)}{list.length > FIRST && <button type="button" className="open" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `and ${list.length - FIRST} more`}</button>}</span>}
                  </td>
                </tr>
            );
          })}
        </tbody>
      </table>
      <p className="hint">
        Wheels-up times. {plan.line.some((d) => d.stage === 'notReady') && 'Times not marked “released” are only suggestions, as if everyone waiting were ready after taxi. '}
        Stops include the release window and extra spacing, and suit every type waiting.
      </p>
    </>
  );
}
