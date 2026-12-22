import { useState, type KeyboardEvent, type PointerEvent } from 'react';
import { airportPosition, bearingDeg, distanceAt, placeAt, placesNamed, placeText, streamAt, type FlowFlight, type FlowPlan, type FlowRule, type LatLon, type NavData, type Window } from '@tbfm/engine';
import { isExample } from './useFlows.ts';
import { useWidth } from './useWidth.ts';

type Point = [x: number, y: number];
interface View {
  /** Miles from the middle of the first view. */
  x: number;
  y: number;
  zoom: number;
}
const HOME: View = { x: 0, y: 0, zoom: 1 };

/**
 * One flow on a flat map: center boundaries, the place, the routes that match and the spacing
 * now. Drawn from FAA data, with no map service. Flat, so distances far from the middle are only roughly right.
 */
export function FlowMap({ rule, plan, flights, nav, window, now, chosen, onChoose }: {
  rule: FlowRule; plan: FlowPlan; flights: FlowFlight[]; nav: NavData; window: Window; now: number; chosen: string | null; onChoose: (id: string) => void;
}) {
  const [ref, width] = useWidth<HTMLDivElement>(800);
  const [view, setView] = useState(HOME);
  const [from, setFrom] = useState<{ x: number; y: number; view: View } | null>(null);
  const centers = nav.centers ?? {};
  const height = Math.round(Math.min(620, Math.max(320, width * 0.62)));

  const mine = flights.flatMap((f) => {
    const match = f.matches.find((m) => m.rule === rule.id);
    const row = plan.departures.find((d) => d.id === f.id);
    return match ? [{ f, match, row, path: f.path(row?.release ?? now) }] : [];
  });
  const named = rule.place.kind === 'fix' ? rule.place.at ?? placesNamed(rule.place.fix, nav)[0] : undefined;
  const goals = rule.destinations.flatMap((icao) => { const at = airportPosition(nav, icao); return at ? [{ icao, at }] : []; });
  const shown = rule.centers.map((c) => centers[c]?.high ?? []);
  const corners: LatLon[] = shown.flatMap((ring) => ring.flatMap((lat, i) => (i % 2 === 0 ? [{ lat, lon: ring[i + 1] ?? 0 }] : [])));
  const focus = [...corners, ...goals.map((g) => g.at), ...(named ? [named] : []), ...mine.map((m) => m.match.position)];
  const range = (pick: (p: LatLon) => number): [number, number] => (focus.length > 0 ? [Math.min(...focus.map(pick)), Math.max(...focus.map(pick))] : [30, 40]);
  const [south, north] = range((p) => p.lat);
  const [west, east] = range((p) => p.lon);
  const mid = { lat: (south + north) / 2, lon: (west + east) / 2 };
  const squeeze = Math.cos((mid.lat * Math.PI) / 180);
  const fit = Math.min(width / ((east - west) * 60 * squeeze + 60), height / ((north - south) * 60 + 60));
  const scale = fit * view.zoom;
  const at = (p: LatLon): Point => [width / 2 + ((p.lon - mid.lon) * 60 * squeeze - view.x) * scale, height / 2 - ((p.lat - mid.lat) * 60 - view.y) * scale];
  const line = (points: LatLon[]): string => points.map((p) => at(p).map((n) => n.toFixed(1)).join(',')).join(' ');
  const ring = (r: number[]): LatLon[] => r.flatMap((lat, i) => (i % 2 === 0 ? [{ lat, lon: r[i + 1] ?? 0 }] : []));

  const { pairs } = streamAt(plan, rule, window);
  const planes = mine.filter((m) => m.f.airborne).map((m) => {
    const nm = distanceAt(m.path, now);
    const here = placeAt(m.path, nm);
    const pair = pairs.find((p) => p.trail.id === m.f.id);
    const bad = pair !== undefined && pair.spareSec < -5;
    return { ...m, here, heading: bearingDeg(here, placeAt(m.path, nm + 3)), spacing: pair ? `${pair.nowNm === null ? '' : `now ${pair.nowNm.toFixed(0)}, `}${pair.nm.toFixed(0)} nm at place${bad ? ' TOO CLOSE' : ''}` : 'first', bad, lead: pair?.lead };
  });

  // Labels go where there is room, those that matter most first.
  const taken: [number, number, number, number][] = [];
  const labels = [...planes].sort((a, b) => Number(b.bad) - Number(a.bad) || a.match.nm - b.match.nm).flatMap((p) => {
    const [x, y] = at(p.here);
    if (x < 0 || y < 0 || x > width || y > height) return [];
    const wide = 7 * Math.max(p.f.callsign.length + 1, p.spacing.length * 0.86);
    for (const [dx, dy] of [[9, -4], [9, 22], [-wide - 9, -4], [-wide - 9, 22], [9, -30], [9, 46]] as const) {
      const box: [number, number, number, number] = [x + dx, y + dy - 12, x + dx + wide, y + dy + 16];
      if (box[0] < 0 || box[2] > width || taken.some((t) => box[0] < t[2] && t[0] < box[2] && box[1] < t[3] && t[1] < box[3])) continue;
      taken.push(box);
      return [{ p, x: x + dx, y: y + dy }];
    }
    return [];
  });
  const visible = planes.filter((p) => { const [x, y] = at(p.here); return x >= 0 && y >= 0 && x <= width && y <= height; }).length;

  const zoom = (by: number): void => setView((v) => ({ ...v, zoom: Math.min(30, Math.max(0.4, v.zoom * by)) }));
  const pan = (dx: number, dy: number): void => setView((v) => ({ ...v, x: v.x + dx / scale, y: v.y + dy / scale }));
  const keys = (e: KeyboardEvent): void => {
    const act: Record<string, () => void> = {
      ArrowLeft: () => pan(-60, 0), ArrowRight: () => pan(60, 0), ArrowUp: () => pan(0, 60), ArrowDown: () => pan(0, -60),
      '+': () => zoom(1.4), '=': () => zoom(1.4), '-': () => zoom(1 / 1.4), 0: () => setView(HOME),
    };
    if (!act[e.key]) return;
    e.preventDefault();
    act[e.key]?.();
  };
  const hold = (e: PointerEvent<SVGSVGElement>): void => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setFrom({ x: e.clientX, y: e.clientY, view });
  };
  const slide = (e: PointerEvent): void => {
    if (from) setView({ ...from.view, x: from.view.x - (e.clientX - from.x) / scale, y: from.view.y + (e.clientY - from.y) / scale });
  };
  const bar = [500, 200, 100, 50, 20, 10, 5, 2, 1].find((nm) => nm * scale < width / 4) ?? 1;

  return (
    <section aria-label="Map">
      <div className="row head">
        <h2>Map{isExample(rule) && <span className="count"> of a made-up example</span>}</h2>
        <span className="row tight">
          <button type="button" aria-label="Zoom in" onClick={() => zoom(1.4)}>+</button>
          <button type="button" aria-label="Zoom out" onClick={() => zoom(1 / 1.4)}>−</button>
          <button type="button" onClick={() => setView(HOME)}>Fit</button>
        </span>
      </div>
      <div ref={ref} className="map">
        <svg
          width={width} height={height} role="application" tabIndex={0} aria-label={`Map of ${rule.name}. Arrow keys move it, plus and minus zoom, 0 fits it. The tables hold the same spacing`}
          onKeyDown={keys} onPointerDown={hold} onPointerMove={slide} onPointerUp={() => setFrom(null)} onPointerCancel={() => setFrom(null)}
        >
          {Object.entries(centers).map(([name, c]) => {
            const points = ring(c.high);
            const box = points.map(at);
            const [cx, cy] = [box.reduce((s, p) => s + p[0], 0) / box.length, box.reduce((s, p) => s + p[1], 0) / box.length];
            return (
              <g key={name} className={rule.centers.includes(name) ? 'center on' : 'center'}>
                <polygon points={line(points)} />
                <text x={cx} y={cy}>{name}</text>
              </g>
            );
          })}
          {mine.map((m) => <polyline key={m.f.id} points={line(m.path.at)} className={`route ${m.f.airborne ? '' : m.row?.stage === 'notReady' ? 'waiting' : 'held'} ${chosen === m.f.id ? 'chosen' : ''}`} />)}
          {planes.filter((p) => p.bad && p.lead).map((p) => {
            const lead = planes.find((x) => x.f.id === p.lead?.id);
            if (!lead) return null;
            const [[x1, y1], [x2, y2]] = [at(p.here), at(lead.here)];
            return <line key={p.f.id} x1={x1} y1={y1} x2={x2} y2={y2} className="tooClose" />;
          })}
          {[...new Map([...goals, ...mine.flatMap((m) => (m.f.airborne || !m.f.home ? [] : [{ icao: m.f.departure, at: m.f.home }]))].map((a) => [a.icao, a])).values()].map((a) => {
            const [x, y] = at(a.at);
            return <g key={a.icao} className="airport"><rect x={x - 4} y={y - 4} width="8" height="8" /><text x={x} y={y + 18}>{a.icao}</text></g>;
          })}
          {named ? (() => { const [x, y] = at(named); return <g className="place"><path d={`M${x} ${y - 8}l7 12h-14z`} /><text x={x} y={y - 13}>{placeText(rule.place)}, {rule.miles} nm</text></g>; })()
            : mine.map((m) => { const [x, y] = at(m.match.position); return <circle key={m.f.id} cx={x} cy={y} r="4" className="crossing" />; })}
          {planes.map((p) => {
            const [x, y] = at(p.here);
            return (
              <g key={p.f.id} className={`plane ${p.bad ? 'bad' : ''} ${p.match.assumed ? 'assumed' : ''}`} transform={`translate(${x} ${y})`} onPointerDown={(e) => { e.stopPropagation(); onChoose(p.f.id); }}>
                <title>{`${p.f.callsign}: ${p.spacing}`}</title>
                <path d="M0 -8L6 7L0 4L-6 7z" transform={`rotate(${p.heading})`} />
              </g>
            );
          })}
          {labels.map(({ p, x, y }) => (
            <g key={p.f.id} className={`label ${p.bad ? 'bad' : ''}`}>
              <text x={x} y={y}>{p.f.callsign}{p.match.assumed ? ' ?' : ''}</text>
              <text x={x} y={y + 13} className="small">{p.spacing}</text>
            </g>
          ))}
          <g className="scaleBar"><path d={`M16 ${height - 22}v6h${bar * scale}v-6`} /><text x={16 + (bar * scale) / 2} y={height - 24}>{bar} nm</text></g>
        </svg>
      </div>
      <p className="hint">
        Under each callsign: miles behind the flight ahead now, and predicted at the place. {visible > labels.length && <b>{visible - labels.length} without room for a label: zoom in.</b>}{' '}
        Solid routes are in the air, dashed ones on the ground. “?” means assumed. High boundaries, from FAA data. Not for navigation.
      </p>
    </section>
  );
}
