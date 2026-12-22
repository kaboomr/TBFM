import { expect, test } from 'vitest';
import { LEVELS, simulate, summarise } from './simulate.ts';
import { KATL, KDFW } from './traffic.ts';

const rush = { count: 45, overSec: 3600, extraSec: 0 };
const level = (name: string): (typeof LEVELS)[number] => LEVELS.find((l) => l.name === name) ?? { name, speed: 0, etaSec: 0, pilot: 0 };

test.each([KATL, KDFW])('$icao: without errors, metered flights are never well short of their spacing, and nothing stacks', (airport) => {
  const runs = [1, 2].map((seed) => simulate(airport, seed, level('none'), true, rush));
  const on = summarise(runs);
  expect(on).toMatchObject({ invalid: 0, stacksPerRush: 0 });
  expect(on.wellShort).toBeLessThan(0.005); // only pop-ups that connect too close in to be helped
});

test('with medium errors, metering removes most of the pairs that would be too close', () => {
  const [on, off] = [true, false].map((metered) => summarise([1, 2].map((seed) => simulate(KATL, seed, level('medium'), metered, rush))));
  expect(on?.invalid).toBe(0);
  expect(on?.tooClose).toBeLessThan((off?.tooClose ?? 0) / 2);
  expect(on?.wellShort).toBeLessThan((off?.wellShort ?? 0) / 5);
});
