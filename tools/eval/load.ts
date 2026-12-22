import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { constants, gunzipSync } from 'node:zlib';
import { decodeWinds, EMPTY_TRACKER, step, windField, type Sec, type Weathered } from '../../packages/engine/src/index.ts';
import { readSnapshots } from '../recorder/format.ts';
import type { History } from './history.ts';
import { setOf, type RecordingSet } from './sets.ts';

/** Recording files under a file or folder, oldest first. */
export function recordingFiles(paths: string[]): string[] {
  const name = (f: string): string => f.split(/[\\/]/).pop() ?? '';
  const all = paths
    .flatMap((p) => (statSync(p).isDirectory() ? readdirSync(p, { recursive: true, encoding: 'utf8' }).map((f) => join(p, f)) : [p]))
    .filter((f) => f.endsWith('.ndjson.gz'));
  return [...new Map(all.map((f) => [name(f), f])).entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, f]) => f);
}

export interface Loaded {
  flights: History[];
  hours: number;
  copies: number;
}

/**
 * Replay recordings and keep the flights that belong to one set, decided by when each was
 * first seen. Ids change when GitHub starts a new recording run, so a flight that spans
 * two runs across 12:00 UTC could still have half in each set. Runs are 5.7 h apart.
 */
export function load(paths: string[], set: RecordingSet | 'all'): Loaded {
  const flights = new Map<string, History>();
  let state = EMPTY_TRACKER;
  let last: Sec | null = null;
  let seconds = 0;
  let copies = 0;
  function* lines(): Generator<string> {
    for (const f of recordingFiles(paths)) {
      yield* gunzipSync(readFileSync(f), { finishFlush: constants.Z_SYNC_FLUSH }).toString().split('\n').filter(Boolean);
    }
  }
  for (const { now, feed } of readSnapshots(lines())) {
    state = step(state, feed, now);
    if (set === 'all' || setOf(now) === set) {
      copies++;
      if (last !== null && now - last <= 60) seconds += now - last;
    }
    last = now;
    for (const track of Object.values(state.tracks)) {
      if (track.lostAt !== null) continue;
      const { report } = track;
      // A pilot who lands and files again is a new flight.
      const key = `${report.id} ${report.plan?.departure ?? ''} ${report.plan?.arrival ?? ''}`;
      const h = flights.get(key) ?? { id: key, seen: [], reports: [] };
      flights.set(key, h);
      h.seen.push({ now, track });
      if (h.reports.at(-1)?.reportedAt !== report.reportedAt) h.reports.push(report);
    }
  }
  const kept = [...flights.values()].filter((h) => set === 'all' || setOf(h.seen[0]?.now ?? 0) === set);
  return { flights: kept, hours: seconds / 3600, copies };
}

/**
 * Winds as they were known at a time: only model runs already published are used.
 * Downloads one small file per hour into data/winds.
 */
export function windsFor(folder: string): (now: Sec) => Weathered {
  mkdirSync(folder, { recursive: true });
  const cache = new Map<string, Weathered>();
  return (now) => {
    const hour = new Date(Math.floor(now / 3600) * 3_600_000).toISOString().slice(0, 13);
    const hit = cache.get(hour);
    if (hit) return hit;
    const file = join(folder, `${hour}.bin`);
    if (!existsSync(file)) {
      const script = fileURLToPath(new URL('../winds/build.py', import.meta.url));
      execFileSync('python3', [script, file, '--at', `${hour}:00+00:00`], { stdio: ['ignore', 'ignore', 'inherit'] });
    }
    const bytes = readFileSync(file);
    const grid = decodeWinds(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const w = { at: windField(grid), until: grid.times.at(-1) ?? null };
    cache.set(hour, w);
    return w;
  };
}
