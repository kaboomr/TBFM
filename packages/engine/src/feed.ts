import { atisDepartures } from './departures.ts';
import type { FeedSnapshot, FlightPlan, PilotReport, Sec } from './types.ts';

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim().toUpperCase() : '');

function number(v: unknown): number | null {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

/** Feed times carry seven decimals and a Z, all UTC. */
export function parseTime(v: unknown): Sec | null {
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\dT.*Z$/.test(v)) return null;
  const ms = Date.parse(v);
  return Number.isNaN(ms) ? null : ms / 1000;
}

/** Altitude as filed: "35000", "FL350" or "350". Null if unclear. */
export function parseFiledAltitude(v: unknown): number | null {
  const m = /^(?:FL)?(\d{1,5})$/.exec(text(v));
  if (!m) return null;
  const n = Number(m[1]);
  if (n === 0) return null;
  return n < 1000 ? n * 100 : n;
}

function positive(v: unknown): number | null {
  const n = number(v);
  return n !== null && n > 0 ? n : null;
}

/** Remarks are dropped: pilots sometimes write names in them. */
function parsePlan(v: unknown): FlightPlan | null {
  if (!isObject(v)) return null;
  return {
    aircraftType: text(v.aircraft_short),
    departure: text(v.departure),
    arrival: text(v.arrival),
    rules: text(v.flight_rules),
    cruiseTasKt: positive(v.cruise_tas),
    cruiseAltitudeFt: parseFiledAltitude(v.altitude),
    departureTime: text(v.deptime),
    enrouteTime: text(v.enroute_time),
    route: text(v.route).replace(/\s+/g, ' '),
    revision: number(v.revision_id) ?? 0,
  };
}

function parsePilot(v: unknown): PilotReport | null {
  if (!isObject(v)) return null;
  const callsign = text(v.callsign);
  const lat = number(v.latitude);
  const lon = number(v.longitude);
  const altitudeFt = number(v.altitude);
  const groundspeedKt = number(v.groundspeed);
  const reportedAt = parseTime(v.last_updated);
  const logonAt = parseTime(v.logon_time);
  if (!callsign || lat === null || lon === null || altitudeFt === null || groundspeedKt === null) return null;
  if (reportedAt === null || logonAt === null) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || groundspeedKt < 0) return null;
  return {
    id: `${callsign}|${logonAt}`,
    callsign,
    position: { lat, lon },
    altitudeFt,
    groundspeedKt,
    reportedAt,
    plan: parsePlan(v.flight_plan),
  };
}

/** Departure runways from every ATIS. An airport can have one for arrivals and one for departures. */
function departing(list: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const raw of Array.isArray(list) ? list : []) {
    if (!isObject(raw) || !Array.isArray(raw.text_atis)) continue;
    const [, icao, part] = /^([A-Z]{4})_(?:([A-Z])_)?ATIS$/.exec(text(raw.callsign)) ?? [];
    const found = icao ? atisDepartures(raw.text_atis.filter((x) => typeof x === 'string').join(' ')) : [];
    if (icao && found.length > 0 && (part === 'D' || !out[icao])) out[icao] = found;
  }
  return out;
}

/**
 * Read the VATSIM v3 feed. Keeps only the fields we need, so real names and CIDs
 * go no further than this function. Throws only if the whole file is unusable.
 */
export function parseFeed(json: unknown): FeedSnapshot {
  if (!isObject(json) || !isObject(json.general) || !Array.isArray(json.pilots)) {
    throw new Error('The VATSIM feed is not in the expected format');
  }
  const publishedAt = parseTime(json.general.update_timestamp);
  if (publishedAt === null) throw new Error('The VATSIM feed has no valid time');

  let rejected = 0;
  const byId = new Map<string, PilotReport>();
  for (const raw of json.pilots) {
    const p = parsePilot(raw);
    if (p) byId.set(p.id, p);
    else rejected++;
  }
  const prefiles: FeedSnapshot['prefiles'] = [];
  for (const raw of Array.isArray(json.prefiles) ? json.prefiles : []) {
    const callsign = isObject(raw) ? text(raw.callsign) : '';
    const plan = isObject(raw) ? parsePlan(raw.flight_plan) : null;
    if (callsign && plan) prefiles.push({ callsign, plan });
    else rejected++;
  }
  return { publishedAt, pilots: [...byId.values()], prefiles, rejected, departing: departing(json.atis) };
}

/** First v3 data address in VATSIM's status file, accepted only on vatsim.net. */
export function parseStatus(json: unknown): string | null {
  const v3 = isObject(json) && isObject(json.data) ? json.data.v3 : null;
  const url: unknown = Array.isArray(v3) ? v3[0] : null;
  return typeof url === 'string' && /^https:\/\/([a-z0-9-]+\.)*vatsim\.net\//.test(url) ? url : null;
}
