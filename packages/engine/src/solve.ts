import type { Sec } from './types.ts';

/** Times that cannot be used: later than `after` and earlier than `before`. */
export interface Forbidden {
  after: number;
  before: number;
  /** Plain words, shown as the answer to "why this time?". */
  rule: string;
  /** The flight that causes it, if one does. */
  otherId?: string;
}

/** One place on a flight's way in. */
export interface Step {
  /** Earliest time the flight can be there. */
  earliest: Sec;
  /** Extra seconds that can be lost since the step before. */
  slackSec: number;
  forbidden: Forbidden[];
}

export interface Solution {
  times: Sec[];
  /** For each step, what stops it being any earlier, or null if nothing does. */
  why: (Forbidden | null)[];
}

export type Range = [low: number, high: number];

/** Whole seconds in `ranges` that no rule forbids. */
export function allowed(ranges: Range[], forbidden: Forbidden[]): Range[] {
  let left = ranges;
  for (const f of forbidden) {
    const next: Range[] = [];
    for (const [low, high] of left) {
      if (f.after >= high || f.before <= low) {
        next.push([low, high]);
        continue;
      }
      if (low <= f.after) next.push([low, Math.floor(f.after)]);
      if (high >= f.before && f.before < Infinity) next.push([Math.ceil(f.before), high]);
    }
    left = next;
  }
  return left;
}

function merge(ranges: Range[]): Range[] {
  const out: Range[] = [];
  for (const [low, high] of ranges.toSorted((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && low <= last[1] + 1) last[1] = Math.max(last[1], high);
    else out.push([low, high]);
  }
  return out;
}

/**
 * Earliest time at the last step that satisfies every rule at every step, or null if there
 * is none. Ours. Wong 2000 pp. 31-33 finds it by pushing and rechecking; the tests require
 * both to agree. Times are whole seconds, so what is shown is exactly what was checked.
 */
export function solve(steps: Step[]): Solution | null {
  const open: Range[][] = [];
  steps.forEach((step, i) => {
    const before = open[i - 1];
    const shortest = step.earliest - (steps[i - 1]?.earliest ?? 0);
    const reach: Range[] = before
      ? merge(before.map(([low, high]) => [low + shortest, high + shortest + step.slackSec]))
      : [[step.earliest, Infinity]];
    open.push(allowed(reach, step.forbidden));
  });

  let time = open.at(-1)?.[0]?.[0];
  if (time === undefined) return null;
  const times = [time];
  for (let i = steps.length - 1; i > 0; i--) {
    const [step, previous] = [steps[i], steps[i - 1]];
    if (!step || !previous) return null;
    const latest: number = time - (step.earliest - previous.earliest);
    const from = latest - step.slackSec;
    // As early as possible here means as much delay as possible after here (eqs. 11-12).
    const range: Range | undefined = open[i - 1]?.find(([low, high]) => high >= from && low <= latest);
    if (!range) return null;
    time = Math.max(range[0], from);
    times.unshift(time);
  }
  const why = steps.map((s, i) => s.forbidden.find((f) => Math.ceil(f.before) === times[i] && f.after < (times[i] ?? 0)) ?? null);
  return { times, why };
}

/**
 * At most `most` flights in any `windowSec`. `times` are the ones already placed, in order.
 * Exact for every window. Wong's 30-second bins (pp. 36-38) can let one extra through.
 */
export function rateForbidden(times: Sec[], most: number, windowSec: number): Forbidden[] {
  const out: Forbidden[] = [];
  for (let i = 0; i + most <= times.length; i++) {
    const [first, last] = [times[i] ?? 0, times[i + most - 1] ?? 0];
    if (last - first < windowSec) out.push({ after: last - windowSec, before: first + windowSec, rule: `Arrival rate: ${most} in ${windowSec / 60} min` });
  }
  return out;
}
