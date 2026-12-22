import type { Arriving } from './match.ts';
import type { Sec } from './types.ts';

/** Our assumptions for steadying ETAs before they are used. */
export const SMOOTH = {
  /** Share of a small change taken at each update. */
  share: 0.3,
  /** A bigger change than this is a reroute, a hold or a shortcut, not noise. */
  jumpSec: 60,
  /** Updates a big change must last before it is believed. */
  lasting: 2,
};

/** By flight id: the landing time in use, how long a big change has lasted, and what it was worked out from. */
export type Smoothing = Record<string, { runway: string; eta: Sec; waiting: number; route?: string; unsure?: boolean }>;

/**
 * Average out small ETA changes, and accept large lasting ones at once. VATSIM
 * approximation: feed positions are 15 s apart and pilots' speeds wander. A new route, as after
 * a direct, is believed at once, and so is the first time worked out with a known direction.
 */
export function smooth(state: Smoothing, flights: Arriving[]): { state: Smoothing; flights: Arriving[]; jumped: Set<string> } {
  const next: Smoothing = {};
  const jumped = new Set<string>();
  const steady = flights.map((f) => {
    const old = state[f.id];
    const option = f.options.find((o) => o.runway === old?.runway) ?? f.options[0];
    const raw = option?.stops.at(-1)?.eta;
    if (!option || raw === undefined) return f;
    let eta = raw;
    let waiting = 0;
    const news = old && ((old.route !== undefined && old.route !== f.route) || (old.unsure && !f.unsure));
    if (news) {
      if (Math.abs(raw - old.eta) > SMOOTH.jumpSec) jumped.add(f.id);
    } else if (old && old.runway === option.runway) {
      if (Math.abs(raw - old.eta) <= SMOOTH.jumpSec) eta = old.eta + SMOOTH.share * (raw - old.eta);
      else if (old.waiting + 1 < SMOOTH.lasting) [eta, waiting] = [old.eta, old.waiting + 1];
      else jumped.add(f.id);
    }
    next[f.id] = { runway: option.runway, eta, waiting, ...(f.route !== undefined && { route: f.route }), ...(f.unsure && { unsure: true }) };
    const shift = Math.round(eta - raw);
    if (shift === 0) return f;
    return { ...f, options: f.options.map((o) => ({ ...o, stops: o.stops.map((s) => ({ ...s, eta: s.eta + shift })) })) };
  });
  return { state: next, flights: steady, jumped };
}
