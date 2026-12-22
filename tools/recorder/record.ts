/**
 * Saves anonymised VATSIM positions for testing. Needs only Node 22.18 or later:
 *   node tools/recorder/record.ts [--hours N] [--out data/recordings] [--salt-file PATH]
 * Stop with Ctrl+C. Names, CIDs, callsigns and remarks are never written.
 */
import { randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { finished } from 'node:stream/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { constants, createGzip, type Gzip } from 'node:zlib';
import { parseFeed, parseStatus } from '../../packages/engine/src/index.ts';
import { Recorder, type Line, type RecorderConfig } from './format.ts';

const POLL_SEC = 15; // VATSIM regenerates the feed about this often. Never go faster.
const MAX_WAIT_SEC = 120;
const FILE_SEC = 3600;
const LOG_EVERY_SEC = 300;

const { values: args } = parseArgs({
  options: {
    hours: { type: 'string', default: '0' },
    out: { type: 'string', default: 'data/recordings' },
    'salt-file': { type: 'string' },
  },
});
const hours = Number(args.hours);
if (!Number.isFinite(hours) || hours < 0) throw new Error('--hours must be a number, 0 for no limit');

const nowSec = (): number => Date.now() / 1000;
const config = JSON.parse(
  readFileSync(new URL('../../config/recorder.json', import.meta.url), 'utf8'),
) as RecorderConfig;

/** A salt file lets several runs share ids. It must stay out of the recordings. */
function loadSalt(path: string | undefined): string {
  if (path && existsSync(path)) return readFileSync(path, 'utf8');
  const salt = randomBytes(32).toString('hex');
  if (path) writeFileSync(path, salt, { mode: 0o600 });
  return salt;
}

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(12_000), cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** A short code such as "HTTP 503" or "ENOTFOUND". Never the message, which could quote the feed. */
function failureKind(e: unknown): string {
  if (!(e instanceof Error)) return 'unknown';
  if (/^HTTP \d+$/.test(e.message)) return e.message;
  const code = (e.cause as { code?: unknown } | undefined)?.code;
  return typeof code === 'string' ? code : e.name;
}

const stop = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => stop.abort());

const feedUrl =
  (await getJson('https://status.vatsim.net/status.json').then(parseStatus, () => null)) ??
  'https://data.vatsim.net/v3/vatsim-data.json';

mkdirSync(args.out, { recursive: true });
const recorder = new Recorder(loadSalt(args['salt-file']), config);
const startedAt = nowSec();
const endAt = hours > 0 ? startedAt + hours * 3600 : Infinity;

let gzip: Gzip | null = null;
let written: Promise<void> = Promise.resolve();
let fileStartedAt = 0;
const write = (lines: Line[]): void => {
  if (lines.length > 0) gzip?.write(lines.map((l) => JSON.stringify(l) + '\n').join(''));
};
async function closeFile(): Promise<void> {
  gzip?.end();
  gzip = null;
  await written;
}
async function openFile(now: number): Promise<void> {
  await closeFile();
  const name = new Date(now * 1000).toISOString().replace(/[-:]|\.\d+/g, '');
  const file = createWriteStream(join(args.out, `rec-${name}.ndjson.gz`), { flags: 'wx' });
  gzip = createGzip();
  gzip.pipe(file);
  written = finished(file);
  fileStartedAt = now;
  write(recorder.startFile(now));
}

console.log(`Recording to ${args.out}${hours > 0 ? ` for ${hours} h` : ' until stopped (Ctrl+C)'}`);
let failures = 0;
let copies = 0;
let positions = 0;
let loggedAt = 0;
while (!stop.signal.aborted && nowSec() < endAt) {
  const began = nowSec();
  if (began - fileStartedAt >= FILE_SEC) await openFile(began);
  try {
    const lines = recorder.add(parseFeed(await getJson(feedUrl)), nowSec());
    write(lines);
    if (lines.length > 0) copies++;
    positions += lines.filter((l) => l[0] === 'P').length;
    failures = 0;
  } catch (e) {
    failures++;
    // Only the kind of error is saved, never feed contents.
    const reason = failureKind(e);
    write([['E', Math.round(nowSec()), reason]]);
    console.warn(`Read failed (${reason}), ${failures} in a row`);
  }
  // Push finished lines to disk, so a crash loses seconds, not an hour.
  (gzip as Gzip | null)?.flush(constants.Z_SYNC_FLUSH);
  if (began - loggedAt >= LOG_EVERY_SEC) {
    loggedAt = began;
    console.log(`${new Date().toISOString()} copies ${copies}, positions ${positions}, following ${recorder.flightCount}`);
  }
  const wait = Math.min(MAX_WAIT_SEC, POLL_SEC * 2 ** Math.min(failures, 3));
  const next = Math.min(began + wait, endAt);
  await sleep(Math.max(0, next - nowSec()) * 1000, undefined, { signal: stop.signal }).catch(() => undefined);
}
await closeFile();
console.log(`Finished: ${copies} feed copies, ${positions} positions`);
