import { useState } from 'react';
import type { TrackerState } from '@tbfm/engine';
import { delay, utcSeconds } from './format.ts';
import type { Flows } from './useFlows.ts';

/** "When can I go?" for a flight that calls ready. The answer is already worked out, so it is there at once. */
export function NextRelease({ flows, tracker, now, nameOf }: { flows: Flows; tracker: TrackerState; now: number; nameOf: (id: string) => string }) {
  const [text, setText] = useState('');
  const callsign = text.trim().toUpperCase();
  const waiting = (flows.plan?.departures ?? []).filter((d) => d.stage !== 'issued');
  const row = flows.plan?.departures.find((d) => d.callsign === callsign);
  const answer = (): React.ReactNode => {
    if (callsign === '') return <p className="hint">Type or pick a callsign.</p>;
    if (row?.stage === 'issued') return <p>Already released: <b>{utcSeconds(row.release ?? 0)}</b>.</p>;
    if (row && row.release === null) return <p className="caution">No time can be found that keeps every rule.</p>;
    if (row && row.release !== null) {
      const c = row.crossings[0];
      return (
        <>
          <p className="answer">
            <strong>{utcSeconds(row.release)}</strong> wheels up, in {delay(row.release - now)}. Window {utcSeconds(row.release - row.window.earlySec)} to {utcSeconds(row.release + row.window.lateSec)}.
          </p>
          <p className="hint">
            {c && `Crosses at ${utcSeconds(c.at)} for ${nameOf(c.rule)}${c.ahead ? `, ${c.ahead.nm.toFixed(0)} nm behind ${c.ahead.callsign}` : ''}${c.behind ? `, ${c.behind.nm.toFixed(0)} nm ahead of ${c.behind.callsign}` : ''}. `}
            {row.why ? `Not earlier because: ${row.why}.` : 'This is as early as it can be ready.'}
          </p>
          {row.cautions.map((x) => <p key={x.rule + x.id} className="caution">{x.text}.</p>)}
          <div className="row">
            {row.stage === 'notReady' && <button type="button" onClick={() => flows.control(row, { readyAt: now }, 'is ready')}>Hold this slot for {row.callsign}</button>}
            <button type="button" onClick={() => flows.give(row, row.release ?? 0)}>Release {row.callsign} at {utcSeconds(row.release)}</button>
          </div>
        </>
      );
    }
    const maybe = flows.unclear.find((u) => u.callsign === callsign);
    if (maybe) return <p className="caution">{callsign} might be in {nameOf(maybe.rule)}: {maybe.reason}. Include or exclude it below first.</p>;
    const track = Object.values(tracker.tracks).find((t) => t.report.callsign === callsign);
    if (!track) return <p className="hint">{callsign} is not connected.</p>;
    if (track.hasFlown) return <p className="hint">{callsign} is already flying.</p>;
    return <p>{callsign}{track.report.plan ? ` to ${track.report.plan.arrival || 'no destination'}` : ', with no flight plan,'} is not in any flow that is on. <b>No release time is needed for these flows.</b></p>;
  };
  return (
    <section className="next" aria-label="Next available release">
      <div className="row head">
        <h2>Next available release</h2>
        <label>Callsign<input list="waiting" value={text} autoComplete="off" onChange={(e) => setText(e.target.value)} /></label>
        <datalist id="waiting">{waiting.map((d) => <option key={d.id} value={d.callsign}>{d.departure} to {d.arrival}</option>)}</datalist>
      </div>
      <div role="status">{answer()}</div>
    </section>
  );
}
