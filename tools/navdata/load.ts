import { readdirSync, readFileSync } from 'node:fs';
import type { NavData, PerformanceData } from '../../packages/engine/src/index.ts';

const NAV = new URL('../../apps/web/public/nav/', import.meta.url);
const CONFIG = new URL('../../config/performance/', import.meta.url);
const json = (base: URL, name: string): unknown => JSON.parse(readFileSync(new URL(name, base), 'utf8'));

/** The navigation data the app ships, with every airport loaded. For tests and tools. */
export function loadNav(): NavData {
  const { effective } = json(NAV, 'meta.json') as { effective: string };
  return {
    effective,
    points: json(NAV, 'points.json') as NavData['points'],
    variation: json(NAV, 'variation.json') as NonNullable<NavData['variation']>,
    airways: json(NAV, 'airways.json') as NavData['airways'],
    centers: json(NAV, 'centers.json') as NonNullable<NavData['centers']>,
    airports: json(NAV, 'airports.json') as NavData['airports'],
    world: json(NAV, 'world.json') as NonNullable<NavData['world']>,
    procedures: Object.assign({}, ...readdirSync(new URL('procedures/', NAV)).map((f) => json(NAV, `procedures/${f}`))) as NavData['procedures'],
  };
}

export function loadPerformance(): PerformanceData {
  const { profiles, terminal } = json(CONFIG, 'profiles.json') as PerformanceData;
  const { types } = json(CONFIG, 'aircraft.json') as PerformanceData;
  return { profiles, terminal, types };
}
