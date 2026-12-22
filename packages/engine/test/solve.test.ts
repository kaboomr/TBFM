import { describe, expect, test } from 'vitest';
import { rateForbidden, solve, type Forbidden, type Step } from '../src/index.ts';
import { random } from '../../../tools/sim/traffic.ts';

/** Every whole-second combination, tried in order. Slow, and obviously right. */
function slowest(steps: Step[], limit: number): number | null {
  const ok = (s: Step, t: number): boolean => s.forbidden.every((f) => t <= f.after || t >= f.before);
  let open = new Set<number>();
  steps.forEach((s, i) => {
    const next = new Set<number>();
    if (i === 0) for (let t = s.earliest; t <= limit; t++) next.add(t);
    else {
      const shortest = s.earliest - (steps[i - 1]?.earliest ?? 0);
      for (const t of open) for (let d = 0; d <= s.slackSec; d++) next.add(t + shortest + d);
    }
    open = new Set([...next].filter((t) => ok(s, t)));
  });
  return open.size > 0 ? Math.min(...open) : null;
}

/** Wong 2000 pp. 31-33: push the time until a rule is met, feed delay back, and check again. */
function pushAndRecheck(steps: Step[], limit: number): number | null {
  const push = (s: Step, from: number): number => {
    for (let t = from; ; ) {
      const hit = s.forbidden.find((f) => t > f.after && t < f.before);
      if (!hit) return t;
      if (hit.before === Infinity) return Infinity;
      t = Math.ceil(hit.before);
    }
  };
  let start = steps[0]?.earliest ?? 0;
  again: while (start <= limit) {
    let t = push(steps[0] as Step, start);
    if (t > start) {
      start = t;
      continue;
    }
    for (let i = 1; i < steps.length; i++) {
      const [s, p] = [steps[i] as Step, steps[i - 1] as Step];
      const soonest = t + s.earliest - p.earliest;
      const next = push(s, soonest);
      if (next - soonest > s.slackSec) {
        start++; // delay feedback: it does not fit inside, so the first point moves
        continue again;
      }
      t = next;
    }
    return t;
  }
  return null;
}

const randomSteps = (r: () => number, count: number): Step[] => {
  let at = Math.floor(r() * 20);
  return Array.from({ length: count }, (_, i) => {
    at += i === 0 ? 0 : 5 + Math.floor(r() * 30);
    const forbidden: Forbidden[] = Array.from({ length: Math.floor(r() * 5) }, () => {
      const after = at - 10 + Math.floor(r() * 120);
      return { after, before: after + 2 + Math.floor(r() * 35), rule: 'x' };
    });
    return { earliest: at, slackSec: i === 0 ? 0 : Math.floor(r() * 12), forbidden };
  });
};

describe('solve', () => {
  test('finds the same earliest time as trying every second, 1500 random cases', () => {
    const r = random(1);
    for (let n = 0; n < 1500; n++) {
      const steps = randomSteps(r, 1 + Math.floor(r() * 4));
      expect(solve(steps)?.times.at(-1) ?? null).toBe(slowest(steps, 500));
    }
  });

  test('every time it returns obeys every rule and every link', () => {
    const r = random(2);
    for (let n = 0; n < 1500; n++) {
      const steps = randomSteps(r, 4);
      const { times } = solve(steps) ?? { times: [] };
      times.forEach((t, i) => {
        const s = steps[i] as Step;
        expect(s.forbidden.some((f) => t > f.after && t < f.before)).toBe(false);
        expect(t).toBeGreaterThanOrEqual(s.earliest);
        if (i === 0) return;
        const extra = t - (times[i - 1] ?? 0) - (s.earliest - (steps[i - 1]?.earliest ?? 0));
        expect(extra).toBeGreaterThanOrEqual(0);
        expect(extra).toBeLessThanOrEqual(s.slackSec);
      });
    }
  });

  test('agrees with Wong push-and-recheck for a meter fix and a runway', () => {
    const r = random(3);
    for (let n = 0; n < 1500; n++) {
      const steps = randomSteps(r, 2);
      expect(solve(steps)?.times.at(-1) ?? null).toBe(pushAndRecheck(steps, 500));
    }
  });

  test('delay is taken after the meter fix first, and the rest before it (TP eqs. 11-13)', () => {
    const busy = (before: number): Step[] => [
      { earliest: 0, slackSec: 0, forbidden: [] },
      { earliest: 600, slackSec: 60, forbidden: [{ after: -Infinity, before, rule: 'x' }] },
    ];
    expect(solve(busy(640))?.times).toEqual([0, 640]);
    expect(solve(busy(700))?.times).toEqual([40, 700]);
  });

  test('says when there is no time at all', () => {
    expect(solve([{ earliest: 0, slackSec: 0, forbidden: [{ after: -1, before: Infinity, rule: 'x' }] }])).toBeNull();
  });
});

describe('arrival rate', () => {
  const free = (times: number[], most: number, window: number, t: number): boolean =>
    rateForbidden(times, most, window).every((f) => t <= f.after || t >= f.before);

  test('never lets any window go over, for every possible time', () => {
    const r = random(4);
    for (let n = 0; n < 300; n++) {
      const [most, window] = [1 + Math.floor(r() * 4), 20];
      const times: number[] = [];
      for (let k = 0; k < 12; k++) {
        const t = Math.floor(r() * 90);
        const all = [...times, t].sort((a, b) => a - b);
        const over = all.some((s) => all.filter((x) => x >= s && x < s + window).length > most);
        expect(free(times, most, window, t)).toBe(!over);
        if (!over) times.splice(0, times.length, ...all);
      }
    }
  });

  test('Wong Fig. 40: 20 per 10 minutes', () => {
    // Bins from the latest to the earliest, as printed on p. 37. The new flight is in the 30th.
    const top = [0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 2, 1, 0, 2, 2, 1, 1, 1, 1, 0, 0, 0, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 1];
    const times = top.toReversed().flatMap((n, bin) => Array.from({ length: n }, () => bin * 30));
    let t = 19 * 30;
    while (!free(times, 20, 600, t)) t++;
    expect(top.length - 1 - t / 30).toBe(19); // the 20th bin from the top, as in the paper
  });
});
