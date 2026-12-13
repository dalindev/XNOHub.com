import { expect, it } from 'vitest';
import { passenger, windowSeat, canStand } from './carriage';
import { skiStep, skiPoint, runLength, buildSnowfield } from './ski';
import { SNOWFIELD, WORLD, elevation } from './world';

it('stands up, crosses to the opposite window and sits down on either service', () => {
  for (const side of [false, true]) {
    const p = passenger(side);
    const direction = side ? 1 : -1;
    for (let i = 0; i < 130; i++) p.advance(0, direction, 0, 2, 1 / 60, false);
    expect(p.eye.z * direction).toBeLessThan(-1);
    for (let i = 0; i < 240; i++) p.advance(0, 0, 0, 2, 1 / 60, i === 0);
    expect(p.eye.y).toBe(windowSeat.y);
    expect(p.eye.z).toBe(direction * windowSeat.z);
  }
  expect(canStand(0, 1)).toBe(false);
  expect(canStand(1.6, -0.91)).toBe(false);
  expect(canStand(16, 0)).toBe(false);
  expect(canStand(1, 2.4)).toBe(false);
});
it('keeps the run just above the graded ridge', () => {
  for (const x of [-25, 0, 25])
    for (let d = 0; d <= runLength; d += 50) {
      const p = skiPoint(x, d);
      expect(
        WORLD.seaRadius -
          Math.hypot(p.x, p.y) -
          elevation(0, SNOWFIELD.u + x * 0.001, p.z)
      ).toBeCloseTo(0.00022, 7);
    }
});
it('brakes, stays between the gates and stops at the terminus', () => {
  const p = { distance: 0, speed: 0, x: 0 };
  for (let i = 0; i < 150; i++) skiStep(p, 0.05, 1, 1, true);
  expect(p.x).toBe(25);
  for (let i = 0; i < 60; i++) skiStep(p, 0.05, -1, 0, false);
  expect(p.speed).toBe(0);
  for (let i = 0; i < 2000; i++) skiStep(p, 0.05, 1, 0, false);
  expect(p.distance).toBe(runLength);
  expect(p.speed).toBe(0);
});
it('keeps the lift and skiers within their instance buffers', () => {
  const field = buildSnowfield();
  field.update(107);
  for (const mesh of field.group.children)
    if ('instanceMatrix' in mesh) {
      const instances = mesh as import('three').InstancedMesh;
      expect(instances.count).toBeLessThanOrEqual(
        instances.instanceMatrix.count
      );
    }
  field.dispose();
});
