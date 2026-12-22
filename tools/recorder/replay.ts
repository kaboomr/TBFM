/**
 * Plays recordings through the same engine as the web app:
 *   node tools/recorder/replay.ts data/recordings [--airport KDFW] [--every 10]
 * Prints the arrivals list every so many minutes, then what the recordings hold.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { constants, gunzipSync } from 'node:zlib';
import { arrivalsView, EMPTY_TRACKER, step, type AirportConfig } from '../../packages/engine/src/index.ts';
import { readSnapshots } from './format.ts';

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    airport: { type: 'string', default: 'KDFW' },
    every: { type: 'string', default: '10' },
  },
});
const every = Number(args.every) * 60;
const airport = JSON.parse(
  readFileSync(new URL(`../../config/airports/${args.airport}.json`, import.meta.url), 'utf8'),
) as AirportConfig;

const files = (positionals.length > 0 ? positionals : ['data/recordings'])
  .flatMap((p) =>
    statSync(p).isDirectory()
      ? readdirSync(p, { recursive: true, encoding: 'utf8' }).map((f) => join(p, f))
      : [p],
  )
  .filter((f) => f.endsWith('.ndjson.gz'))
  .sort((a, b) => ((a.split('/').pop() ?? '') < (b.split('/').pop() ?? '') ? -1 : 1));
if (files.length === 0) throw new Error('No recordings found');

function* allLines(): Generator<string> {
  // SYNC_FLUSH lets a file that was cut off by a crash still be read.
  for (const f of files) {
    yield* gunzipSync(readFileSync(f), { finishFlush: constants.Z_SYNC_FLUSH }).toString().split('\n').filter(Boolean);
  }
}

const hhmm = (t: number): string => new Date(t * 1000).toISOString().slice(11, 16);
let state = EMPTY_TRACKER;
let printedAt = 0;
let first = 0;
let last = 0;
let copies = 0;
let gapSec = 0;
const flights = new Set<string>();
const landed = new Set<string>();
for (const { now, feed } of readSnapshots(allLines())) {
  state = step(state, feed, now);
  first ||= now;
  if (last && now - last > 60) gapSec += now - last;
  last = now;
  copies++;
  for (const p of feed.pilots) flights.add(p.id);
  const view = arrivalsView(state, [], airport, now);
  for (const a of view.onAirport) if (a.status === 'landed') landed.add(a.id);
  if (now - printedAt < every) continue;
  printedAt = now;
  console.log(`\n${hhmm(now)}Z  ${view.withEta.length} inbound to ${airport.icao}, ${view.notDeparted.length} not departed`);
  for (const a of view.withEta) {
    console.log(
      `  ${a.id}  ${a.aircraftType.padEnd(5)} ${a.departure.padEnd(5)} ${a.distanceNm.toFixed(0).padStart(5)} nm ` +
        `${a.groundspeedKt.toFixed(0).padStart(4)} kt  ETA ${a.eta === null ? '-' : hhmm(a.eta)}Z`,
    );
  }
}
console.log(
  `\n${files.length} files, ${copies} feed copies over ${((last - first) / 3600).toFixed(1)} h, ` +
    `${(gapSec / 60).toFixed(0)} min missing in gaps over 60 s\n` +
    `${flights.size} flights, ${landed.size} seen landing at ${airport.icao}`,
);
