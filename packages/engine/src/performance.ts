export type Engine = 'jet' | 'turboprop' | 'piston';

/** Speeds and rates for one kind of engine. All are assumptions until measured. */
export interface Profile {
  /** Below 3000 ft above the departure airport. */
  initialCasKt: number;
  climbCasKt: number;
  climbMach: number;
  /** [altitude ft, rate ft/min], joined by straight lines. */
  climbFpm: [number, number][];
  cruiseTasKt: number;
  /** A filed or observed airspeed outside this is not believed. */
  tasRangeKt: [number, number];
  cruiseAltitudeFt: number;
  descentMach: number;
  descentCasKt: number;
  maxDescentFpm: number;
  /** Fastest and slowest sensible speed, as a share of normal. */
  fastFactor: number;
  slowFactor: number;
}

export interface PerformanceData {
  profiles: Record<Engine, Profile>;
  terminal: { caps: [number, number][]; finalNm: number };
  /** From the FAA database: [engine, approach speed kt, CWT category]. */
  types: Record<string, [Engine, number | null, string]>;
}

export interface Performance {
  profile: Profile;
  approachKt: number;
  /** False when the type is missing or not in the FAA database. */
  known: boolean;
}

const DEFAULT_APPROACH: Record<Engine, number> = { jet: 135, turboprop: 110, piston: 75 }; // ours

/** Unknown types are flown as a jet, the most common kind on VATSIM airline routes (ours). */
export function performanceFor(type: string, data: PerformanceData): Performance {
  const row = Object.hasOwn(data.types, type) ? data.types[type] : undefined;
  const engine = row?.[0] ?? 'jet';
  return { profile: data.profiles[engine], approachKt: row?.[1] ?? DEFAULT_APPROACH[engine], known: row !== undefined };
}

/** Straight lines between the points of a table, held at both ends. */
export function interpolate(table: [number, number][], x: number): number {
  let before = table[0];
  for (const point of table) {
    if (point[0] > x) {
      if (!before || before === point) return point[1];
      return before[1] + ((point[1] - before[1]) * (x - before[0])) / (point[0] - before[0]);
    }
    before = point;
  }
  return before?.[1] ?? 0;
}
