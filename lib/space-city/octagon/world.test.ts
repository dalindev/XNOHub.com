import { expect, it } from 'vitest';
import { elevation, HALF_ARC, REGIONS, riverAcross, WORLD, worldPoint } from './world';

it('joins neighbouring sea-level arcs and keeps them inside all eight hull planes', () => {
  for (let face = 0; face < REGIONS.length; face++) {
    const left = worldPoint(face, HALF_ARC, 3, 0);
    const right = worldPoint((face + 1) % 8, -HALF_ARC, 3, 0);
    expect(Math.hypot(...left.map((x, i) => x - right[i]))).toBeLessThan(1e-10);
    expect(Math.hypot(left[0], left[1])).toBeLessThan(WORLD.apothem);
  }
});

it('keeps the river descending from the headwaters to the estuary in every region', () => {
  for (let face = 0; face < REGIONS.length; face++) {
    let previous = Infinity;
    for (let z = -60; z <= 15; z += 0.5) {
      const bed = elevation(face, riverAcross(face, z), z);
      expect(bed).toBeLessThan(previous);
      previous = bed;
    }
  }
});
