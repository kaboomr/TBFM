/** Standard atmosphere and airspeed conversion. Altitudes in ft, speeds in kt, temperatures in K. */

const T0 = 288.15;
const P0_MB = 1013.25;
const LAPSE_PER_FT = 0.0065 * 0.3048;
const TROPOPAUSE_FT = 11000 / 0.3048;
const EXPONENT = 9.80665 / (287.05287 * 0.0065);
const KT = 1852 / 3600; // m/s

/** ICAO standard atmosphere temperature. */
export function standardTempK(altFt: number): number {
  return T0 - LAPSE_PER_FT * Math.min(altFt, TROPOPAUSE_FT);
}

/** ICAO standard atmosphere pressure. */
export function pressureMb(altFt: number): number {
  const low = P0_MB * (standardTempK(altFt) / T0) ** EXPONENT;
  if (altFt <= TROPOPAUSE_FT) return low;
  return low * Math.exp((-9.80665 * (altFt - TROPOPAUSE_FT) * 0.3048) / (287.05287 * standardTempK(altFt)));
}

/** Speed of sound. */
export const soundKt = (tempK: number): number => Math.sqrt(1.4 * 287.05287 * tempK) / KT;

/** Calibrated to true airspeed: tbfm-reference.pdf eq. E8 (compressible flow). */
export function casToTas(casKt: number, altFt: number, tempK: number): number {
  const v = casKt * KT;
  const sevenR = 7 * 287.05287;
  const impact = ((1 + (v * v) / (sevenR * T0)) ** 3.5 - 1) / (pressureMb(altFt) / P0_MB);
  return Math.sqrt(sevenR * tempK * ((impact + 1) ** (2 / 7) - 1)) / KT;
}
