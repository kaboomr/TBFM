/** Fewest flights for which a figure is quoted. Ours. */
export const MIN_FLIGHTS = 30;

export interface Summary {
  n: number;
  mean: number;
  mae: number;
  rmse: number;
  p95: number;
  /** Half of the errors are smaller than this. */
  typical: number;
  /** The largest error either way, with its sign. */
  worst: number;
}

/** Errors are predicted minus actual, in seconds. p95 is of the size of the error. */
export function summarise(errors: number[]): Summary {
  const n = errors.length;
  if (n === 0) return { n, mean: NaN, mae: NaN, rmse: NaN, p95: NaN, typical: NaN, worst: NaN };
  const sizes = errors.map(Math.abs).sort((a, b) => a - b);
  const sum = (list: number[]): number => list.reduce((s, e) => s + e, 0);
  return {
    n,
    mean: sum(errors) / n,
    mae: sum(sizes) / n,
    rmse: Math.sqrt(sum(sizes.map((e) => e * e)) / n),
    p95: sizes[Math.ceil(0.95 * n) - 1] ?? NaN,
    typical: median(sizes),
    worst: errors.reduce((w, e) => (Math.abs(e) > Math.abs(w) ? e : w), 0),
  };
}

/** One table cell. Below the minimum it gives the count only, so no weak figure can be quoted. */
export function cell(errors: number[]): string {
  const s = summarise(errors);
  if (s.n < MIN_FLIGHTS) return `not enough data (n=${s.n})`;
  const r = (x: number): string => String(Math.round(x));
  return `typical ${r(s.typical)}, mean ${r(s.mean)}, MAE ${r(s.mae)}, RMSE ${r(s.rmse)}, p95 ${r(s.p95)}, worst ${r(s.worst)} s (n=${s.n})`;
}

export const median = (list: number[]): number => {
  const s = [...list].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? (s[m] ?? NaN) : ((s[m - 1] ?? NaN) + (s[m] ?? NaN)) / 2;
};

/** Share of cases a margin must cover to count as holding. Ours, set before any test result was seen. */
export const TARGET = 0.95;

/** Wilson score interval at 95% for k successes in n (Wilson, 1927). */
export function wilson(k: number, n: number): [low: number, high: number] {
  const z = 1.96;
  const p = k / n;
  const middle = p + (z * z) / (2 * n);
  const half = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  const scale = 1 + (z * z) / n;
  return [(middle - half) / scale, (middle + half) / scale];
}

/** Does a margin cover TARGET of the cases? Undecided while the interval still includes TARGET. */
export function verdict(covered: number, n: number): string {
  if (n < MIN_FLIGHTS) return `not enough data (n=${n})`;
  const [low, high] = wilson(covered, n);
  const pc = (x: number): string => (100 * x).toFixed(1);
  const says = low >= TARGET ? 'HOLDS' : high < TARGET ? 'DOES NOT HOLD' : 'UNDECIDED';
  return `${pc(covered / n)}% covered, 95% interval ${pc(low)}-${pc(high)}% (n=${n}): ${says} against ${pc(TARGET)}%`;
}
