import { expect, it } from 'vitest';
import { harbourLine, PORT_U, PORT_Z } from './harbour';
import { elevation, WORLD } from './world';

it('keeps the harbour approach above terrain to the landward side of the quay', () => {
  const route = harbourLine();
  expect(route.getLength()).toBeGreaterThan(38);
  for (const p of route.getSpacedPoints(1200)) {
    const u = Math.atan2(p.x, -p.y) * WORLD.seaRadius;
    const altitude = WORLD.seaRadius - Math.hypot(p.x, p.y);
    expect(
      altitude - elevation(0, u, p.z),
      'rail clearance at ' + p.z
    ).toBeGreaterThan(0.005);
  }
  expect(elevation(0, PORT_U - 0.65, PORT_Z)).toBeLessThan(0);
  expect(elevation(0, PORT_U + 0.4, PORT_Z)).toBeGreaterThan(0);
});
