import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { spread, streamAt, type DepartureRow, type Fit, type FlowPlan, type FlowRule, type Window } from '@tbfm/engine';
import { delay, utc, utcSeconds, windowText } from './format.ts';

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
 * The ladder: what crosses the place of one flow, with "now" at the bottom. Only flights in the air
 * and released departures are on it. Waiting ones are above it, and putting one in a gap releases it.
 */
export function StreamTimeline({ plan, waiting, rule, window, tighter, now, chosen, fitsFor, onChoose, onPlace }: {
  /** With no waiting flights in it. */
  plan: FlowPlan;
  waiting: DepartureRow[];
  rule: FlowRule; window: Window; tighter: Window[]; now: number; chosen: string | null;
  fitsFor: (id: string) => Fit[];
  onChoose: (id: string) => void; onPlace: (d: DepartureRow, wheelsUp: number) => void;
}) {
  const [minutes, setMinutes] = useState(90);
  const [drag, setDrag] = useState<Drag | null>(null);
  const grab = useRef<{ y: number; from: number | null } | null>(null);
  const ladder = useRef<HTMLDivElement>(null);
  const { flights, pairs } = useMemo(() => streamAt(plan, rule, window), [plan, rule, window]);
  const end = now + minutes * 60;
  const inside = <T extends { at: number }>(list: T[]): T[] => list.filter((f) => f.at <= end && f.at >= now - 60);
  const air = inside(flights.filter((f) => f.airborne));
  const ground = inside(flights.filter((f) => !f.airborne));
  const gaps = pairs.map((p) => ({ ...p, at: (Math.max(p.lead.at, now) + Math.min(p.trail.at, end)) / 2 })).filter((p) => p.trail.at >= now && p.lead.at < end);
  const height = Math.max(500, PAIR_PX * (gaps.length + 1), LABEL_PX * (Math.max(air.length, ground.length) + 2)) + BOTTOM;
  const scale = (height - BOTTOM - 10) / (minutes * 60);
  const y = (t: number): number => height - BOTTOM - (Math.max(t, now) - now) * scale;
  const labels = (times: number[], gap: number): number[] => spread(times.map((t) => -y(t)), gap, BOTTOM + gap / 2 - height, -gap / 2).map((v) => -v);
  const airAt = labels(air.map((f) => f.at), LABEL_PX);
  const groundAt = labels(ground.map((f) => f.at), LABEL_PX);
  const gapAt = labels(gaps.map((g) => g.at), PAIR_PX);
  const ticks = Array.from({ length: Math.ceil(minutes / 5) + 1 }, (_, i) => (Math.ceil(now / 300) + i) * 300).filter((t) => t <= end);

  const rowOf = (id: string | undefined): DepartureRow | undefined => plan.departures.find((d) => d.id === id) ?? waiting.find((d) => d.id === id);
  /** From wheels-up to the place. */
  const flying = (d: DepartureRow): number => (d.crossings.find((c) => c.rule === rule.id)?.at ?? 0) - (d.release ?? 0);
  const pickedId = drag?.id ?? chosen ?? '';
  const active = rowOf(pickedId);
  const fits = useMemo(() => fitsFor(pickedId), [fitsFor, pickedId]);
  // The usual window last, so that it is drawn on top of the tighter ones.
  const bands = active ? fits.flatMap((f, i) => f.ranges.map(([from, to]) => ({ tight: i > 0, from: from + flying(active), to: Math.min(to + flying(active), end) }))).filter((b) => b.to > now && b.from < end).toReversed() : [];
  /** The widest window that a time allows. */
  const windowAt = (t: number): Fit | undefined => fits.find((f) => f.ranges.some(([a, b]) => a <= t && t <= b));
  // The words beside each pair are for the picked flight, or else the next one waiting.
  const nextId = pickedId || (waiting[0]?.id ?? '');
  const example = useMemo(() => (nextId === '' ? [] : fitsFor(nextId)), [fitsFor, nextId]);
  const roomText = (g: (typeof gaps)[number]): string => {
    const spare = `${delay(Math.max(0, g.spareSec))} to spare`;
    if (example.length === 0 || nextId === g.lead.id || nextId === g.trail.id) return spare;
    const between = (f: Fit): [number, number] => [f.beside[g.lead.id]?.behind ?? -Infinity, f.beside[g.trail.id]?.ahead ?? Infinity];
    const found = example.find((f) => { const [low, high] = between(f); return f.ranges.some(([a, b]) => Math.max(a, low) <= Math.min(b, high)); });
    if (found && found === example[0]) return g.room > 1 ? `room for about ${g.room} more` : 'room for 1 more';
    if (found) return `room for 1 at ${windowText(found.window)}`;
    const [low, high] = between(example[0] ?? { window, ranges: [], beside: {} });
    return low > high ? `${delay(low - high)} too short to add one` : 'too late to add one';
  };
  /** To the edge of a gap, if just outside one. */
  const snap = (t: number): number => {
    if (windowAt(t)) return t;
    const edges = fits.flatMap((f) => f.ranges.flat()).filter((v) => Number.isFinite(v) && Math.abs(v - t) <= SNAP_SEC);
    return edges.sort((a, b) => Math.abs(a - t) - Math.abs(b - t))[0] ?? t;
  };
  const fit = drag?.moved && drag.to !== null ? windowAt(drag.to) : undefined;
  const verdict = (d: DepartureRow, t: number): string => {
    if (!fit) return t < now + 60 ? '✕ too soon' : '✕ no gap here';
    const sooner = d.stage === 'notReady' && t < d.earliest ? ', if it can be ready that soon' : '';
    return `${fit === fits[0] ? '✓ fits' : `✓ fits with a tighter window, ${windowText(fit.window)}`}${sooner}`;
  };

  /** The wheels-up time for a place on the ladder. */
  const timeAtY = (d: DepartureRow, clientY: number): number => {
    const top = ladder.current?.getBoundingClientRect().top ?? 0;
    return Math.round(now + (height - BOTTOM - (clientY - top)) / scale - flying(d));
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
    const to = g.from !== null ? Math.round(g.from + (g.y - e.clientY) / scale) : timeAtY(d, e.clientY);
    setDrag({ id: d.id, moved: true, to: over ? snap(to) : null });
  };
  const drop = (d: DepartureRow) => (): void => {
    if (!grab.current) return;
    grab.current = null;
    if (drag?.moved && drag.to !== null) onPlace(d, drag.to);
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
        <h2>Ladder</h2>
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
      <div className="titles"><b>In the air</b><b>Released</b><b>Between each pair</b></div>
      <div className="tl stream" style={{ height }} ref={ladder}>
        <svg width="100%" height={height} aria-hidden="true">
          {ticks.map((t) => <line key={t} x1="25%" x2="36%" y1={y(t)} y2={y(t)} className="tick" />)}
          {bands.map((b) => (
            <rect
              key={`${b.tight} ${b.from}`} x="25%" width="42%" y={y(b.to)} height={Math.max(4, y(b.from) - y(b.to))} className={`opening ${b.tight ? 'tight' : ''}`}
              onClick={(e) => { if (active && active.stage !== 'issued') onPlace(active, snap(timeAtY(active, e.clientY))); }}
            />
          ))}
          <line x1="25%" x2="25%" y1={0} y2={height - BOTTOM} className="axis" />
          <line x1="36%" x2="36%" y1={0} y2={height - BOTTOM} className="axis" />
          {ticks.map((t) => <text key={t} x="30.5%" y={y(t) - 3} className="halo">{utc(t)}</text>)}
          <line x1="0" x2="100%" y1={height - BOTTOM} y2={height - BOTTOM} className="now" />
          {air.map((f, i) => <g key={f.id}><line x1="22.5%" x2="25%" y1={airAt[i]} y2={y(f.at)} className="lead" /><line x1="25%" x2="36%" y1={y(f.at)} y2={y(f.at)} className={`cross ${f.assumed ? 'assumed' : ''}`} /></g>)}
          {ground.map((f, i) => <g key={f.id}><line x1="36%" x2="38.5%" y1={y(f.at)} y2={groundAt[i]} className="lead" /><line x1="25%" x2="36%" y1={y(f.at)} y2={y(f.at)} className="cross dep" /></g>)}
          {gaps.map((g, i) => <svg key={g.trail.id} x="68%" className="over"><path d={`M0 ${y(g.lead.at) - 2}h6V${y(Math.min(g.trail.at, end)) + 2}h-6M6 ${y(g.at)}L14 ${gapAt[i] ?? 0}`} className={`bracket ${g.spareSec < -5 ? 'bad' : ''}`} /></svg>)}
          {drag?.moved && active && drag.to !== null && <line x1="20%" x2="100%" y1={y(drag.to + flying(active))} y2={y(drag.to + flying(active))} className={`ghost ${fit ? 'ok' : 'bad'}`} />}
        </svg>
        {air.map((f, i) => (
          <span key={f.id} className={`eta ${f.assumed ? 'dim' : ''}`} style={{ top: (airAt[i] ?? 0) - LABEL_PX / 2 }}>{f.callsign}{f.assumed && <small> assumed</small>}</span>
        ))}
        {ground.map((f, i) => {
          const d = rowOf(f.id);
          if (!d) return null;
          return (
            <button
              key={f.id} type="button" className={`sta ${chosen === f.id ? 'chosen' : ''}`} style={{ top: (groundAt[i] ?? 0) - LABEL_PX / 2 }} {...grips(d, true)}
              aria-label={`${f.callsign} from ${d.departure}, ${d.holds === 'broken' ? 'released, NO LONGER HOLDS' : 'released'}, wheels up ${utcSeconds(d.release ?? 0)}, crosses ${utcSeconds(f.at)}. Arrow keys move it, Enter confirms`}
            >
              <svg className="mark" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="1" y="1" width="10" height="10" /></svg>{' '}
              <b>{f.callsign}</b> <small>{d.departure} {utcSeconds(d.release ?? 0)}</small>{d.holds === 'broken' && <em> BROKEN</em>}
            </button>
          );
        })}
        {gaps.map((g, i) => (
          <span key={g.trail.id} className={`gap ${g.spareSec < -5 ? 'bad' : ''}`} style={{ top: (gapAt[i] ?? 0) - PAIR_PX / 2 }}>
            <b>{g.nm.toFixed(0)} nm</b>, needs {g.needNm.toFixed(0)}{g.nowNm !== null && <small> (now {g.nowNm.toFixed(0)})</small>}<br />
            <small>{g.spareSec < -5 ? <em>TOO CLOSE by {delay(-g.spareSec)}</em> : roomText(g)}</small>
          </span>
        ))}
        {drag?.moved && active && drag.to !== null && (
          <span className={`tip ${fit ? 'ok' : 'bad'}`} style={{ top: Math.max(0, y(drag.to + flying(active)) - 26) }} role="status">
            {active.callsign} wheels up {utcSeconds(drag.to)}: {verdict(active, drag.to)}
          </span>
        )}
        <b className="nowText" style={{ left: '30.5%' }}>Now {utcSeconds(now)}</b>
      </div>
      </div></div>
      <p className="hint legend">
        <span><i className="key opening" />Gap the picked flight fits</span>
        {tighter[0] && <span><i className="key opening tight" />Fits only with a window of {windowText(tighter[0])}</span>}
      </p>
      <p className="hint">Everyone on the ladder is flying or released. Drag a released flight to move it. Times beside departures are wheels-up{flights.some((f) => f.at > end) ? `. ${flights.filter((f) => f.at > end).length} more cross after ${utc(end)}` : ''}.</p>
    </section>
  );
}
