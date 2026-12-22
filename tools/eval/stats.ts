/** Fewest flights for which a figure is quoted. Ours. */
export const MIN_FLIGHTS = 30;

export interface Summary {
  n: number;
  mean: number;
  mae: number;
  rmse: number;
  p95: number;
}

/** Errors are predicted minus actual, in seconds. p95 is of the size of the error. */
export function summarise(errors: number[]): Summary {
  const n = errors.length;
  if (n === 0) return { n, mean: NaN, mae: NaN, rmse: NaN, p95: NaN };
  const sizes = errors.map(Math.abs).sort((a, b) => a - b);
  const sum = (list: number[]): number => list.reduce((s, e) => s + e, 0);
  return {
    n,
    mean: sum(errors) / n,
    mae: sum(sizes) / n,
    rmse: Math.sqrt(sum(sizes.map((e) => e * e)) / n),
    p95: sizes[Math.ceil(0.95 * n) - 1] ?? NaN,
  };
}

/** One table cell. Below the minimum it gives the count only, so no weak figure can be quoted. */
export function cell(errors: number[]): string {
  const s = summarise(errors);
  if (s.n < MIN_FLIGHTS) return `not enough data (n=${s.n})`;
  const r = (x: number): string => String(Math.round(x));
  return `mean ${r(s.mean)}, MAE ${r(s.mae)}, RMSE ${r(s.rmse)}, p95 ${r(s.p95)} s (n=${s.n})`;
}

export const median = (list: number[]): number => {
  const s = [...list].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? (s[m] ?? NaN) : ((s[m - 1] ?? NaN) + (s[m] ?? NaN)) / 2;
};
