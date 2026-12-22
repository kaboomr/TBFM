import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { placeText, trailGap, type AirborneRow, type AirportConfig, type DepartureRow, type FlowRule, type Neighbour, type RowCrossing, type Window } from '@tbfm/engine';
import { FlowForm } from './FlowForm.tsx';
import { FlowMap } from './FlowMap.tsx';
import { delay, nextTime, utc, utcSeconds, windowText } from './format.ts';
import { NextRelease } from './NextRelease.tsx';
import { Shell } from './Shell.tsx';
import { StopGo } from './StopGo.tsx';
import { StreamTimeline } from './StreamTimeline.tsx';
import { useNow, type FeedState } from './useFeed.ts';
import { blankRule, WINDOWS, type Flows, type Given, type Preset } from './useFlows.ts';
import { logTime } from './useMetering.ts';
import type { NavState } from './useNav.ts';

const sentence = (r: FlowRule): string => {
  const use = r.centers.length === 0 ? '' : ` ${r.centerUse === 'departs' ? 'leaving from' : r.centerUse === 'transits' ? 'crossing' : 'leaving from or crossing'} ${r.centers.join(', ')},`;
  const when = r.from !== null || r.to !== null ? `, ${r.from === null ? 'now' : utc(r.from)} to ${r.to === null ? 'further notice' : utc(r.to)}` : '';
  const how = { one: '', altitude: ', each altitude band separately', route: ', each route separately', engine: ', jets and props separately' }[r.streams];
  return `To ${r.destinations.join(', ')},${use} ${r.miles} miles in trail at ${placeText(r.place)}${how}${when}`;
};

const gapText = (n: Neighbour | null): ReactNode => (n ? <>{n.nm.toFixed(0)} nm, {(n.sec / 60).toFixed(1)} min<br /><small>{n.callsign}</small></> : '–');
const UNCLEAR = { assumed: 'Space kept (assumed)', open: 'No space kept', included: 'Included by you', excluded: 'Excluded by you' } as const;
const same = (a: Window, b: Window): boolean => a.earlySec === b.earlySec && a.lateSec === b.lateSec;

/** Flow rules, releases, the stream at the place and the map. */
export function FlowsPage({ feed, nav, flows, airports, onDraft, tabs }: {
  feed: FeedState; nav: NavState; flows: Flows; airports: AirportConfig[]; onDraft: (destinations: string[]) => void; tabs: ReactNode;
}) {
  const now = useNow();
  const [editing, setEditing] = useState<Preset | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [none, setNone] = useState<string | null>(null);
  /** The flow on the timeline and map. */
  const [shownId, setShownId] = useState('');
  /** The departure airport on the ladder. */
  const [homeId, setHomeId] = useState('');
  /** A move the controller has asked for but not confirmed. Worked out again at each update. */
  const [asked, setAsked] = useState<{ id: string; at: number } | null>(null);
  /** The flight just released from the ladder. */
  const [done, setDone] = useState<{ id: string; callsign: string; at: number; window: Window; until: number; was: Given | null } | null>(null);
  const { rules, plan, problems, unclear, window, center } = flows;
  const active = rules.filter((r) => r.active);
  const nameOf = (id: string): string => rules.find((r) => r.id === id)?.name ?? '';
  const busy = (r: FlowRule): number => [...(plan?.departures ?? []), ...(plan?.airborne ?? [])].filter((f) => f.crossings.some((c) => c.rule === r.id)).length;
  // Until one is picked, show the one with most flights.
  const shown = active.find((r) => r.id === shownId) ?? active.reduce<Preset | undefined>((most, r) => (!most || busy(r) > busy(most) ? r : most), undefined);
  // A flow that is on is never hidden, whichever center is picked.
  const listed = rules.filter((r) => r.owner === center || r.active);
  const save = (saved: FlowRule): void => {
    const rule: Preset = { ...saved, owner: editing?.owner ?? center };
    const known = rules.some((r) => r.id === rule.id);
    flows.setRules(known ? rules.map((r) => (r.id === rule.id ? rule : r)) : [...rules, rule], `${rule.name}: saved and switched ${rule.active ? 'on' : 'off'}`);
    setEditing(null);
  };
  const departures = plan?.departures ?? [];
  const airborne = plan?.airborne ?? [];
  const broken = departures.filter((d) => d.holds !== 'yes');
  const missed = departures.filter((d) => d.missedAt !== null);
  // Spacing problems of an issued flight are listed with its new time instead.
  const faults = problems.filter((p) => !p.ids.some((id) => broken.some((d) => d.id === id)));
  const lined = (id: string): number | null => flows.line?.departures.find((d) => d.id === id)?.release ?? null;
  // Releases are given for one airport at a time, because each is a different flying time from the place.
  const leaving = departures.filter((d) => d.crossings.some((c) => c.rule === shown?.id));
  const airportsOf = [...new Set(leaving.map((d) => d.departure))].map((a): [string, number] => [a, leaving.filter((d) => d.departure === a).length]).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const airport = airportsOf.some(([a]) => a === homeId) ? homeId : airportsOf[0]?.[0];
  const waiting = departures.filter((d) => d.stage !== 'issued' && d.crossings.some((c) => c.rule === shown?.id) && d.departure === airport).sort((a, b) => Number(a.stage === 'notReady') - Number(b.stage === 'notReady') || (lined(a.id) ?? Infinity) - (lined(b.id) ?? Infinity));
  const running = active.length > 0 && plan !== null;
  const { tryMove } = flows;
  const trial = useMemo(() => (asked && running ? tryMove(asked.id, asked.at) : null), [asked, running, tryMove]);
  const moving = departures.find((d) => d.id === asked?.id);
  /** Give a time, and keep what it had before, so that it can be undone. */
  const give = (d: DepartureRow, row: DepartureRow, at: number, own: Window): void => {
    const issued = flows.flow.issued[d.id];
    flows.give(row, at, own);
    setAsked(null);
    setDone({ id: d.id, callsign: d.callsign, at, window: own, until: now + 30, was: issued ? { issued, landing: flows.landings[d.id] } : null });
  };
  /** Putting a flight in a gap gives it that time at once. Only a time that does not fit asks what to do. */
  const place = (d: DepartureRow, at: number): void => {
    if (flows.flow.issued[d.id]?.at === at) return;
    const found = tryMove(d.id, at);
    if (!found?.exact || !found.row) {
      setDone(null);
      setAsked({ id: d.id, at });
      return;
    }
    give(d, found.row, at, found.window);
    if (d.stage !== 'issued') setOpenId(null);
  };
  const confirmMove = (): void => {
    const to = trial?.row?.release;
    if (moving && trial?.row && to != null) give(moving, trial.row, to, trial.window);
  };
  const undo = (): void => {
    const d = departures.find((x) => x.id === done?.id);
    if (done?.was) flows.putBack(done.id, done.was);
    else if (d) flows.cancel(d);
    setDone(null);
  };
  const miles = Math.max(0, ...active.map((r) => r.miles)) || 20;

  return (
    <Shell
      feed={feed} nav={nav} now={now} tabs={tabs} effective={nav.nav?.effective ?? '…'} title="Flows and releases" subtitle="Miles in trail and departure releases"
      status={[
        { name: 'Release plan', bad: faults.length > 0, value: active.length === 0 ? 'no flow on' : !running ? 'waiting' : faults.length > 0 ? `${faults.length} NOT VALID` : 'Valid' },
        { name: 'Issued releases', bad: broken.length > 0, value: !running ? 'none' : broken.length > 0 ? `${broken.length} need a look` : String(departures.filter((d) => d.stage === 'issued').length) },
        { name: 'Overhead stream', bad: (plan?.tooClose.length ?? 0) > 0, value: !running ? 'none' : (plan?.tooClose.length ?? 0) > 0 ? `${plan?.tooClose.length} too close` : 'OK' },
      ]}
    >
      {(broken.length > 0 || missed.length > 0 || faults.length > 0) && (
        <div className="banner bad" role="alert">
          {broken.map((d) => (
            <p key={d.id}>
              <b>{d.callsign}, released {utcSeconds(d.release ?? 0)}:</b> {d.holds === 'tight' ? `spacing now holds only for a takeoff ${rangeText(d)}` : d.problems.join('. ')}.{' '}
              {d.offer !== null && <button type="button" onClick={() => flows.give(d, d.offer ?? 0)}>Give {utcSeconds(d.offer)} instead</button>}
            </p>
          ))}
          {missed.map((d) => (
            <p key={d.id}>
              <b>{d.callsign} missed its release at {utcSeconds(d.missedAt ?? 0)}.</b> Its slot is free.{' '}
              {d.release !== null && <button type="button" onClick={() => flows.give(d, d.release ?? 0)}>Give {utcSeconds(d.release)}</button>}
            </p>
          ))}
          {faults.map((p) => <p key={p.text}>{p.text}</p>)}
        </div>
      )}
      {plan && plan.tooClose.length > 0 && (
        <div className="banner bad">
          <b>Flying now, and will be too close:</b>
          <ul>
            {plan.tooClose.slice(0, 10).map((t) => (
              <li key={t.rule + t.lead.id + t.trail.id}>
                {t.trail.callsign} is {t.nm.toFixed(0)} nm ({(t.sec / 60).toFixed(1)} min) behind {t.lead.callsign}, {nameOf(t.rule)}. It must lose {delay(t.loseSec)}:{' '}
                {t.slowTo ? `about ${t.slowTo.toKt} kt over the ground instead of ${t.slowTo.fromKt}` : 'slowing down is not enough, so it needs vectors'}.
              </li>
            ))}
          </ul>
          {plan.tooClose.length > 10 && <p>And {plan.tooClose.length - 10} more.</p>}
        </div>
      )}

      <div className="pair setup">
      <section>
        <div className="row head">
          <h2>Flows</h2>
          <label>Center<select value={center} onChange={(e) => flows.setCenter(e.target.value)}>
            {Object.keys(nav.nav?.centers ?? { [center]: 0 }).map((c) => { const n = rules.filter((r) => r.owner === c).length; return <option key={c} value={c}>{c}{n > 0 ? ` (${n} saved)` : ''}</option>; })}
          </select></label>
          {!editing && <button type="button" onClick={() => setEditing(blankRule(`flow-${Math.round(now * 1000)}`, center))}>New flow</button>}
        </div>
        {listed.length === 0 && <p className="empty">No flows saved for {center} yet. Make one with New flow.</p>}
        {listed.map((r) => (
          <div key={r.id} className="rule">
            <label className="check">
              <input type="checkbox" checked={r.active} onChange={() => flows.setRules(rules.map((x) => (x.id === r.id ? { ...x, active: !x.active } : x)), `${r.name}: switched ${r.active ? 'off' : 'on'}`)} />
              <span><b>{r.name}</b>{r.owner === center ? '' : ` (${r.owner})`}. {sentence(r)}{r.id.startsWith('example') ? ' (example, not a real restriction)' : ''}{r.reason ? `. ${r.reason}` : ''}</span>
            </label>
            <span className="row">
              <MilesInput key={r.miles} rule={r} onSet={(miles) => flows.setRules(rules.map((x) => (x.id === r.id ? { ...x, miles } : x)), `${r.name}: ${miles} miles in trail`)} />
              <button type="button" aria-label={`Edit ${r.name}`} onClick={() => setEditing(r)}>Edit</button>
              {!r.active && <button type="button" onClick={() => flows.setRules(rules.filter((x) => x.id !== r.id), `${r.name}: deleted`)} aria-label={`Delete ${r.name}`}>Delete</button>}
            </span>
          </div>
        ))}
        {editing && <FlowForm key={editing.id} rule={editing} flows={flows} nav={nav.nav} now={now} onDraft={onDraft} onSave={save} onCancel={() => setEditing(null)} />}
      </section>

      <div>
      <div className="controls">
        <div className="row">
          <label>
            Release window, provisional
            <select value={WINDOWS.findIndex((w) => same(w, window))} onChange={(e) => { const w = WINDOWS[Number(e.target.value)]; if (w) flows.setWindow({ earlySec: w.earlySec, lateSec: w.lateSec }, `Release window ${w.name}`); }}>
              {WINDOWS.map((w, i) => <option key={w.name} value={i}>{w.name}: {lostText(w, miles)}</option>)}
            </select>
          </label>
          <label>
            Usual taxi time (min), our guess
            <input type="number" min={0} max={90} value={flows.taxiMin.default ?? 0} onChange={(e) => { const v = e.target.valueAsNumber; if (v >= 0 && v <= 90) flows.setTaxi({ ...flows.taxiMin, default: v }, `Usual taxi time ${v} min`); }} />
          </label>
          {airports.map((a) => (
            <label key={a.icao} className="check">
              <input type="checkbox" checked={flows.metered.includes(a.icao)} onChange={() => { const on = flows.metered.includes(a.icao); flows.setMetered(on ? flows.metered.filter((x) => x !== a.icao) : [...flows.metered, a.icao], `Arrival metering at ${a.icao} ${on ? 'no longer applies' : 'also applies'} to releases`); }} />
              <span>Also meet arrival times at {a.icao}</span>
            </label>
          ))}
        </div>
        <p className="hint">
          Percentages are the capacity lost between two departures in a row at {miles} miles and 450 kt. Gaps beside overflights lose less.{' '}
          <b>The chance that spacing holds is not shown,</b> because our errors have not been measured yet.
        </p>
      </div>
      </div>
      </div>

      {active.length > 0 && !running && (
        <p className="empty" role="status">
          {feed.tracker.publishedAt > 0 && nav.nav && !flows.settled ? 'Waiting for a second position from each flight, to learn which way it is going. 15 to 30 seconds. Issued releases are kept.' : 'Loading…'}
        </p>
      )}
      {trial && moving && asked && (
        <div className={`banner ${trial.exact ? '' : 'bad'}`} role="alert">
          {trial.exact
            ? <p><b>Move {moving.callsign} to wheels up {utcSeconds(asked.at)}, {windowText(trial.window)}?</b> {crossText(trial.row, nameOf)}</p>
            : trial.problems.map((p) => <p key={p}><b>{p}.</b></p>)}
          {trial.row && !trial.exact && <p>{crossText(trial.row, nameOf)}</p>}
          {trial.moved.length > 0 && <p>This also moves {trial.moved.map((x) => `${x.callsign} from ${utcSeconds(x.from)} to ${utcSeconds(x.to)}`).join(', ')}.</p>}
          {moving.stage === 'issued' && <p>{moving.callsign} already has {utcSeconds(moving.release ?? 0)}. You must give the pilot the new time.</p>}
          <div className="row">
            {trial.row && <button type="button" onClick={confirmMove}>{moving.stage === 'issued' ? 'Give' : 'Release at'} {utcSeconds(trial.row.release ?? 0)}</button>}
            <button type="button" onClick={() => setAsked(null)}>Leave it as it is</button>
          </div>
        </div>
      )}
      {done && done.until > now && departures.some((d) => d.id === done.id && d.stage === 'issued' && d.release === done.at) && (
        <div className="banner ok" role="status">
          <b>{done.callsign} {done.was ? `moved from ${utcSeconds(done.was.issued.at)} to` : 'released:'} wheels up {utcSeconds(done.at)}, {windowText(done.window)}.</b> Tell the pilot{done.was ? ' the new time' : ''}.{' '}
          <button type="button" onClick={undo}>Undo</button>
        </div>
      )}
      {running && shown && (
        <div className="split">
          <div>
            {active.length > 1 && (
              <label className="pick">Flow on the timeline and map<select value={shown.id} onChange={(e) => setShownId(e.target.value)}>{active.map((r) => <option key={r.id} value={r.id}>{r.name} ({busy(r)})</option>)}</select></label>
            )}
            <StreamTimeline
              key={shown.id} plan={flows.ladder ?? plan} airport={airport} airports={airportsOf} onAirport={setHomeId} waiting={waiting} rule={shown} window={window} tighter={flows.tighter} now={now} chosen={openId}
              fitsFor={flows.fitsFor} onChoose={(id) => setOpenId(openId === id ? null : id)} onPlace={place}
            />
          </div>
          <div>
          {airport !== undefined && <StopGo key={shown.id} airport={airport} airports={airportsOf} onAirport={setHomeId} flows={flows} rule={shown} now={now} chosen={openId} onChoose={setOpenId} />}
          <NextRelease flows={flows} tracker={feed.tracker} now={now} nameOf={nameOf} />
          <section>
            <h2>Releases <span className="count">{departures.length}</span></h2>
            {departures.length === 0 ? <p className="empty">No matching flight is on the ground.</p> : (
              <div className="scroll" tabIndex={0} role="region" aria-label="Departures">
                <table>
                  <thead>
                    <tr className="plain">
                      <th>Callsign</th><th>To</th><th className="num">Ready</th><th className="num">Release, window</th><th className="num">Countdown</th><th className="num">Delay</th>
                      <th>Status</th><th>Next step</th><th>Crosses</th><th>Ahead</th><th>Behind</th>
                    </tr>
                  </thead>
                  {[...new Set(departures.map((d) => d.departure))].sort().map((home) => (
                    <tbody key={home}>
                      <tr className="group"><th colSpan={11} scope="rowgroup">{home} <span className="count">{departures.filter((d) => d.departure === home).length}</span></th></tr>
                      {departures.filter((d) => d.departure === home).map((d) => (
                        <Fragment key={d.id}>
                          <tr className={`${d.holds === 'yes' ? '' : 'broken'} ${openId === d.id ? 'opened' : ''}`}>
                            <td><button type="button" className="open" aria-expanded={openId === d.id} onClick={() => setOpenId(openId === d.id ? null : d.id)}><b>{d.callsign}</b></button></td>
                            <td>{d.arrival}</td>
                            <td className="num">{d.readyAt === null ? '–' : utcSeconds(d.readyAt)}</td>
                            <td className="num">
                              {d.release === null ? 'none' : d.stage === 'notReady' ? <>next {utcSeconds(d.release)}<br /><small>{lined(d.id) === null || lined(d.id) === d.release ? '' : `suggested ${utcSeconds(lined(d.id) ?? 0)}, `}not held</small></> : (
                                <><b>{utcSeconds(d.release)}</b><br /><small>{utcSeconds(d.release - d.window.earlySec)} to {utcSeconds(d.release + d.window.lateSec)}</small></>
                              )}
                            </td>
                            <td className="num">{countdown(d, now)}</td>
                            <td className="num">{d.delaySec === null ? '–' : delay(d.delaySec)}</td>
                            <td className="state">{stateText(d)}{d.cautions.length > 0 && <div className="caution">Check {[...new Set(d.cautions.map((c) => c.callsign))].join(', ')}: might conflict</div>}</td>
                            <td><Next d={d} flows={flows} now={now} /></td>
                            <Crossings list={d.crossings} nameOf={nameOf} />
                          </tr>
                          {openId === d.id && <tr className="details"><td colSpan={11}><Details d={d} flows={flows} now={now} nameOf={nameOf} onMove={place} /></td></tr>}
                        </Fragment>
                      ))}
                    </tbody>
                  ))}
                </table>
              </div>
            )}
          </section>

      {unclear.length > 0 && (
        <section>
          <h2>Might be in a flow <span className="count">{unclear.length}</span></h2>
          <p className="hint">
            Space is kept for those in the air that should pass close to the place, until you decide. They are marked <b>assumed</b>.
            No space is kept for the rest, but a release they could conflict with has a warning.
          </p>
          <div className="scroll">
            <table>
              <thead><tr className="plain"><th>Callsign</th><th>From, to</th><th>Flow</th><th>Now</th><th>Decide</th><th>Why it is not clear</th></tr></thead>
              <tbody>
                {unclear.map((u) => (
                  <tr key={u.id + u.rule}>
                    <td><b>{u.callsign}</b></td><td>{u.departure} {u.arrival}</td><td>{nameOf(u.rule)}</td>
                    <td className="state">{UNCLEAR[u.status]}</td>
                    <td>
                      <span className="row tight">
                        <button type="button" aria-pressed={u.status === 'included'} disabled={!u.canInclude} title={u.canInclude ? undefined : 'It has no predicted path past the place'} onClick={() => flows.choose(u, u.status === 'included' ? null : 'include')}>Include</button>
                        <button type="button" aria-pressed={u.status === 'excluded'} onClick={() => flows.choose(u, u.status === 'excluded' ? null : 'exclude')}>Exclude</button>
                      </span>
                    </td>
                    <td className="notes">{u.reason}{u.airborne ? '' : '. On the ground'}{u.canInclude ? '' : '. No predicted path past the place, so space cannot be kept'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
          {nav.nav && <FlowMap key={shown.id} rule={shown} plan={plan} flights={flows.flights} nav={nav.nav} window={window} now={now} chosen={openId} onChoose={setOpenId} />}

          <section>
            <h2>Overhead stream <span className="count">{airborne.length}</span></h2>
            {airborne.length === 0 ? <p className="empty">No matching flight is in the air.</p> : (
              <div className="scroll" tabIndex={0} role="region" aria-label="Overhead stream">
                <table>
                  <thead><tr className="plain"><th>Callsign</th><th>From</th><th>To</th><th>Crosses</th><th>Ahead</th><th>Behind</th><th>Notes</th></tr></thead>
                  <tbody>
                    {airborne.map((f) => (
                      <tr key={f.id} className={plan.tooClose.some((t) => t.trail.id === f.id) ? 'broken' : ''}>
                        <td><b>{f.callsign}</b>{f.assumed && <><br /><small>assumed</small></>}</td><td>{f.departure}</td><td>{f.arrival}</td>
                        <Crossings list={f.crossings} nameOf={nameOf} />
                        <td className="notes">
                          {airborneNotes(f)}{' '}
                          {f.sta !== null ? (
                            <button type="button" className="open" onClick={() => flows.control(f, { sta: undefined }, 'no longer has a time')}>Take the time away</button>
                          ) : plan.tooClose.some((t) => t.trail.id === f.id) && f.crossings[0] && (
                            <button type="button" className="open" onClick={() => setNone(flows.giveAirborne(f, f.crossings[0]?.rule ?? '') ? null : f.id)}>Give it a time</button>
                          )}
                          {none === f.id && ' No time fits within 20 minutes.'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          </div>
        </div>
      )}

      {!running && unclear.length > 0 && <p className="empty">{unclear.length} flights might be in a flow. They are listed once the plan is ready.</p>}
      {flows.log.length > 0 && (
        <details className="log">
          <summary>What has changed ({flows.log.length})</summary>
          <ul>{flows.log.map((e, i) => <li key={flows.log.length - i}>{e.at ? logTime(e) : ''} {e.text}</li>)}</ul>
        </details>
      )}
    </Shell>
  );
}

function lostText(w: Window, miles: number): string {
  const plain = trailGap(miles, 450, 450);
  return `${Math.round((100 * (w.earlySec + w.lateSec)) / (plain + w.earlySec + w.lateSec))}% fewer`;
}

function rangeText(d: DepartureRow): string {
  if (!d.safe || d.release === null) return '';
  const from = Math.max(d.safe[0], d.release - d.window.earlySec);
  const to = Math.min(d.safe[1], d.release + d.window.lateSec);
  return `from ${utcSeconds(from)} to ${utcSeconds(to)}`;
}

function countdown(d: DepartureRow, now: number): ReactNode {
  if (d.release === null || d.stage === 'notReady') return '–';
  if (now < d.release - d.window.earlySec) return delay(d.release - now);
  const left = d.release + d.window.lateSec - now;
  return left >= 0 ? <b>GO, {delay(left)} left</b> : 'window over';
}

function crossText(d: DepartureRow | null, nameOf: (id: string) => string): string {
  return (d?.crossings ?? []).map((c) => `Crosses ${utcSeconds(c.at)} for ${nameOf(c.rule)}${c.ahead ? `, ${c.ahead.nm.toFixed(0)} nm behind ${c.ahead.callsign}` : ''}${c.behind ? `, ${c.behind.nm.toFixed(0)} nm ahead of ${c.behind.callsign}` : ''}.`).join(' ');
}

function stateText(d: DepartureRow): string {
  if (d.stage === 'issued') return d.holds === 'yes' ? 'Released' : d.holds === 'tight' ? 'Released, part of the window lost' : 'Released, NO LONGER HOLDS';
  if (d.missedAt !== null) return 'Missed its release';
  return d.stage === 'ready' ? 'Ready, slot held' : d.stage === 'exempt' ? 'Never delayed' : 'Not ready';
}

function airborneNotes(f: AirborneRow): string {
  const out: string[] = [];
  if (f.lost) out.push('Disconnected.');
  if (f.sta !== null) out.push(`Given ${utcSeconds(f.sta)} by you.`);
  if (f.released?.tookOffAt !== undefined) {
    const first = f.crossings[0];
    const planned = first && f.released.crossings[first.rule];
    const off = first && planned !== undefined ? first.at - planned : 0;
    out.push(`Released at ${utcSeconds(f.released.at)}, seen airborne ${utcSeconds(f.released.tookOffAt)}.`, Math.abs(off) < 10 ? 'On its time.' : `${delay(Math.abs(off))} ${off > 0 ? 'behind' : 'ahead of'} its time.`);
  }
  return out.join(' ');
}

function Crossings({ list, nameOf }: { list: RowCrossing[]; nameOf: (id: string) => string }) {
  const lines = (show: (c: RowCrossing) => ReactNode): ReactNode => list.map((c) => <div key={c.rule}>{show(c)}</div>);
  return (
    <>
      <td>{lines((c) => <>{utcSeconds(c.at)}<br /><small>{nameOf(c.rule)}</small></>)}</td>
      <td>{lines((c) => gapText(c.ahead))}</td>
      <td>{lines((c) => gapText(c.behind))}</td>
    </>
  );
}

/** Change the miles while the flow runs. Issued times stay, and those that no longer fit are listed at the top. */
function MilesInput({ rule, onSet }: { rule: FlowRule; onSet: (miles: number) => void }) {
  const [text, setText] = useState(String(rule.miles));
  const miles = Number(text);
  const ok = miles > 0 && miles <= 200;
  return (
    <form className="row tight" onSubmit={(e) => { e.preventDefault(); if (ok) onSet(miles); }}>
      <label className="check">Miles<input type="number" min={1} max={200} step="any" value={text} aria-label={`Miles in trail for ${rule.name}`} onChange={(e) => setText(e.target.value)} /></label>
      {text !== String(rule.miles) && <button type="submit" disabled={!ok}>Set</button>}
    </form>
  );
}

/** The one or two buttons a controller needs next. */
function Next({ d, flows, now }: { d: DepartureRow; flows: Flows; now: number }) {
  const button = (text: string, act: () => void): ReactNode => <button type="button" onClick={act}>{text}</button>;
  return (
    <span className="row tight">
      {d.stage === 'notReady' && button('Ready now', () => flows.control(d, { readyAt: now }, 'is ready'))}
      {(d.stage === 'ready' || d.stage === 'exempt') && d.release !== null && button('Release', () => flows.give(d, d.release ?? 0))}
      {d.stage === 'issued' && button('Cancel release', () => flows.cancel(d))}
      {d.stage === 'issued' && d.offer !== null && button(`Give ${utcSeconds(d.offer)}`, () => flows.give(d, d.offer ?? 0))}
    </span>
  );
}

function Details({ d, flows, now, nameOf, onMove }: { d: DepartureRow; flows: Flows; now: number; nameOf: (id: string) => string; onMove: (d: DepartureRow, wheelsUp: number) => void }) {
  const control = flows.flow.controls[d.id] ?? {};
  const { fitsFor } = flows;
  const gaps = useMemo(() => fitsFor(d.id)[0]?.ranges ?? [], [fitsFor, d.id]);
  const [ready, setReady] = useState('');
  const [hold, setHold] = useState('');
  const settle = (text: string, use: (t: number) => void) => (e: React.FormEvent): void => {
    e.preventDefault();
    const t = nextTime(text, now);
    if (t !== null) use(t);
  };
  const where = (n: Neighbour): string => (Math.abs(n.spareNm) < 1 ? 'at the place itself' : `${Math.abs(n.spareNm).toFixed(0)} nm ${n.spareNm > 0 ? 'before it, where they share a route' : 'past it'}`);
  return (
    <>
      {d.why && <p>Not earlier because: {d.why}.</p>}
      {d.problems.map((p) => <p key={p}>{p}.</p>)}
      {d.cautions.map((c) => <p key={c.rule + c.id} className="caution">{c.text}. Include or exclude it under “Might be in a flow”.</p>)}
      {d.landing && <p>Landing time held at {d.arrival}: {utcSeconds(d.landing.at)} on runway {d.landing.runway}.</p>}
      {d.crossings.flatMap((c) => ([['behind', c.ahead], ['ahead of', c.behind]] as const).flatMap(([side, n]) => (n ? [
        <p key={c.rule + side}>{nameOf(c.rule)}: {n.nm.toFixed(1)} nm ({delay(n.sec)}) {side} {n.callsign}. Tightest {where(n)}, with {delay(n.spareSec)} to spare.</p>,
      ] : [])))}
      {d.stage !== 'issued' && (
        <div className="row">
          <form className="row" onSubmit={settle(ready, (t) => flows.control(d, { readyAt: t }, `ready at the gate at ${utc(t)}`))}>
            <label>Ready at the gate (UTC, HHMM)<input required inputMode="numeric" value={ready} placeholder={control.readyAt ? utc(control.readyAt) : ''} onChange={(e) => setReady(e.target.value)} /></label>
            <button type="submit">Set</button>
          </form>
          <label>
            Taxi time (min)
            <input type="number" min={0} max={90} value={control.taxiMin ?? flows.taxiMin[d.departure] ?? flows.taxiMin.default ?? 0} onChange={(e) => { const v = e.target.valueAsNumber; if (v >= 0 && v <= 90) flows.control(d, { taxiMin: v }, `taxi time ${v} min`); }} />
          </label>
          <label>
            Runway, if known
            <input value={control.runway ?? ''} maxLength={3} onChange={(e) => flows.control(d, { runway: e.target.value.toUpperCase() || undefined }, `runway ${e.target.value.toUpperCase() || 'not set'}`)} />
          </label>
          <form className="row" onSubmit={settle(hold, (t) => flows.control(d, { notBefore: t }, `slot held from ${utcSeconds(t)}`))}>
            <label>Hold a slot, wheels up no earlier than<input required inputMode="numeric" value={hold} placeholder="HHMM or HHMMSS" onChange={(e) => setHold(e.target.value)} /></label>
            <button type="submit">Hold</button>
          </form>
          <button type="button" aria-pressed={control.first ?? false} onClick={() => flows.control(d, { first: !control.first }, control.first ? 'back in the normal order' : 'goes first')}>{control.first ? 'Back to normal order' : 'Put first'}</button>
          {(control.readyAt !== undefined || control.notBefore !== undefined) && <button type="button" onClick={() => flows.control(d, { readyAt: undefined, notBefore: undefined }, 'not ready, slot given up')}>Not ready after all</button>}
        </div>
      )}
      {gaps.length > 0 && (
        <div className="row">
          <span className="hint">{d.stage === 'issued' ? 'Move it to another gap:' : 'Release it in a gap:'}</span>
          {gaps.slice(0, 6).map(([from, to]) => (
            <button key={from} type="button" onClick={() => onMove(d, Math.ceil(from))}>{utcSeconds(from)}{to === Infinity ? ' or later' : ` to ${utcSeconds(to)}`}</button>
          ))}
        </div>
      )}
    </>
  );
}
