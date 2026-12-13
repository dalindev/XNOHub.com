import { describe, expect, it } from 'vitest';
import { cellRandom, fbm2, fbm3, noise2, noise3, ridged2, seeded, smoothstep } from './noise';

describe('repeatable noise', () => {
  it('gives the same numbers every time, and different ones for another seed', () => {
    expect(noise2(12.3, -4.56, 7)).toBe(noise2(12.3, -4.56, 7));
    expect(noise3(1.1, 2.2, 3.3)).toBe(noise3(1.1, 2.2, 3.3));
    expect(noise2(12.3, -4.56, 7)).not.toBe(noise2(12.3, -4.56, 8));
    const a = seeded(42);
    const b = seeded(42);
    for (let i = 0; i < 10; i++) expect(a()).toBe(b());
  });

  it('stays within −1 to 1, is zero on whole numbers, and uses most of that range', () => {
    let lo2 = 0, hi2 = 0, lo3 = 0, hi3 = 0, mean = 0;
    const N = 20000;
    for (let i = 0; i < N; i++) {
      const x = i * 0.137, y = i * 0.0731 - 50, z = i * 0.0419 + 9;
      const a = noise2(x, y);
      const b = noise3(x, y, z);
      lo2 = Math.min(lo2, a); hi2 = Math.max(hi2, a);
      lo3 = Math.min(lo3, b); hi3 = Math.max(hi3, b);
      mean += a / N;
    }
    for (const v of [lo2, lo3]) expect(v).toBeGreaterThanOrEqual(-1.001);
    for (const v of [hi2, hi3]) expect(v).toBeLessThanOrEqual(1.001);
    expect(hi2 - lo2).toBeGreaterThan(1.3);
    expect(hi3 - lo3).toBeGreaterThan(1.3);
    expect(Math.abs(mean)).toBeLessThan(0.03);
    expect(noise2(3, -8)).toBe(0);
    expect(noise3(3, -8, 5)).toBe(0);
  });

  it('is smooth: a millimetre apart is all but the same, across cell edges too', () => {
    for (const x of [0.5, 0.9995, 1, 7.25, -3.0005]) {
      expect(Math.abs(noise2(x + 0.001, 4.4) - noise2(x, 4.4))).toBeLessThan(0.01);
      expect(Math.abs(noise3(2.2, x + 0.001, 4.4) - noise3(2.2, x, 4.4))).toBeLessThan(0.01);
      expect(Math.abs(fbm2(x + 0.001, 1.5, 4) - fbm2(x, 1.5, 4))).toBeLessThan(0.02);
    }
  });

  it('keeps its layered and ridged forms in range', () => {
    for (let i = 0; i < 4000; i++) {
      const x = i * 0.211, y = 30 - i * 0.097;
      expect(Math.abs(fbm2(x, y, 5))).toBeLessThanOrEqual(1);
      expect(Math.abs(fbm3(x, y, x * 0.3, 4))).toBeLessThanOrEqual(1);
      const r = ridged2(x, y, 4);
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThanOrEqual(1);
    }
  });

  it('scatters evenly', () => {
    let sum = 0;
    const seen = new Set<number>();
    for (let i = 0; i < 4000; i++) {
      const r = cellRandom(i % 80, Math.floor(i / 80), 3);
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThan(1);
      sum += r;
      seen.add(Math.floor(r * 10));
    }
    expect(sum / 4000).toBeGreaterThan(0.47);
    expect(sum / 4000).toBeLessThan(0.53);
    expect(seen.size).toBe(10);
    expect(smoothstep(2, 4, 3)).toBe(0.5);
    expect(smoothstep(2, 4, 9)).toBe(1);
  });
});
