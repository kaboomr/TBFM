import { useEffect, useState } from 'react';
import { EMPTY_TRACKER, parseFeed, parseStatus, step, type FeedSnapshot, type TrackerState } from '@tbfm/engine';

/**
 * VATSIM regenerates the feed about every 15 s, so never read it faster. Its servers also keep each
 * copy for 15 s: asking exactly that often got the same copy twice, so wait a little longer.
 */
const POLL_MS = 16_500;
const MAX_WAIT_MS = 120_000;
const TIMEOUT_MS = 12_000;
const DEFAULT_FEED = 'https://data.vatsim.net/v3/vatsim-data.json';

export interface FeedState {
  tracker: TrackerState;
  prefiles: FeedSnapshot['prefiles'];
  rejected: number;
  error: string | null;
}

async function getJson(url: string, signal: AbortSignal): Promise<unknown> {
  const res = await fetch(url, {
    cache: 'no-cache',
    signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
  });
  if (!res.ok) throw new Error(`the server answered ${res.status}`);
  return res.json();
}

/**
 * status.vatsim.net does not let browsers read it, so the Pages build publishes a
 * copy beside the app. Without it, use the address in the docs.
 */
async function feedUrl(signal: AbortSignal): Promise<string> {
  try {
    return parseStatus(await getJson('./vatsim-status.json', signal)) ?? DEFAULT_FEED;
  } catch {
    return DEFAULT_FEED;
  }
}

function explain(e: unknown): string {
  if (!(e instanceof Error)) return 'unknown error';
  if (e.name === 'TimeoutError') return 'no answer in 12 seconds';
  if (e instanceof TypeError) return 'could not connect';
  // The browser's own message quotes the feed, which contains real names.
  if (e instanceof SyntaxError) return 'the reply was not valid data';
  return e.message;
}

export function useFeed(): FeedState {
  const [state, setState] = useState<FeedState>({ tracker: EMPTY_TRACKER, prefiles: [], rejected: 0, error: null });

  useEffect(() => {
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let url: string | null = null;
    let failures = 0;

    const poll = async (): Promise<void> => {
      const began = Date.now();
      try {
        url ??= await feedUrl(stop.signal);
        const feed = parseFeed(await getJson(url, stop.signal));
        failures = 0;
        setState((s) => ({
          tracker: step(s.tracker, feed, Date.now() / 1000),
          prefiles: feed.prefiles,
          rejected: feed.rejected,
          error: null,
        }));
      } catch (e) {
        if (stop.signal.aborted) return;
        failures++;
        setState((s) => ({ ...s, error: explain(e) }));
      }
      if (stop.signal.aborted) return;
      const wait = Math.min(MAX_WAIT_MS, POLL_MS * 2 ** Math.min(failures, 3));
      timer = setTimeout(() => void poll(), Math.max(0, began + wait - Date.now()));
    };

    // Starting on a timer means React's double start in development reads only once.
    timer = setTimeout(() => void poll(), 0);
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  }, []);

  return state;
}

/** Current time, updated every second. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}
