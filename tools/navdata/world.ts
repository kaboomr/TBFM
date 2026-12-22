/**
 * Airports outside the FAA data, so that flights to and from other countries can be planned:
 *   node tools/navdata/world.ts --csv airports.csv --out apps/web/public/nav
 * The file is https://davidmegginson.github.io/ourairports-data/airports.csv from OurAirports,
 * which is released to the public domain, with no guarantee of accuracy. Run it after build.ts.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { parseCsv } from './csv.ts';

const { values: args } = parseArgs({ options: { csv: { type: 'string' }, out: { type: 'string' } } });
if (!args.csv || !args.out) throw new Error('Needs --csv and --out');
const faa = JSON.parse(readFileSync(join(args.out, 'airports.json'), 'utf8')) as Record<string, unknown>;

const world: Record<string, [number, number, number]> = {};
for (const r of parseCsv(readFileSync(args.csv, 'utf8'))) {
  const icao = r.icao_code || r.ident || '';
  if (!/^[A-Z]{4}$/.test(icao) || Object.hasOwn(faa, icao) || /closed|heliport|balloonport/.test(r.type ?? '')) continue;
  const [lat, lon] = [Number(r.latitude_deg), Number(r.longitude_deg)];
  if (!r.latitude_deg || !r.longitude_deg || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) throw new Error(`Bad position for ${icao}`);
  // About 10 m, which is plenty for an airport.
  world[icao] = [Math.round(lat * 1e4) / 1e4, Math.round(lon * 1e4) / 1e4, Math.round(Number(r.elevation_ft) || 0)];
}
const text = JSON.stringify(Object.fromEntries(Object.entries(world).sort(([a], [b]) => (a < b ? -1 : 1))));
writeFileSync(join(args.out, 'world.json'), text);
console.log(`${Object.keys(world).length} airports, ${(text.length / 1e3).toFixed(0)} KB`);
