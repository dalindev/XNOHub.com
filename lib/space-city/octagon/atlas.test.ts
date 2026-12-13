import { expect, it } from 'vitest';
import { neighbourhoods, DISTRICTS } from './plan';
import { destinationFrom, destinations, viewpoint, vertical } from './views';
import { WORLD, elevation } from './world';

it('resolves deep links safely and starts scenic shots above the local ground', () => {
  expect(destinationFrom('__proto__')).toBe('basin');
  for (const key of Object.keys(destinations)) {
    const id = destinationFrom(key);
    expect(id).toBe(key);
    if (id === 'metro' || id === 'train' || id === 'arrival' || id === 'hull')
      continue;
    const { eye, aim } = viewpoint(id);
    const u = Math.atan2(eye.x, -eye.y) * WORLD.seaRadius;
    const height = WORLD.seaRadius - Math.hypot(eye.x, eye.y);
    expect(height, id).toBeGreaterThan(Math.max(0, elevation(0, u, eye.z)));
    expect(vertical(eye).length()).toBeCloseTo(1);
    expect(eye.distanceTo(aim)).toBeGreaterThan(0.015);
  }
});

it('reserves the river and rail corridor and keeps neighbourhoods reproducible', () => {
  for (const district of DISTRICTS) {
    const parcels = neighbourhoods(0, district);
    expect(parcels.length).toBeGreaterThan(10);
    expect(parcels).toEqual(neighbourhoods(0, district));
    expect(
      parcels.every((p) => Math.abs(p.offset) > 0.8 && p.offset < 3.5)
    ).toBe(true);
    expect(new Set(parcels.map((p) => [p.offset, p.z].join())).size).toBe(
      parcels.length
    );
  }
});
