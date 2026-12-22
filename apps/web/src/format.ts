import type { Sec } from '@tbfm/engine';

const two = (n: number): string => String(Math.floor(n)).padStart(2, '0');

export const utc = (t: Sec): string => new Date(t * 1000).toISOString().slice(11, 16);
export const utcSeconds = (t: Sec): string => new Date(t * 1000).toISOString().slice(11, 19);

/** Hours and minutes to go, rounded to the minute. */
export function timeToGo(seconds: number): string {
  const min = Math.max(0, Math.round(seconds / 60));
  return `${Math.floor(min / 60)}:${two(min % 60)}`;
}

export const thousands = (n: number): string => Math.round(n).toLocaleString('en-US');

/** Seconds as minutes and seconds, with a minus sign for a flight that is ahead of its time. */
export function delay(seconds: number): string {
  const s = Math.round(Math.abs(seconds));
  return `${seconds < -0.5 ? '-' : ''}${Math.floor(s / 60)}:${two(s % 60)}`;
}

/** The next time a UTC clock shows HHMM or HHMMSS. Null if it is not a time. A time up to an hour ago means that one. */
export function nextTime(text: string, now: Sec): Sec | null {
  const m = /^([01]\d|2[0-3])([0-5]\d)([0-5]\d)?$/.exec(text.trim());
  if (!m) return null;
  const midnight = Math.floor(now / 86400) * 86400;
  const t = midnight + Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0);
  return t < now - 3600 ? t + 86400 : t > now + 82800 ? t - 86400 : t;
}

/** A time or delay to the nearest 10 seconds, or as it is. For showing only: every check uses the exact time. */
export const coarse = (seconds: number, to10: boolean): number => (to10 ? Math.round(seconds / 10) * 10 : seconds);

/** A release window, such as "±30 s" or "2 min early to 1 min late". */
export function windowText({ earlySec, lateSec }: { earlySec: number; lateSec: number }): string {
  const one = (sec: number): string => (sec % 60 === 0 && sec > 0 ? `${sec / 60} min` : `${sec} s`);
  return earlySec === lateSec ? `±${one(earlySec)}` : `${one(earlySec)} early to ${one(lateSec)} late`;
}
