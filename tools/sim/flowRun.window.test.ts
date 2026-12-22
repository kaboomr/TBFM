import { describe, expect, test } from 'vitest';
import { flyFlows } from './flowRun.ts';

const minute = { earlySec: 60, lateSec: 60 };

describe('flows flown to the end', () => {
  test('pilots anywhere inside the window: nobody is too close, at the fix or at any join, and no issued time moves', () => {
    const x = flyFlows(5, { speed: 0, takeoffSec: 120, missed: 0 }, minute, { released: true });
    expect(x).toMatchObject({ short: 0, checkFailures: 0, movedReleases: 0 });
    expect(x.pairs).toBeGreaterThan(50);
  }, 60_000);
});
