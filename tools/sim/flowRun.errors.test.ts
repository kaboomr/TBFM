import { describe, expect, test } from 'vitest';
import { flyFlows } from './flowRun.ts';

const minute = { earlySec: 60, lateSec: 60 };

describe('flows flown to the end', () => {
  test('missed windows and wrong speeds: still far better than no releases, and every plan stays valid', () => {
    const errors = { speed: 0.02, takeoffSec: 120, missed: 0.1 };
    const x = flyFlows(5, errors, minute, { released: true });
    const without = flyFlows(5, errors, minute, { released: false });
    expect(x).toMatchObject({ checkFailures: 0, movedReleases: 0 });
    expect(without.short30 / without.pairs).toBeGreaterThan(0.3);
    expect(x.short30 / x.pairs).toBeLessThan(0.08);
  }, 60_000);
});
