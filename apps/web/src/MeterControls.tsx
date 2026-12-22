import { useState, type FormEvent } from 'react';
import type { AirportConfig, Settings } from '@tbfm/engine';
import { nextTime, utc } from './format.ts';
import { defaultLanding, type Metering } from './useMetering.ts';

/** Landing direction, rate, extra spacing and closures. Every change is applied at once and logged. */
export function MeterControls({ airport, metering, now }: { airport: AirportConfig; metering: Metering; now: number }) {
  const { settings, setSettings, extraCostSec } = metering;
  const [changeTo, setChangeTo] = useState(airport.landings.find((l) => l.flow !== airport.landings[0]?.flow)?.id ?? '');
  const [changeAt, setChangeAt] = useState('');
  const [block, setBlock] = useState({ point: '*', from: '', to: '' });
  const [current, next] = settings.landings;
  const config = airport.landings.find((l) => l.id === current?.id);
  if (!current || !config) return null;
  const name = (id: string): string => airport.landings.find((l) => l.id === id)?.name ?? id;
  const windowMin = airport.rateWindowMin.value;
  const perWindow = Math.max(1, Math.floor((current.rate * windowMin) / 60));
  const setRate = (rate: number): void => {
    if (rate >= 1 && rate <= 200) setSettings({ ...settings, landings: settings.landings.map((l, i) => (i === 0 ? { ...l, rate } : l)) }, `Arrival rate ${rate} per hour`);
  };
  const flowChange = (e: FormEvent): void => {
    e.preventDefault();
    const at = nextTime(changeAt, now);
    if (at === null) return;
    setSettings({ ...settings, landings: [current, defaultLanding(airport, changeTo, at)] }, `Change to ${name(changeTo)} at ${utc(at)}`);
    setChangeAt('');
  };
  const addBlock = (e: FormEvent): void => {
    e.preventDefault();
    const from = nextTime(block.from, now);
    const to = from === null ? null : nextTime(block.to, from);
    if (from === null || to === null) return;
    const blocked: Settings['blocked'] = [...settings.blocked, { point: block.point, from, to }];
    setSettings({ ...settings, blocked }, `Closed ${block.point === '*' ? 'all runways' : block.point} ${utc(from)} to ${utc(to)}`);
    setBlock({ point: '*', from: '', to: '' });
  };

  return (
    <section className="controls" aria-label="Metering settings">
      <div className="row">
        <label>
          Landing now
          <select value={current.id} onChange={(e) => setSettings({ ...settings, landings: [defaultLanding(airport, e.target.value)] }, `Landing ${name(e.target.value)}`)}>
            {airport.landings.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
        <label>
          Weather
          <select value={Object.entries(config.rates.value).find(([, r]) => r === current.rate)?.[0] ?? ''} onChange={(e) => setRate(config.rates.value[e.target.value] ?? current.rate)}>
            {!Object.values(config.rates.value).includes(current.rate) && <option value="">Own rate</option>}
            {Object.entries(config.rates.value).map(([w, r]) => <option key={w} value={w}>{w}: {r}</option>)}
          </select>
        </label>
        <label>
          Arrivals per hour
          <input type="number" min={1} max={200} value={current.rate} onChange={(e) => setRate(e.target.valueAsNumber)} />
        </label>
        <label>
          Extra spacing (s), provisional
          <input
            type="number" min={0} max={300} value={settings.extraSec}
            onChange={(e) => {
              const extraSec = e.target.valueAsNumber;
              if (extraSec >= 0 && extraSec <= 300) setSettings({ ...settings, extraSec }, `Extra spacing ${extraSec} s`);
            }}
          />
        </label>
      </div>
      <p className="hint">
        At most {perWindow} landings in any {windowMin} minutes, {Math.round((perWindow * 60) / windowMin)} per hour.
        {config.rates.label !== 'DOCUMENTED' && <> <b>These rates are not verified:</b> {config.rates.source}.</>}{' '}
        {extraCostSec === null
          ? ''
          : `The extra spacing adds ${Math.round(extraCostSec)} s to the average landing delay.`}{' '}
        {settings.extraSec === 0 ? 'Extra spacing is off, so any ETA error cuts into the spacing.' : 'The extra spacing is a provisional choice, not based on measured errors.'}
      </p>
      <details>
        <summary>Change of direction and closures{next || settings.blocked.length > 0 ? ' (set)' : ''}</summary>
        {next?.from ? (
          <p>
            Changing to <b>{name(next.id)}</b> at {utc(next.from)}, with no landings for {airport.flowChangeGapMin.value} minutes after.{' '}
            <button type="button" onClick={() => setSettings({ ...settings, landings: [current] }, 'Change of direction cancelled')}>Cancel</button>
          </p>
        ) : (
          <form className="row" onSubmit={flowChange}>
            <label>
              Change to
              <select value={changeTo} onChange={(e) => setChangeTo(e.target.value)}>
                {airport.landings.filter((l) => l.id !== current.id).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </label>
            <label>
              At (UTC, HHMM)
              <input required inputMode="numeric" pattern="([01]\d|2[0-3])[0-5]\d" value={changeAt} onChange={(e) => setChangeAt(e.target.value)} />
            </label>
            <button type="submit">Plan the change</button>
          </form>
        )}
        <form className="row" onSubmit={addBlock}>
          <label>
            Close
            <select value={block.point} onChange={(e) => setBlock({ ...block, point: e.target.value })}>
              <option value="*">All runways</option>
              {config.runways.map((r) => <option key={r} value={`RWY ${r}`}>Runway {r}</option>)}
            </select>
          </label>
          <label>
            From (UTC, HHMM)
            <input required inputMode="numeric" pattern="([01]\d|2[0-3])[0-5]\d" value={block.from} onChange={(e) => setBlock({ ...block, from: e.target.value })} />
          </label>
          <label>
            To
            <input required inputMode="numeric" pattern="([01]\d|2[0-3])[0-5]\d" value={block.to} onChange={(e) => setBlock({ ...block, to: e.target.value })} />
          </label>
          <button type="submit">Close</button>
        </form>
        {settings.blocked.map((b, i) => (
          <p key={i}>
            Closed: {b.point === '*' ? 'all runways' : b.point}, {utc(b.from)} to {utc(b.to)}{' '}
            <button type="button" onClick={() => setSettings({ ...settings, blocked: settings.blocked.filter((x) => x !== b) }, 'Closure removed')}>Remove</button>
          </p>
        ))}
      </details>
    </section>
  );
}
