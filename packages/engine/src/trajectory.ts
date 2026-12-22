import { casToTas, soundKt } from './atmosphere.ts';
import { bearingDeg, destination, distanceNm } from './geo.ts';
import { interpolate, type Performance, type PerformanceData } from './performance.ts';
import type { RoutePoint } from './route.ts';
import type { LatLon, Sec } from './types.ts';
import { groundspeed, stillAir, type WeatherAt } from './wind.ts';

/** Our assumptions for the shape of a flight. */
export const FLIGHT = {
  /** A 3 degree descent: 6076 ft x tan(3 deg). */
  descentFtPerNm: 318,
  /** 14 CFR 91.117(a): 250 kt below 10,000 ft. */
  speedLimitFt: 10_000,
  speedLimitKt: 250,
  initialClimbFt: 3000,
  /** How quickly a difference between observed and modelled speed is forgotten in climb and descent. */
  speedFadeSec: 600,
  stepNm: 1,
  cruiseStepNm: 10,
  slowestKt: 40,
};

export interface Crossing {
  name: string;
  position: LatLon;
  eta: Sec;
  altitudeFt: number;
  groundspeedKt: number;
  /** Miles flown to get here. */
  distanceNm: number;
}

export interface FlightState {
  at: Sec;
  altitudeFt: number;
  /** Height of the runway, for a flight that has not taken off. */
  departureFt: number | null;
  /** May still climb towards cruise. False once the descent has begun. */
  mayClimb: boolean;
  cruiseAltitudeFt: number;
  cruiseTasKt: number;
  /** Groundspeed to use in cruise wherever there is no wind data. */
  cruiseNoWindKt: number;
  /** Observed / modelled airspeed now. Fades to 1. */
  speedRatio: number;
  /** Share of normal speed, for the earliest and latest times. */
  speedFactor: number;
}

/** Highest altitude at each distance to go: a 3 degree path bent to meet the STAR's limits. */
function descentPath(path: RoutePoint[], toGo: number[], fieldFt: number): [number, number][] {
  const table: [number, number][] = [[0, fieldFt]];
  let [lastNm, lastFt] = [0, fieldFt];
  for (let i = path.length - 2; i >= 0; i--) {
    const limit = path[i]?.limit;
    const nm = toGo[i] ?? 0;
    if (!limit || (limit[0] === null && limit[1] === null) || nm <= lastNm) continue;
    let ft = lastFt + FLIGHT.descentFtPerNm * (nm - lastNm);
    if (limit[1] !== null && ft > limit[1]) {
      // Held down by the limit: level after the fix, then the normal 3 degree path.
      ft = Math.max(limit[1], lastFt);
      table.push([lastNm + (ft - lastFt) / FLIGHT.descentFtPerNm, ft]);
    }
    if (limit[0] !== null) ft = Math.max(ft, limit[0]);
    table.push([nm, ft]);
    [lastNm, lastFt] = [nm, ft];
  }
  table.push([lastNm + 60_000 / FLIGHT.descentFtPerNm, lastFt + 60_000]);
  return table;
}

/**
 * Fly a path from its first point to its last, adding distance / groundspeed step by step.
 * Kinematic model, no thrust or drag: VATSIM has no weight or thrust data (PROMPT.md).
 */
export function fly(
  path: RoutePoint[],
  start: FlightState,
  perf: Performance,
  terminal: PerformanceData['terminal'],
  fieldFt: number,
  weather: WeatherAt | null,
): { crossings: Crossing[]; usedStillAir: boolean } {
  const legs = path.slice(1).map((p, i) => {
    const from = path[i]?.position ?? p.position;
    return { from, to: p, nm: distanceNm(from, p.position) };
  });
  const toGo = [0];
  for (const l of legs.toReversed()) toGo.unshift((toGo[0] ?? 0) + l.nm);
  const descent = descentPath(path, toGo, fieldFt);
  const speedLimits = path.flatMap((p, i) => (p.limit?.[2] ? [[toGo[i] ?? 0, p.limit[2]] as const] : []));

  const { profile } = perf;
  let t = start.at;
  let alt = start.altitudeFt;
  let mayClimb = start.mayClimb;
  let remaining = toGo[0] ?? 0;
  let flown = 0;
  let gs: number = FLIGHT.slowestKt;
  let usedStillAir = false;
  const crossings: Crossing[] = [];

  for (const leg of legs) {
    let done = 0;
    while (done < leg.nm - 1e-9) {
      const pathFt = interpolate(descent, remaining);
      const target = Math.min(start.cruiseAltitudeFt, pathFt);
      const climbing = mayClimb && alt < target - 50;
      const descending = !climbing && pathFt < start.cruiseAltitudeFt;
      if (descending) mayClimb = false;
      const steady = !climbing && !descending;
      // Long steps only where nothing changes before the next one.
      const roomToDescent = remaining - (descent.at(-1)?.[0] ?? 0) - 1;
      const step = Math.min(leg.nm - done, steady && roomToDescent > FLIGHT.cruiseStepNm ? FLIGHT.cruiseStepNm : FLIGHT.stepNm);

      const middle = destination(leg.from, bearingDeg(leg.from, leg.to.position), done + step / 2);
      let w = weather?.(middle, alt, t) ?? null;
      const windKnown = w !== null;
      if (!w) {
        w = stillAir(alt);
        usedStillAir = true;
      }

      const ratio = 1 + (start.speedRatio - 1) * Math.exp(-(t - start.at) / FLIGHT.speedFadeSec);
      // Highest CAS allowed here. A fast pilot is still taken to slow down for STAR and
      // approach speeds, but one already above 250 kt low down is taken at their word.
      let limitKt = alt < FLIGHT.speedLimitFt ? FLIGHT.speedLimitKt * (steady ? 1 : Math.max(1, ratio)) : Infinity;
      if (!climbing) {
        for (const [nm, kt] of [...speedLimits, ...terminal.caps]) if (remaining <= nm) limitKt = Math.min(limitKt, kt);
        if (remaining <= terminal.finalNm) limitKt = Math.min(limitKt, perf.approachKt);
      }
      let tas: number;
      if (steady) tas = windKnown ? start.cruiseTasKt : start.cruiseNoWindKt;
      else {
        let cas = climbing ? profile.climbCasKt : profile.descentCasKt;
        if (start.departureFt !== null && climbing && alt < start.departureFt + FLIGHT.initialClimbFt) cas = profile.initialCasKt;
        const mach = climbing ? profile.climbMach : profile.descentMach;
        tas = Math.min(casToTas(cas * ratio, alt, w.tempK), mach * ratio * soundKt(w.tempK));
      }
      if (limitKt < Infinity) tas = Math.min(tas, casToTas(limitKt, alt, w.tempK));
      gs = Math.max(FLIGHT.slowestKt, groundspeed(tas * start.speedFactor, bearingDeg(middle, leg.to.position), w));
      const dt = (3600 * step) / gs;

      done += step;
      remaining -= step;
      t += dt;
      if (climbing) alt = Math.min(target, alt + (interpolate(profile.climbFpm, alt) * dt) / 60);
      else if (descending) alt = Math.max(Math.min(alt, interpolate(descent, remaining)), alt - (profile.maxDescentFpm * dt) / 60);
    }
    flown += leg.nm;
    crossings.push({ name: leg.to.name, position: leg.to.position, eta: t, altitudeFt: alt, groundspeedKt: gs, distanceNm: flown });
  }
  return { crossings, usedStillAir };
}
