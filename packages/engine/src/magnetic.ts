import type { LatLon } from './types.ts';

/**
 * World Magnetic Model 2025, valid 2025 to 2030. NOAA National Centers for Environmental
 * Information and the British Geological Survey, public domain, https://www.ncei.noaa.gov/products/world-magnetic-model
 * Each row is g, h (nT) and their yearly change, for degree n = 1 to 12 and order m = 0 to n.
 */
const EPOCH = 2025;
const DEGREE = 12;
const WMM: readonly (readonly [number, number, number, number])[] = [
  [-29351.8, 0, 12, 0], [-1410.8, 4545.4, 9.7, -21.5], [-2556.6, 0, -11.6, 0],
  [2951.1, -3133.6, -5.2, -27.7], [1649.3, -815.1, -8, -12.1], [1361, 0, -1.3, 0],
  [-2404.1, -56.6, -4.2, 4], [1243.8, 237.5, 0.4, -0.3], [453.6, -549.5, -15.6, -4.1],
  [895, 0, -1.6, 0], [799.5, 278.6, -2.4, -1.1], [55.7, -133.9, -6, 4.1],
  [-281.1, 212, 5.6, 1.6], [12.1, -375.6, -7, -4.4], [-233.2, 0, 0.6, 0],
  [368.9, 45.4, 1.4, -0.5], [187.2, 220.2, 0, 2.2], [-138.7, -122.9, 0.6, 0.4],
  [-142, 43, 2.2, 1.7], [20.9, 106.1, 0.9, 1.9], [64.4, 0, -0.2, 0],
  [63.8, -18.4, -0.4, 0.3], [76.9, 16.8, 0.9, -1.6], [-115.7, 48.8, 1.2, -0.4],
  [-40.9, -59.8, -0.9, 0.9], [14.9, 10.9, 0.3, 0.7], [-60.7, 72.7, 0.9, 0.9],
  [79.5, 0, -0, 0], [-77, -48.9, -0.1, 0.6], [-8.8, -14.4, -0.1, 0.5],
  [59.3, -1, 0.5, -0.8], [15.8, 23.4, -0.1, 0], [2.5, -7.4, -0.8, -1],
  [-11.1, -25.1, -0.8, 0.6], [14.2, -2.3, 0.8, -0.2], [23.2, 0, -0.1, 0],
  [10.8, 7.1, 0.2, -0.2], [-17.5, -12.6, 0, 0.5], [2, 11.4, 0.5, -0.4],
  [-21.7, -9.7, -0.1, 0.4], [16.9, 12.7, 0.3, -0.5], [15, 0.7, 0.2, -0.6],
  [-16.8, -5.2, -0, 0.3], [0.9, 3.9, 0.2, 0.2], [4.6, 0, -0, 0],
  [7.8, -24.8, -0.1, -0.3], [3, 12.2, 0.1, 0.3], [-0.2, 8.3, 0.3, -0.3],
  [-2.5, -3.3, -0.3, 0.3], [-13.1, -5.2, 0, 0.2], [2.4, 7.2, 0.3, -0.1],
  [8.6, -0.6, -0.1, -0.2], [-8.7, 0.8, 0.1, 0.4], [-12.9, 10, -0.1, 0.1],
  [-1.3, 0, 0.1, 0], [-6.4, 3.3, 0, 0], [0.2, 0, 0.1, -0],
  [2, 2.4, 0.1, -0.2], [-1, 5.3, -0, 0.1], [-0.6, -9.1, -0.3, -0.1],
  [-0.9, 0.4, 0, 0.1], [1.5, -4.2, -0.1, 0], [0.9, -3.8, -0.1, -0.1],
  [-2.7, 0.9, -0, 0.2], [-3.9, -9.1, -0, -0], [2.9, 0, 0, 0],
  [-1.5, 0, -0, -0], [-2.5, 2.9, 0, 0.1], [2.4, -0.6, 0, -0],
  [-0.6, 0.2, 0, 0.1], [-0.1, 0.5, -0.1, -0], [-0.6, -0.3, 0, -0],
  [-0.1, -1.2, -0, 0.1], [1.1, -1.7, -0.1, -0], [-1, -2.9, -0.1, 0],
  [-0.2, -1.8, -0.1, 0], [2.6, -2.3, -0.1, 0], [-2, 0, 0, 0],
  [-0.2, -1.3, 0, -0], [0.3, 0.7, -0, 0], [1.2, 1, -0, -0.1],
  [-1.3, -1.4, -0, 0.1], [0.6, -0, -0, -0], [0.6, 0.6, 0.1, -0],
  [0.5, -0.1, -0, -0], [-0.1, 0.8, 0, 0], [-0.4, 0.1, 0, -0],
  [-0.2, -1, -0.1, -0], [-1.3, 0.1, -0, 0], [-0.7, 0.2, -0.1, -0.1],
];

const RAD = Math.PI / 180;

/**
 * Magnetic variation in degrees at sea level, east positive: true = magnetic + variation.
 * World Magnetic Model Technical Report, spherical harmonic sum with Schmidt semi-normalised
 * Legendre functions, WGS 84. Tested against the values NOAA publishes with the model.
 */
export function magneticVariation({ lat, lon }: LatLon, year: number, heightKm = 0): number {
  const a = 6378.137;
  const f = 1 / 298.257223563;
  const e2 = f * (2 - f);
  const geodetic = lat * RAD;
  const lambda = lon * RAD;
  const curve = a / Math.sqrt(1 - e2 * Math.sin(geodetic) ** 2);
  const x = (curve + heightKm) * Math.cos(geodetic);
  const z = (curve * (1 - e2) + heightKm) * Math.sin(geodetic);
  const r = Math.hypot(x, z);
  const phi = Math.asin(z / r);
  const [s, c] = [Math.sin(phi), Math.cos(phi)];

  // P and dP/dphi by degree and order, from the usual recursion.
  const at = (n: number, m: number): number => (n * (n + 1)) / 2 + m;
  const P = [1];
  const dP = [0];
  let [north, east, down] = [0, 0, 0];
  for (let n = 1; n <= DEGREE; n++) {
    for (let m = 0; m <= n; m++) {
      if (m === n) {
        const k = n === 1 ? 1 : Math.sqrt((2 * n - 1) / (2 * n));
        const [p, d] = [P[at(n - 1, n - 1)] ?? 0, dP[at(n - 1, n - 1)] ?? 0];
        P[at(n, m)] = k * c * p;
        dP[at(n, m)] = k * (c * d - s * p);
      } else {
        const q = Math.sqrt(n * n - m * m);
        const k1 = (2 * n - 1) / q;
        const k2 = m < n - 1 ? Math.sqrt((n - 1) ** 2 - m * m) / q : 0;
        const [p, d] = [P[at(n - 1, m)] ?? 0, dP[at(n - 1, m)] ?? 0];
        P[at(n, m)] = k1 * s * p - (k2 && k2 * (P[at(n - 2, m)] ?? 0));
        dP[at(n, m)] = k1 * (c * p + s * d) - (k2 && k2 * (dP[at(n - 2, m)] ?? 0));
      }
      const [g0, h0, dg, dh] = WMM[at(n, m) - 1] ?? [0, 0, 0, 0];
      const [g, h] = [g0 + dg * (year - EPOCH), h0 + dh * (year - EPOCH)];
      const k = (6371.2 / r) ** (n + 2);
      const [cos, sin] = [Math.cos(m * lambda), Math.sin(m * lambda)];
      north -= k * (g * cos + h * sin) * (dP[at(n, m)] ?? 0);
      east += (k * m * (g * sin - h * cos) * (P[at(n, m)] ?? 0)) / c;
      down -= k * (n + 1) * (g * cos + h * sin) * (P[at(n, m)] ?? 0);
    }
  }
  // Turn from the geocentric to the geodetic vertical.
  const tilt = phi - geodetic;
  return Math.atan2(east, north * Math.cos(tilt) - down * Math.sin(tilt)) / RAD;
}
