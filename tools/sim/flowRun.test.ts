import { describe, expect, test } from 'vitest';
import { flyFlows } from './flowRun.ts';

const minute = { earlySec: 60, lateSec: 60 };

describe('flows flown to the end', () => {
  test('pilots anywhere inside the window: nobody is too close, at the fix or at any join, and no issued time moves', () => {
    const x = flyFlows(5, { speed: 0, takeoffSec: 120, missed: 0 }, minute, { released: true });
    expect(x).toMatchObject({ short: 0, checkFailures: 0, movedReleases: 0 });
    expect(x.pairs).toBeGreaterThan(50);
  }, 60_000);

  test('missed windows and wrong speeds: still far better than no releases, and every plan stays valid', () => {
    const errors = { speed: 0.02, takeoffSec: 120, missed: 0.1 };
    const x = flyFlows(5, errors, minute, { released: true });
    const without = flyFlows(5, errors, minute, { released: false });
    expect(x).toMatchObject({ checkFailures: 0, movedReleases: 0 });
    expect(without.short30 / without.pairs).toBeGreaterThan(0.3);
    expect(x.short30 / x.pairs).toBeLessThan(0.08);
  }, 60_000);
});
