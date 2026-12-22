import { createHmac } from 'node:crypto';
import type { FeedSnapshot, FlightPlan, PilotReport, Sec } from '../../packages/engine/src/index.ts';

/**
 * Recording format: one JSON array per line.
 *   ["H", version, startedAt]                                 start of file
 *   ["T", fetchedAt, publishedAt]                             a feed copy was read
 *   ["E", at, reason]                                         a read failed
 *   ["F", flightId, plan]                                     new or changed plan
 *   ["P", flightId, reportedAt, lat, lon, altitudeFt, gsKt]   a position
 *   ["X", flightId]                                           left the feed
 * Lines after a "T" belong to it. Times are UTC seconds.
 */
export const FORMAT_VERSION = 1;

export type Line =
  | ['H', number, Sec]
  | ['T', Sec, Sec]
  | ['E', Sec, string]
  | ['F', string, FlightPlan | null]
  | ['P', string, Sec, number, number, number, number]
  | ['X', string];

export interface RecorderConfig {
  arrivalAirports: string[];
  area: { south: number; north: number; west: number; east: number; marginDeg: number };
}

/** Parked aircraft are saved this often, others whenever they report. Ours. */
const PARKED_EVERY_SEC = 300;

/** The salt is never saved with a recording, so ids cannot be turned back into callsigns. */
export function anonymousId(salt: string, flightId: string): string {
  return createHmac('sha256', salt).update(flightId).digest('hex').slice(0, 12);
}

/** Routes are typed by hand, so keep only text that looks like route text. */
export function cleanPlan(p: FlightPlan): FlightPlan {
  const code = (s: string): string => (/^[A-Z0-9]{0,8}$/.test(s) ? s : '');
  return {
    ...p,
    aircraftType: code(p.aircraftType),
    departure: code(p.departure),
    arrival: code(p.arrival),
    rules: code(p.rules),
    departureTime: code(p.departureTime),
    enrouteTime: code(p.enrouteTime),
    route: p.route
      .split(' ')
      .slice(0, 200)
      .map((t) => (/^[A-Z0-9/.+*-]{1,30}$/.test(t) ? t : '?'))
      .join(' '),
  };
}

export function isWanted(p: PilotReport, c: RecorderConfig): boolean {
  if (p.plan && c.arrivalAirports.includes(p.plan.arrival)) return true;
  const { lat, lon } = p.position;
  const { south, north, west, east, marginDeg: m } = c.area;
  return lat >= south - m && lat <= north + m && lon >= west - m && lon <= east + m;
}

interface Known {
  planJson: string;
  last: PilotReport;
  savedAt: Sec;
}

/** Turns feed copies into lines, saving only what changed. */
export class Recorder {
  #known = new Map<string, Known>();
  #publishedAt = 0;
  readonly #salt: string;
  readonly #config: RecorderConfig;

  constructor(salt: string, config: RecorderConfig) {
    this.#salt = salt;
    this.#config = config;
  }

  /** Forget what was saved, so that every file can be read on its own. */
  startFile(now: Sec): Line[] {
    for (const k of this.#known.values()) {
      k.planJson = '';
      k.savedAt = 0;
    }
    return [['H', FORMAT_VERSION, Math.round(now)]];
  }

  get flightCount(): number {
    return this.#known.size;
  }

  add(feed: FeedSnapshot, now: Sec): Line[] {
    if (feed.publishedAt <= this.#publishedAt) return [];
    this.#publishedAt = feed.publishedAt;
    const lines: Line[] = [['T', Math.round(now), Math.round(feed.publishedAt)]];
    const seen = new Set<string>();
    for (const p of feed.pilots) {
      const known = this.#known.get(p.id);
      // Once followed, always followed, so climbs out of the area stay complete.
      if (!known && !isWanted(p, this.#config)) continue;
      seen.add(p.id);
      const id = anonymousId(this.#salt, p.id);
      const plan = p.plan && cleanPlan(p.plan);
      const planJson = JSON.stringify(plan);
      if (planJson !== known?.planJson) lines.push(['F', id, plan]);

      const last = known?.last;
      const moved =
        !last ||
        p.groundspeedKt > 0 ||
        last.groundspeedKt > 0 ||
        p.position.lat !== last.position.lat ||
        p.position.lon !== last.position.lon;
      const isNew = p.reportedAt !== last?.reportedAt;
      const due = now - (known?.savedAt ?? 0) >= PARKED_EVERY_SEC;
      const save = due || (isNew && moved);
      if (save) {
        const { lat, lon } = p.position;
        const r = (n: number): number => Math.round(n * 1e5) / 1e5;
        lines.push(['P', id, Math.round(p.reportedAt), r(lat), r(lon), p.altitudeFt, p.groundspeedKt]);
      }
      this.#known.set(p.id, { planJson, last: p, savedAt: save ? now : (known?.savedAt ?? 0) });
    }
    for (const id of this.#known.keys()) {
      if (seen.has(id)) continue;
      lines.push(['X', anonymousId(this.#salt, id)]);
      this.#known.delete(id);
    }
    return lines;
  }
}

/** Rebuild feed copies from lines, in order. The callsign shown is the random id. */
export function* readSnapshots(lines: Iterable<string>): Generator<{ now: Sec; feed: FeedSnapshot }> {
  let flights = new Map<string, PilotReport>();
  let plans = new Map<string, FlightPlan | null>();
  let tick: { now: Sec; publishedAt: Sec } | null = null;
  const emit = function* (): Generator<{ now: Sec; feed: FeedSnapshot }> {
    if (!tick) return;
    const pilots = [...flights].map(([id, p]) => ({ ...p, plan: plans.get(id) ?? null }));
    yield { now: tick.now, feed: { publishedAt: tick.publishedAt, pilots, prefiles: [], rejected: 0 } };
    tick = null;
  };
  for (const text of lines) {
    let line: Line;
    try {
      line = JSON.parse(text) as Line;
    } catch {
      continue; // a file cut off mid-line
    }
    if (line[0] === 'H' || line[0] === 'T' || line[0] === 'E') yield* emit();
    switch (line[0]) {
      case 'H':
        if (line[1] !== FORMAT_VERSION) throw new Error(`Unknown recording version ${line[1]}`);
        flights = new Map();
        plans = new Map();
        break;
      case 'T':
        tick = { now: line[1], publishedAt: line[2] };
        break;
      case 'F':
        plans.set(line[1], line[2]);
        break;
      case 'P':
        flights.set(line[1], {
          id: line[1],
          callsign: line[1],
          reportedAt: line[2],
          position: { lat: line[3], lon: line[4] },
          altitudeFt: line[5],
          groundspeedKt: line[6],
          plan: null,
        });
        break;
      case 'X':
        flights.delete(line[1]);
        plans.delete(line[1]);
        break;
    }
  }
  yield* emit();
}
