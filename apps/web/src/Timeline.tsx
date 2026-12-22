import { useState } from 'react';
import { absorbOf, spread, VIEW, type Absorb, type AirportConfig, type SlotState } from '@tbfm/engine';
import { utc, utcSeconds } from './format.ts';
import type { Metering } from './useMetering.ts';

const LABEL_PX = 18;
const BOTTOM = 26;
const RUNWAYS = 'All runways';

/** Shown in words and by the kind of line too, never by colour alone. */
const ABSORB: Record<Absorb, string> = { none: 'on time', speed: 'slow down', vectors: 'slow down and vectors', hold: 'needs a hold' };

/** Hollow: may change. Half full: order frozen. A full square: frozen. */
const Mark = ({ state }: { state: SlotState }) => (
  <svg className="mark" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    {state === 'frozen' ? <rect x="1" y="1" width="10" height="10" /> : <circle cx="6" cy="6" r="4.5" className="ring" />}
    {state === 'sequenceFrozen' && <path d="M6 1.5a4.5 4.5 0 0 0 0 9z" />}
  </svg>
);

/** Where the ETA and scheduled time of each flight meet the clock. "Now" is at the bottom. */
export function Timeline({ airport, metering, now, chosen, onChoose }: {
  airport: AirportConfig; metering: Metering; now: number; chosen: string | null; onChoose: (id: string) => void;
}) {
  const [place, setPlace] = useState(RUNWAYS);
  const [minutes, setMinutes] = useState(60);
  const { slots } = metering.schedule;
  const inUse = [...new Set(metering.settings.landings.flatMap((l) => airport.landings.find((c) => c.id === l.id)?.runways ?? []))].map((r) => `RWY ${r}`);
  const fixes = [...new Set(slots.flatMap((s) => (s.meterFix ? [s.meterFix] : [])))].sort();
  const places = [RUNWAYS, ...inUse, ...fixes];
  const here = places.includes(place) ? place : RUNWAYS;
  const end = now + minutes * 60;

  const items = slots.flatMap((s) => {
    const stop = here === RUNWAYS ? s.stops.at(-1) : s.stops.find((x) => x.point === here);
    return stop ? [{ s, eta: Math.max(stop.eta, now), sta: Math.max(stop.sta, now), delay: stop.sta - stop.eta, how: absorbOf(s, now) }] : [];
  });
  const left = items.filter((i) => i.eta <= end).sort((a, b) => a.eta - b.eta);
  const right = items.filter((i) => i.sta <= end).sort((a, b) => a.sta - b.sta);
  const height = Math.max(620, LABEL_PX * (Math.max(left.length, right.length) + 2)) + BOTTOM;
  const y = (t: number): number => height - BOTTOM - ((t - now) / (minutes * 60)) * (height - BOTTOM - 10);
  /** Label places, counted up from the clock. */
  const labels = (times: number[]): number[] => spread(times.map((t) => -y(t)), LABEL_PX, BOTTOM + LABEL_PX / 2 - height, -LABEL_PX / 2).map((v) => -v);
  const leftAt = labels(left.map((i) => i.eta));
  const rightAt = labels(right.map((i) => i.sta));
  const ticks = Array.from({ length: Math.ceil(minutes / 5) + 1 }, (_, i) => (Math.ceil(now / 300) + i) * 300).filter((t) => t <= end);
  const freeze = metering.context.airport.freeze;
  const lines = here === RUNWAYS || here.startsWith('RWY') ? [] : [
    { t: now + freeze.staMin.value * 60, text: 'times freeze' },
    { t: now + (freeze.staMin.value + freeze.sequenceMin.value) * 60, text: 'order freezes' },
  ].filter((l) => l.t < end);
  const minutesOf = (sec: number): string => {
    const m = Math.round(sec / 60);
    return `${m > 0 ? '+' : ''}${m} min`;
  };

  return (
    <section className="timeline" aria-label="Arrival timeline">
      <div className="row head">
        <h2>Timeline</h2>
        <label>Place<select value={here} onChange={(e) => setPlace(e.target.value)}>{places.map((p) => <option key={p} value={p}>{p.replace('RWY', 'Runway')}</option>)}</select></label>
        <label>Next<select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>{[30, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{m} minutes</option>)}</select></label>
      </div>
      <div className="scroll" tabIndex={0} role="region" aria-label="Timeline"><div className="wide">
      <div className="titles"><b>ETA</b><b>Scheduled, delay</b></div>
      <div className="tl" style={{ height }}>
        <svg width="100%" height={height} aria-hidden="true">
          {ticks.map((t) => (
            <g key={t}>
              <line x1="30%" x2="46%" y1={y(t)} y2={y(t)} className="tick" />
            </g>
          ))}
          {lines.map((l) => (
            <g key={l.text}>
              <line x1="0" x2="100%" y1={y(l.t)} y2={y(l.t)} className="freeze" />
              <text x="38%" y={y(l.t) + 12} className="halo">{l.text}</text>
            </g>
          ))}
          <line x1="30%" x2="30%" y1={0} y2={height - BOTTOM} className="axis" />
          <line x1="46%" x2="46%" y1={0} y2={height - BOTTOM} className="axis" />
          <line x1="0" x2="100%" y1={height - BOTTOM} y2={height - BOTTOM} className="now" />
          {items.filter((i) => i.eta <= end).map((i) => <line key={i.s.id} x1="30%" x2="46%" y1={y(i.eta)} y2={y(i.sta)} className={`join ${i.how} ${chosen === i.s.id ? 'chosen' : ''}`} />)}
          {ticks.map((t) => <text key={t} x="38%" y={y(t) - 3} className="halo">{utc(t)}</text>)}
          {left.map((i, n) => <line key={`l${i.s.id}`} x1="28%" x2="30%" y1={leftAt[n]} y2={y(i.eta)} className="lead" />)}
          {right.map((i, n) => <line key={`r${i.s.id}`} x1="46%" x2="49%" y1={y(i.sta)} y2={rightAt[n]} className="lead" />)}
        </svg>
        {left.map((i, n) => (
          <span key={i.s.id} className={`eta ${chosen === i.s.id ? 'chosen' : ''}`} style={{ top: (leftAt[n] ?? 0) - LABEL_PX / 2 }}>
            {i.s.callsign} <small>{utcSeconds(i.eta)}</small>
          </span>
        ))}
        {right.map((i, n) => (
          <button
            key={i.s.id} type="button" className={`sta ${i.how} ${chosen === i.s.id ? 'chosen' : ''}`} style={{ top: (rightAt[n] ?? 0) - LABEL_PX / 2 }} onClick={() => onChoose(i.s.id)}
            aria-label={`${i.s.callsign}, scheduled ${utcSeconds(i.sta)}, delay ${minutesOf(i.delay)}, ${ABSORB[i.how]}, ${i.s.state === 'frozen' ? 'frozen' : i.s.state === 'sequenceFrozen' ? 'order frozen' : 'planned'}`}
          >
            <Mark state={i.s.state} /> {utcSeconds(i.sta)} <b>{i.s.callsign}</b>{here === RUNWAYS && <small> {i.s.runway}</small>} {i.how === 'hold' ? <em>{minutesOf(i.delay)} HOLD</em> : Math.abs(i.delay) >= VIEW.onTimeSec && <small>{minutesOf(i.delay)}</small>}
          </button>
        ))}
        <b className="nowText">Now {utcSeconds(now)}</b>
      </div>
      </div></div>
      <p className="hint legend">
        <span><Mark state="planned" /> may still change</span><span><Mark state="sequenceFrozen" /> order frozen</span><span><Mark state="frozen" /> frozen</span>
        {(['none', 'speed', 'vectors', 'hold'] as const).map((k) => <span key={k}><svg width="26" height="8" aria-hidden="true"><line x1="0" x2="26" y1="4" y2="4" className={`join ${k}`} /></svg> {ABSORB[k]}</span>)}
      </p>
      {items.length > right.length && <p className="hint">{items.length - right.length} more after {utc(end)}.</p>}
    </section>
  );
}

