import { useState } from 'react';
import type { LoadBin } from '@tbfm/engine';
import { utc } from './format.ts';

const HEIGHT = 150;

/** Landings wanted, landings scheduled and the acceptance rate, in 15-minute bins. */
export function LoadChart({ bins }: { bins: LoadBin[] }) {
  const [at, setAt] = useState<number | null>(null);
  const most = Math.max(4, ...bins.flatMap((b) => [b.expected, b.scheduled, b.capacity]));
  const step = [1, 2, 5, 10, 20, 50].find((s) => most / s <= 4) ?? 100;
  const top = Math.ceil((most + step * 0.5) / step) * step;
  const y = (n: number): number => (n / top) * HEIGHT;
  const over = (b: LoadBin): number => Math.ceil(b.expected - b.capacity);
  const worst = bins.reduce<LoadBin | null>((w, b) => (over(b) > Math.max(0, w ? over(w) : 0) ? b : w), null);
  const shown = at === null ? null : bins[at];
  return (
    <section>
      <h2>Demand and capacity</h2>
      <p className="hint" role="status">
        {shown
          ? <>{utc(shown.from)} to {utc(shown.to)}: {shown.expected} expected, {shown.scheduled} scheduled, {shown.waiting} left waiting, room for {shown.capacity.toFixed(1)}.</>
          : worst ? <>Busiest: {utc(worst.from)} to {utc(worst.to)}, <b>{over(worst)} more expected than can land.</b></> : 'Demand stays within the rate for the next 3 hours.'}
      </p>
      <div className="chart">
        <div className="legend" aria-hidden="true">
          <span><i className="key expected" />Expected, by ETA</span>
          <span><i className="key scheduled" />Scheduled</span>
          <span><i className="key capacity" />Acceptance rate</span>
        </div>
        <div className="plot" style={{ height: HEIGHT + 40 }} onMouseLeave={() => setAt(null)}>
          {Array.from({ length: top / step + 1 }, (_, i) => i * step).map((n) => (
            <div key={n} className="grid" style={{ bottom: y(n) + 20 }}><span>{n}</span></div>
          ))}
          <div className="bins">
            {bins.map((b, i) => (
              <button
                key={b.from} type="button" className="bin" onMouseEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)}
                aria-label={`${utc(b.from)}: ${b.expected} expected, ${b.scheduled} scheduled, room for ${b.capacity.toFixed(1)}`}
              >
                <span className="bars" style={{ height: HEIGHT }}>
                  <i className="expected" style={{ height: y(b.expected) }} />
                  <i className="scheduled" style={{ height: y(b.scheduled) }} />
                  <i className="capacity" style={{ bottom: y(b.capacity) }} />
                  {over(b) > 0 && <small style={{ bottom: y(b.expected) + 1 }}>▲{over(b)}</small>}
                </span>
                <span className="tick">{utc(b.from)}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
      <details className="log">
        <summary>As a table, and what is counted</summary>
        <p className="hint">▲ is how many more are expected than the rate allows. Only flights in the air, and departures already released by the flows page, are counted. The first bar is what is left of this quarter hour.</p>
        <div className="scroll">
          <table>
            <thead><tr className="plain"><th>From (UTC)</th><th className="num">Expected</th><th className="num">Scheduled</th><th className="num">Left waiting</th><th className="num">Room for</th></tr></thead>
            <tbody>{bins.map((b) => <tr key={b.from}><td>{utc(b.from)}</td><td className="num">{b.expected}</td><td className="num">{b.scheduled}</td><td className="num">{b.waiting}</td><td className="num">{b.capacity.toFixed(1)}</td></tr>)}</tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
