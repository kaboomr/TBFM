import type { Sec } from '../../packages/engine/src/index.ts';

export type RecordingSet = 'tuning' | 'test';

const DAY = 86_400;
const NOON = DAY / 2;

/**
 * Every other day is for tuning, the rest for testing. Days run from 12:00 UTC, early
 * morning in the US, so one US evening is never split between the two.
 * Fixed by the date alone: nobody can move a day because its results look better.
 */
export function setOf(t: Sec): RecordingSet {
  return Math.floor((t - NOON) / DAY) % 2 === 0 ? 'tuning' : 'test';
}
