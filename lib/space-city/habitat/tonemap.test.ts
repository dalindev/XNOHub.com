import { describe, expect, it } from 'vitest';
import { aces, acesInverse } from './tonemap';

describe('the film’s tone curve', () => {
  it('maps 18% grey to about half-way up the display', () => {
    const [r, g, b] = aces([0.18, 0.18, 0.18]);
    // 0.214 linear is sRGB 0.5.
    expect(r).toBeGreaterThan(0.19);
    expect(r).toBeLessThan(0.24);
    expect(Math.abs(r - g)).toBeLessThan(0.01);
    expect(Math.abs(g - b)).toBeLessThan(0.01);
  });

  it('returns a display colour unchanged after the inverse and the curve again', () => {
    const colours: [number, number, number][] = [
      [0, 0, 0],
      [0.02, 0.03, 0.08],
      [0.2, 0.4, 0.7],
      [0.9, 0.5, 0.1],
      [0.6, 0.6, 0.6],
      [0.95, 0.95, 0.95]
    ];
    for (const c of colours) {
      const back = aces(acesInverse(c));
      for (let i = 0; i < 3; i++) expect(Math.abs(back[i] - c[i])).toBeLessThan(0.004);
    }
  });

  it('keeps pure white finite: about 15 times diffuse white', () => {
    const [r, g, b] = acesInverse([1, 1, 1]);
    for (const x of [r, g, b]) {
      expect(Number.isFinite(x)).toBe(true);
      expect(x).toBeGreaterThan(4);
      expect(x).toBeLessThan(40);
    }
  });
});
