/**
 * Print the simulation results as tables.
 *
 *   node tools/sim/run.ts KATL [rushes]
 */
import { LEVELS, simulate, summarise, type Summary } from './simulate.ts';
import { KATL, KDFW } from './traffic.ts';

const airport = process.argv[2] === 'KDFW' ? KDFW : KATL;
const rushes = Number(process.argv[3] ?? 20);
const percent = (x: number): string => `${(100 * x).toFixed(1)}%`;
const each = (level: (typeof LEVELS)[number], metered: boolean, extraSec = 0): Summary =>
  summarise(Array.from({ length: rushes }, (_, i) => simulate(airport, i + 1, level, metered, { count: 60, overSec: 5400, extraSec })));

console.log(`${airport.icao}, ${rushes} rushes of 60 flights in 90 minutes\n`);
console.log('| Errors | Metering | Too close | Over 1 nm short | Stacks per rush | Miles above minimum, mean ± spread | Early joins too close | Mean delay | Failed checks |');
console.log('|---|---|---|---|---|---|---|---|---|');
for (const level of LEVELS) {
  for (const metered of [false, true]) {
    const s = each(level, metered);
    console.log(
      `| ${level.name} | ${metered ? 'on' : 'off'} | ${percent(s.tooClose)} | ${percent(s.wellShort)} | ${s.stacksPerRush.toFixed(1)} | ${s.spareNm.toFixed(1)} ± ${s.spreadNm.toFixed(1)} | ${percent(s.earlyTooClose)} | ${s.delaySec.toFixed(0)} s | ${metered ? `${s.invalid} of ${s.updates}` : 'n/a'} |`,
    );
  }
}
const medium = LEVELS[2];
if (medium) {
  console.log('\n| Extra spacing, medium errors | Too close | Over 1 nm short | Mean delay |\n|---|---|---|---|');
  for (const extra of [0, 10, 20, 30]) {
    const s = each(medium, true, extra);
    console.log(`| ${extra} s | ${percent(s.tooClose)} | ${percent(s.wellShort)} | ${s.delaySec.toFixed(0)} s |`);
  }
}
