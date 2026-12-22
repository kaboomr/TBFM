import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { ladderAt, placeText, spread, type DepartureRow, type Fit, type FlowPlan, type FlowRule } from '@tbfm/engine';
import { delay, utc, utcSeconds } from './format.ts';
import { ALERT_SEC, ALL, EXACT } from './useFlows.ts';

const LABEL_PX = 18;
const PAIR_PX = 34;
const BOTTOM = 26;
/** Dropped this close to a gap, a flight goes to the edge of it. */
const SNAP_SEC = 90;
/** Moving with the arrow keys, in seconds. */
const STEP = { ArrowUp: 30, ArrowDown: -30, PageUp: 300, PageDown: -300 } as const;

interface Drag {
  id: string;
  /** Wheels-up time asked for. Null while it is not over the ladder. */
  to: number | null;
  moved: boolean;
}

/**
 * The ladder for one airport, or all of them, and one flow, by wheels-up time, with "now" at the bottom. Departures are at
 * their release. A flight in the air is at the takeoff that would meet it at the place. Only flying
 * and released flights are on it. Waiting ones are above it, and putting one in a gap releases it.
 */
export function StreamTimeline({ plan, airport, airports, onAirport, waiting, rule, now, chosen, fitFor, onChoose, onPlace }: {
  /** With no waiting flights in it. */
  plan: FlowPlan;
  /** One airport, or ALL. Undefined if no departure is in this flow. Then the times are those at the place. */
  airport: string | undefined;
  /** Each airport with departures in this flow, and how many. */
  airports: [icao: string, count: number][];
  onAirport: (icao: string) => void;
  /** From this airport. */
  waiting: DepartureRow[];
  rule: FlowRule; now: number; chosen: string | null;
  fitFor: (id: string) => Fit | null;
  onChoose: (id: string) => void; onPlace: (d: DepartureRow, wheelsUp: number) => void;
}) {
  const [minutes, setMinutes] = useState(90);
  const [drag, setDrag] = useState<Drag | null>(null);
  const grab = useRef<{ y: number; from: number | null } | null>(null);
  const ladder = useRef<HTMLDivElement>(null);
  const place = placeText(rule.place);
  const pickedId = drag?.id ?? chosen ?? '';
  const here = (d: DepartureRow): boolean => airport === ALL || d.departure === airport;
  const rowOf = (id: string): DepartureRow | undefined => [...plan.departures, ...waiting].find((d) => d.id === id && here(d));
  /** From wheels-up to the place. */
  const flying = (d: DepartureRow): number => (d.crossings.find((c) => c.rule === rule.id)?.at ?? 0) - (d.release ?? 0);
  const active = rowOf(pickedId);
  // Overflights are placed for the picked flight, or else the next one waiting.
  const example = active ?? waiting[0] ?? plan.departures.find(here);
  const flyingSec = example ? flying(example) : 0;
  const { flights, pairs, others } = useMemo(() => ladderAt(plan, rule, EXACT, airport === ALL ? null : (airport ?? ''), flyingSec), [plan, rule, airport, flyingSec]);
  const end = now + minutes * 60;
  const shown = flights.filter((f) => f.wheelsUp <= end && f.wheelsUp >= now - 60);
  const air = shown.filter((f) => !f.own);
  const ground = shown.filter((f) => f.own);
  /** Released here in another flow, or in none now. Only the runway ties them to this one. */
  const also = others.filter((f) => f.wheelsUp <= end && f.wheelsUp >= now - 60);
  const right = [...ground, ...also].sort((a, b) => a.wheelsUp - b.wheelsUp);
  const gone = flights.filter((f) => f.wheelsUp < now - 60).length;
  const later = flights.filter((f) => f.wheelsUp > end).length;
  const gaps = pairs.map((p) => ({ ...p, at: (Math.max(p.from, now) + Math.min(p.to, end)) / 2 })).filter((p) => p.to >= now && p.from < end).sort((a, b) => a.at - b.at);
  const height = Math.max(500, PAIR_PX * (gaps.length + 1), LABEL_PX * (Math.max(air.length, right.length) + 2)) + BOTTOM;
  const scale = (height - BOTTOM - 10) / (minutes * 60);
  const y = (t: number): number => height - BOTTOM - (Math.max(t, now) - now) * scale;
  const labels = (times: number[], gap: number): number[] => spread(times.map((t) => -y(t)), gap, BOTTOM + gap / 2 - height, -gap / 2).map((v) => -v);
  const airAt = labels(air.map((f) => f.wheelsUp), LABEL_PX);
  const rightAt = labels(right.map((f) => f.wheelsUp), LABEL_PX);
  const labelY = (f: { id: string }): number => rightAt[right.findIndex((x) => x.id === f.id)] ?? 0;
  const gapAt = labels(gaps.map((g) => g.at), PAIR_PX);
  const ticks = Array.from({ length: Math.ceil(minutes / 5) + 1 }, (_, i) => (Math.ceil(now / 300) + i) * 300).filter((t) => t <= end);

  const ranges = useMemo(() => fitFor(pickedId)?.ranges ?? [], [fitFor, pickedId]);
  const bands = active ? ranges.map(([from, to]) => ({ from, to: Math.min(to, end) })).filter((b) => b.to > now && b.from < end) : [];
  const fitsAt = (t: number): boolean => ranges.some(([a, b]) => a <= t && t <= b);
  // The words beside each pair are for the picked flight, or else the next one waiting.
  const nextId = pickedId || (waiting[0]?.id ?? '');
  const exampleFit = useMemo(() => (nextId === '' ? null : fitFor(nextId)), [fitFor, nextId]);
  const roomText = (g: (typeof gaps)[number]): string => {
    const spare = g.spareSec < -1 ? `${delay(-g.spareSec)} short` : `${delay(Math.max(0, g.spareSec))} to spare`;
    if (!exampleFit || nextId === g.lead.id || nextId === g.trail.id) return spare;
    const [low, high] = [exampleFit.beside[g.lead.id]?.behind ?? -Infinity, exampleFit.beside[g.trail.id]?.ahead ?? Infinity];
    if (exampleFit.ranges.some(([a, b]) => Math.max(a, low) <= Math.min(b, high))) return g.room > 1 ? `room for about ${g.room} more` : 'room for 1 more';
    return low > high ? `${delay(low - high)} too short to add one` : 'too late to add one';
  };
  /** To the edge of a gap, if just outside one or within 3 pixels inside, so that "as close as allowed" can be hit. */
  const snap = (t: number): number => {
    const reach = fitsAt(t) ? 3 / scale : SNAP_SEC;
    const edges = ranges.map(([a, b]) => [Math.ceil(a), Math.floor(b)]).flat().filter((v) => Number.isFinite(v) && Math.abs(v - t) <= reach);
    return edges.sort((a, b) => Math.abs(a - t) - Math.abs(b - t))[0] ?? t;
  };
  const fit = drag?.moved && drag.to !== null ? fitsAt(drag.to) : false;
  const verdict = (d: DepartureRow, t: number): string => {
    if (!fit) return t < now + 60 ? '✕ too soon' : '✕ no gap here';
    const sooner = d.stage === 'notReady' && t < d.earliest ? ', if it can be ready that soon' : '';
    return `✓ fits${sooner}`;
  };

  /** The wheels-up time for a place on the ladder. */
  const timeAtY = (clientY: number): number => {
    const top = ladder.current?.getBoundingClientRect().top ?? 0;
    return Math.round(now + (height - BOTTOM - (clientY - top)) / scale);
  };
  const start = (d: DepartureRow, onLadder: boolean) => (e: PointerEvent<HTMLButtonElement>): void => {
    // On a touch screen a finger must be able to scroll the list: pick the flight, then touch a gap.
    if (e.button !== 0 || (!onLadder && e.pointerType === 'touch')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = { y: e.clientY, from: onLadder ? d.release : null };
    setDrag({ id: d.id, to: null, moved: false });
  };
  const move = (d: DepartureRow) => (e: PointerEvent): void => {
    const g = grab.current;
    if (!g || !drag || (!drag.moved && Math.abs(g.y - e.clientY) <= 4)) return;
    const box = ladder.current?.getBoundingClientRect();
    const over = box !== undefined && e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom;
    const to = g.from !== null ? Math.round(g.from + (g.y - e.clientY) / scale) : timeAtY(e.clientY);
    setDrag({ id: d.id, moved: true, to: over ? snap(to) : null });
  };
  const drop = (d: DepartureRow) => (): void => {
    if (!grab.current) return;
    grab.current = null;
    // New positions may have moved the edge of the gap by a second or two since the last movement.
    if (drag?.moved && drag.to !== null) onPlace(d, fitsAt(drag.to) ? drag.to : snap(drag.to));
    else if (drag && !drag.moved) onChoose(d.id);
    setDrag(null);
  };
  const stop = (): void => {
    grab.current = null;
    setDrag(null);
  };
  const keys = (d: DepartureRow) => (e: KeyboardEvent): void => {
    if (e.key in STEP && d.release !== null) {
      e.preventDefault();
      setDrag({ id: d.id, moved: true, to: Math.round((drag?.id === d.id && drag.to !== null ? drag.to : d.release) + STEP[e.key as keyof typeof STEP]) });
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (drag?.moved && drag.to !== null) onPlace(d, drag.to);
      else onChoose(d.id);
      setDrag(null);
    } else if (e.key === 'Escape') stop();
  };
  const grips = (d: DepartureRow, onLadder: boolean) => ({
    onPointerDown: start(d, onLadder), onPointerMove: move(d), onPointerUp: drop(d), onPointerCancel: stop, onKeyDown: keys(d), onBlur: stop,
    // A finger on the list only picks.
    ...(!onLadder && { onClick: (e: MouseEvent) => { if ((e.nativeEvent as globalThis.PointerEvent).pointerType === 'touch') onChoose(d.id); } }),
  });

  return (
    <section className="timeline" aria-label={`Stream for ${rule.name}`}>
      <div className="row head">
        <h2>Ladder{airport !== undefined && <>: {airports.length > 1
          ? <select aria-label="Departure airport on the ladder" value={airport} onChange={(e) => onAirport(e.target.value)}><option value={ALL}>All ({airports.reduce((sum, [, n]) => sum + n, 0)})</option>{airports.map(([a, n]) => <option key={a} value={a}>{a} ({n})</option>)}</select>
          : airport} <span className="count">by wheels-up time</span></>}</h2>
        <label>Next<select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>{[45, 60, 90, 120, 180].map((m) => <option key={m} value={m}>{m} minutes</option>)}</select></label>
      </div>
      {waiting.length > 0 && (
        <div className="tray" role="group" aria-label="Waiting to be released">
          <p><b>Waiting {waiting.length}.</b> {active && active.stage !== 'issued' ? <>Now click a green gap to release <b>{active.callsign}</b>, or drag it there.</> : 'Drag one into a gap to release it, or pick it to see its gaps.'}</p>
          <div className="chips">
            {waiting.map((d) => (
              <button
                key={d.id} type="button" className="chip" aria-pressed={chosen === d.id} {...grips(d, false)}
                aria-label={`${d.callsign} from ${d.departure}, waiting${d.stage === 'notReady' ? '' : ', ready'}. Arrow keys choose a time, Enter releases it`}
              ><b>{d.callsign}</b> {d.departure}{d.stage === 'notReady' ? '' : ' ready'}</button>
            ))}
          </div>
        </div>
      )}
      <div className="scroll" tabIndex={0} role="region" aria-label={`Ladder for ${rule.name}`}><div className="wide">
      <div className="titles axisTitles"><b>In the air</b><b>{airport === undefined ? `At ${place}` : 'Wheels up'}</b><b>Released</b><b>Between each pair</b></div>
      <div className="tl stream" style={{ height }} ref={ladder}>
        <svg width="100%" height={height} aria-hidden="true">
          {ticks.map((t) => <line key={t} x1="25%" x2="36%" y1={y(t)} y2={y(t)} className="tick" />)}
          {bands.map((b) => (
            <rect
              key={b.from} x="25%" width="42%" y={y(b.to)} height={Math.max(4, y(b.from) - y(b.to))} className="opening"
              onClick={(e) => { if (active && active.stage !== 'issued') onPlace(active, snap(timeAtY(e.clientY))); }}
            />
          ))}
          <line x1="25%" x2="25%" y1={0} y2={height - BOTTOM} className="axis" />
          <line x1="36%" x2="36%" y1={0} y2={height - BOTTOM} className="axis" />
          {ticks.map((t) => <text key={t} x="30.5%" y={y(t) - 3} className="halo">{utc(t)}</text>)}
          <line x1="0" x2="100%" y1={height - BOTTOM} y2={height - BOTTOM} className="now" />
          {air.map((f, i) => <g key={f.id}><line x1="22.5%" x2="25%" y1={airAt[i]} y2={y(f.wheelsUp)} className="lead" /><line x1="25%" x2="36%" y1={y(f.wheelsUp)} y2={y(f.wheelsUp)} className={`cross ${f.assumed ? 'assumed' : ''}`} /></g>)}
          {right.map((f) => <g key={f.id}><line x1="36%" x2="38.5%" y1={y(f.wheelsUp)} y2={labelY(f)} className="lead" /><line x1="25%" x2="36%" y1={y(f.wheelsUp)} y2={y(f.wheelsUp)} className={`cross ${'own' in f ? 'dep' : 'other'}`} /></g>)}
          {gaps.map((g, i) => <svg key={g.trail.id} x="68%" className="over"><path d={`M0 ${y(g.from) - 2}h6V${y(Math.min(g.to, end)) + 2}h-6M6 ${y(g.at)}L14 ${gapAt[i] ?? 0}`} className={`bracket ${g.spareSec < -ALERT_SEC ? 'bad' : ''}`} /></svg>)}
          {drag?.moved && active && drag.to !== null && <line x1="20%" x2="100%" y1={y(drag.to)} y2={y(drag.to)} className={`ghost ${fit ? 'ok' : 'bad'}`} />}
        </svg>
        {air.map((f, i) => (
          <span key={f.id} className={`eta ${f.assumed ? 'dim' : ''}`} style={{ top: (airAt[i] ?? 0) - LABEL_PX / 2 }}>{f.callsign}<small>{f.assumed ? ' assumed' : airport === undefined ? '' : f.airborne ? ` over ${utc(f.at)}` : ' released'}</small></span>
        ))}
        {ground.map((f) => {
          const d = rowOf(f.id);
          if (!d) return null;
          return (
            <button
              key={f.id} type="button" className={`sta ${chosen === f.id ? 'chosen' : ''}`} style={{ top: labelY(f) - LABEL_PX / 2 }} {...grips(d, true)}
              aria-label={`${f.callsign} from ${d.departure}, ${d.holds === 'broken' ? 'released, NO LONGER HOLDS' : 'released'}, wheels up ${utcSeconds(d.release ?? 0)}, crosses ${utcSeconds(f.at)}. Arrow keys choose a new time, Enter gives it`}
            >
              <svg className="mark" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="1" y="1" width="10" height="10" /></svg>{' '}
              <b>{f.callsign}</b> <small>{d.departure} {utcSeconds(d.release ?? 0)}</small>{d.holds === 'broken' && <em> BROKEN</em>}
            </button>
          );
        })}
        {also.map((f) => <span key={f.id} className="other" style={{ top: labelY(f) - LABEL_PX / 2 }}>{f.callsign} <small>{utcSeconds(f.wheelsUp)} to {f.arrival}</small></span>)}
        {gaps.map((g, i) => (
          <span key={g.trail.id} className={`gap ${g.spareSec < -ALERT_SEC ? 'bad' : ''}`} style={{ top: (gapAt[i] ?? 0) - PAIR_PX / 2 }}>
            <b>{g.nm.toFixed(0)} nm</b>, needs {g.needNm.toFixed(0)}{g.nowNm !== null && <small> (now {g.nowNm.toFixed(0)})</small>}<br />
            <small>{g.spareSec < -ALERT_SEC ? <em>TOO CLOSE by {delay(-g.spareSec)}</em> : roomText(g)}</small>
          </span>
        ))}
        {drag?.moved && active && drag.to !== null && (
          <span className={`tip ${fit ? 'ok' : 'bad'}`} style={{ top: Math.max(0, y(drag.to) - 26) }} role="status">
            {active.callsign} wheels up {utcSeconds(drag.to)}, over {place} {utc(drag.to + flying(active))}: {verdict(active, drag.to)}
          </span>
        )}
        <b className="nowText" style={{ left: '30.5%' }}>Now {utcSeconds(now)}</b>
      </div>
      </div></div>
      <p className="hint legend">
        <span><i className="key opening" />Gap the picked flight fits</span>
        {also.length > 0 && <span><i className="key other" />Released, but not in this flow</span>}
      </p>
      {also.length > 0 && (
        <p className="hint">
          Flights not in this flow only need the runway: one takeoff minimum before and after each. If they use another runway, enter
          the runway of both flights under their callsigns in the releases list, and the breaks go away. If one is not needed any more, cancel its release there.
        </p>
      )}
      <p className="hint">
        {airport === undefined
          ? `No departure is in this flow, so times are those at ${place}.`
          : `Times on the ladder are wheels-up${airport === ALL ? ', each from its own airport' : ` from ${airport}`}. A flight in the air is shown at the takeoff that would meet it at ${place}, with its real time over ${place} beside it. Everyone here is flying or released. Drag a released flight to move it.`}
        {airport === ALL && ` Airports are not the same flying time from ${place}, so a gap may not line up with a flight released from another airport. The green is right for the flight you picked${example ? `, and flights in the air are placed for ${example.departure}` : ''}.`}
        {gone > 0 && airport !== undefined && ` ${gone} in the air ${gone === 1 ? 'is' : 'are'} too far ahead to meet.`}{later > 0 && ` ${later} more after ${utc(end)}.`}
      </p>
    </section>
  );
}
