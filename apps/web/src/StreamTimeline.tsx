import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { spread, streamAt, type DepartureRow, type FlowPlan, type FlowRule, type Window } from '@tbfm/engine';
import { delay, utc, utcSeconds } from './format.ts';

const LABEL_PX = 18;
const PAIR_PX = 34;
const BOTTOM = 26;
/** Moving with the arrow keys, in seconds. */
const STEP = { ArrowUp: 30, ArrowDown: -30, PageUp: 300, PageDown: -300 } as const;

interface Drag {
  id: string;
  /** Wheels-up time asked for. */
  to: number;
  moved: boolean;
}

/**
 * The stream at the place of one flow, with "now" at the bottom. A departure can be dragged, or
 * moved with the arrow keys, to another gap. Nothing changes until the controller confirms it.
 */
export function StreamTimeline({ plan, rule, window, now, chosen, onChoose, onMove }: {
  plan: FlowPlan; rule: FlowRule; window: Window; now: number; chosen: string | null; onChoose: (id: string) => void; onMove: (d: DepartureRow, wheelsUp: number) => void;
}) {
  const [minutes, setMinutes] = useState(90);
  const [drag, setDrag] = useState<Drag | null>(null);
  const grab = useRef<{ y: number; from: number } | null>(null);
  const { flights, pairs } = streamAt(plan, rule, window);
  const end = now + minutes * 60;
  const inside = <T extends { at: number }>(list: T[]): T[] => list.filter((f) => f.at <= end && f.at >= now - 60);
  const air = inside(flights.filter((f) => f.airborne));
  const ground = inside(flights.filter((f) => !f.airborne));
  const gaps = pairs.map((p) => ({ ...p, at: (Math.max(p.lead.at, now) + Math.min(p.trail.at, end)) / 2 })).filter((p) => p.trail.at >= now && p.lead.at < end);
  const height = Math.max(560, PAIR_PX * (gaps.length + 1), LABEL_PX * (Math.max(air.length, ground.length) + 2)) + BOTTOM;
  const scale = (height - BOTTOM - 10) / (minutes * 60);
  const y = (t: number): number => height - BOTTOM - (Math.max(t, now) - now) * scale;
  const labels = (times: number[], gap: number): number[] => spread(times.map((t) => -y(t)), gap, BOTTOM + gap / 2 - height, -gap / 2).map((v) => -v);
  const airAt = labels(air.map((f) => f.at), LABEL_PX);
  const groundAt = labels(ground.map((f) => f.at), LABEL_PX);
  const gapAt = labels(gaps.map((g) => g.at), PAIR_PX);
  const ticks = Array.from({ length: Math.ceil(minutes / 5) + 1 }, (_, i) => (Math.ceil(now / 300) + i) * 300).filter((t) => t <= end);

  const rowOf = (id: string | undefined): DepartureRow | undefined => plan.departures.find((d) => d.id === id);
  /** From wheels-up to the place. */
  const flying = (d: DepartureRow): number => (d.crossings.find((c) => c.rule === rule.id)?.at ?? 0) - (d.release ?? 0);
  const active = rowOf(drag?.id ?? chosen ?? undefined);
  const bands = active && active.release !== null ? active.openings.map(([from, to]) => [from + flying(active), Math.min(to + flying(active), end)] as const).filter(([a, b]) => b > now && a < end) : [];
  const fits = active && drag ? active.openings.some(([a, b]) => a <= drag.to && drag.to <= b) : false;

  const start = (d: DepartureRow) => (e: PointerEvent<HTMLButtonElement>): void => {
    if (d.release === null || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = { y: e.clientY, from: d.release };
    setDrag({ id: d.id, to: d.release, moved: false });
  };
  const move = (e: PointerEvent): void => {
    const g = grab.current;
    if (!g || !drag) return;
    const by = g.y - e.clientY;
    if (drag.moved || Math.abs(by) > 4) setDrag({ ...drag, moved: true, to: Math.round(g.from + by / scale) });
  };
  const drop = (d: DepartureRow) => (): void => {
    grab.current = null;
    if (drag?.moved) onMove(d, drag.to);
    else if (drag) onChoose(d.id);
    setDrag(null);
  };
  const keys = (d: DepartureRow) => (e: KeyboardEvent): void => {
    if (e.key in STEP && d.release !== null) {
      e.preventDefault();
      setDrag({ id: d.id, moved: true, to: Math.round((drag?.id === d.id ? drag.to : d.release) + STEP[e.key as keyof typeof STEP]) });
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (drag?.moved) onMove(d, drag.to);
      else onChoose(d.id);
      setDrag(null);
    } else if (e.key === 'Escape') {
      grab.current = null;
      setDrag(null);
    }
  };

  return (
    <section className="timeline" aria-label={`Stream for ${rule.name}`}>
      <div className="row head">
        <h2>Stream at the place</h2>
        <label>Next<select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>{[45, 60, 90, 120, 180].map((m) => <option key={m} value={m}>{m} minutes</option>)}</select></label>
      </div>
      {flights.length === 0 && <p className="empty">No flights cross this place yet.</p>}
      <div className="scroll" tabIndex={0} role="region" aria-label={`Timeline for ${rule.name}`}><div className="wide">
      <div className="titles"><b>In the air</b><b>Departures</b><b>Between each pair</b></div>
      <div className="tl stream" style={{ height }}>
        <svg width="100%" height={height} aria-hidden="true">
          {ticks.map((t) => <line key={t} x1="25%" x2="36%" y1={y(t)} y2={y(t)} className="tick" />)}
          {bands.map(([a, b]) => <rect key={a} x="25%" width="11%" y={y(b)} height={Math.max(3, y(a) - y(b))} className="opening" />)}
          <line x1="25%" x2="25%" y1={0} y2={height - BOTTOM} className="axis" />
          <line x1="36%" x2="36%" y1={0} y2={height - BOTTOM} className="axis" />
          {ticks.map((t) => <text key={t} x="30.5%" y={y(t) - 3} className="halo">{utc(t)}</text>)}
          <line x1="0" x2="100%" y1={height - BOTTOM} y2={height - BOTTOM} className="now" />
          {air.map((f, i) => <g key={f.id}><line x1="22.5%" x2="25%" y1={airAt[i]} y2={y(f.at)} className="lead" /><line x1="25%" x2="36%" y1={y(f.at)} y2={y(f.at)} className={`cross ${f.assumed ? 'assumed' : ''}`} /></g>)}
          {ground.map((f, i) => <g key={f.id}><line x1="36%" x2="38.5%" y1={y(f.at)} y2={groundAt[i]} className="lead" /><line x1="25%" x2="36%" y1={y(f.at)} y2={y(f.at)} className={`cross dep ${f.held ? '' : 'open'}`} /></g>)}
          {gaps.map((g, i) => <svg key={g.trail.id} x="68%" className="over"><path d={`M0 ${y(g.lead.at) - 2}h6V${y(Math.min(g.trail.at, end)) + 2}h-6M6 ${y(g.at)}L14 ${gapAt[i] ?? 0}`} className={`bracket ${g.spareSec < -5 ? 'bad' : ''}`} /></svg>)}
          {drag?.moved && active && <line x1="20%" x2="100%" y1={y(drag.to + flying(active))} y2={y(drag.to + flying(active))} className={`ghost ${fits ? 'ok' : 'bad'}`} />}
        </svg>
        {air.map((f, i) => (
          <span key={f.id} className={`eta ${f.assumed ? 'dim' : ''}`} style={{ top: (airAt[i] ?? 0) - LABEL_PX / 2 }}>{f.callsign}{f.assumed && <small> assumed</small>}</span>
        ))}
        {ground.map((f, i) => {
          const d = rowOf(f.id);
          if (!d) return null;
          const word = d.holds === 'broken' ? 'BROKEN' : f.stage === 'issued' ? 'released' : f.held ? 'held' : 'next';
          return (
            <button
              key={f.id} type="button" className={`sta ${chosen === f.id ? 'chosen' : ''} ${f.held ? '' : 'dim'}`} style={{ top: (groundAt[i] ?? 0) - LABEL_PX / 2 }}
              onPointerDown={start(d)} onPointerMove={move} onPointerUp={drop(d)} onPointerCancel={() => { grab.current = null; setDrag(null); }} onKeyDown={keys(d)} onBlur={() => setDrag(null)}
              aria-label={`${f.callsign} from ${d.departure}, ${word}, wheels up ${utcSeconds(d.release ?? 0)}, crosses ${utcSeconds(f.at)}. Arrow keys move it, Enter confirms`}
            >
              <svg className="mark" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">{f.stage === 'issued' ? <rect x="1" y="1" width="10" height="10" /> : <><circle cx="6" cy="6" r="4.5" className="ring" />{f.held && <path d="M6 1.5a4.5 4.5 0 0 0 0 9z" />}</>}</svg>{' '}
              <b>{f.callsign}</b> <small>{d.departure} {utcSeconds(d.release ?? 0)}</small>{d.holds === 'broken' && <em> {word}</em>}
            </button>
          );
        })}
        {gaps.map((g, i) => (
          <span key={g.trail.id} className={`gap ${g.spareSec < -5 ? 'bad' : ''}`} style={{ top: (gapAt[i] ?? 0) - PAIR_PX / 2 }}>
            <b>{g.nm.toFixed(0)} nm</b>, needs {g.needNm.toFixed(0)}{g.nowNm !== null && <small> (now {g.nowNm.toFixed(0)})</small>}<br />
            <small>{g.spareSec < -5 ? <em>TOO CLOSE by {delay(-g.spareSec)}</em> : g.room > 0 ? `room for about ${g.room} more` : `${delay(Math.max(0, g.spareSec))} to spare`}</small>
          </span>
        ))}
        {drag?.moved && active && (
          <span className={`tip ${fits ? 'ok' : 'bad'}`} style={{ top: Math.max(0, y(drag.to + flying(active)) - 26) }} role="status">
            {active.callsign} wheels up {utcSeconds(drag.to)}: {active.stage === 'issued' ? 'check when dropped' : fits ? '✓ fits' : drag.to < active.earliest ? '✕ too early' : '✕ no gap here'}
          </span>
        )}
        <b className="nowText" style={{ left: '30.5%' }}>Now {utcSeconds(now)}</b>
      </div>
      </div></div>
      <p className="hint legend">
        <span>Drag a departure to another gap, or use the arrow keys and Enter.</span>
        <span><i className="key opening" />Gaps the picked flight fits</span>
        <span>Half circle: slot held. Square: released. Empty circle: next time available, not held.</span>
      </p>
      <p className="hint">Times beside departures are wheels-up. Distances are predicted at the place, and spare time includes the release window{flights.some((f) => f.at > end) ? `. ${flights.filter((f) => f.at > end).length} more cross after ${utc(end)}` : ''}.</p>
    </section>
  );
}
