import { describe, expect, it } from 'vitest';
import { padStick } from './input';

describe('a controller’s sticks', () => {
  it('ignore a stick resting near the middle', () => {
    expect(padStick(0.1, -0.08)).toEqual([0, 0]);
    expect(padStick(0, 0)).toEqual([0, 0]);
  });

  it('start from nothing at the edge of the dead zone and reach full at the rim', () => {
    const [x0] = padStick(0.17, 0);
    expect(x0).toBeGreaterThan(0);
    expect(x0).toBeLessThan(0.02);
    const [x1, y1] = padStick(0, -1);
    expect(x1).toBe(0);
    expect(y1).toBeCloseTo(-1, 9);
  });

  it('keep a diagonal’s direction and never go past full', () => {
    const [x, y] = padStick(0.9, 0.9);
    expect(x).toBeCloseTo(y, 9);
    expect(Math.hypot(x, y)).toBeCloseTo(1, 9);
    const [hx, hy] = padStick(0.4, 0.3);
    expect(hy / hx).toBeCloseTo(0.75, 9);
  });
});
