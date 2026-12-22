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
