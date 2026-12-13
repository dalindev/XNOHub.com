import { it, expect } from 'vitest';
import * as THREE from 'three';
import { gravityAngle, setHorizon } from './gravity';
import { RAIL_RADIUS, indexAt, route, STEP } from './network';

it('takes a shortest path and stops at each requested station in both modes', () => {
  for (let from = 0; from < 8; from++)
    for (let to = 0; to < 8; to++)
      for (const air of [false, true]) {
        const leg = route({ from, to, air });
        expect(Math.abs(leg.hops)).toBeLessThanOrEqual(4);
        expect(indexAt(leg.sample(0).angle)).toBe(from);
        const pose = leg.sample(leg.duration + 1);
        expect(indexAt(pose.angle)).toBe(to);
        expect(pose.done).toBe(true);
      }
});
it('holds heading and pitch against local gravity through a full revolution', () => {
  const camera = new THREE.PerspectiveCamera(),
    rotation = new THREE.Euler();
  let angle = 0;
  for (let i = 0; i <= 800; i++) {
    const a = (i * STEP) / 100;
    camera.position.set(
      Math.sin(a) * RAIL_RADIUS,
      -Math.cos(a) * RAIL_RADIUS,
      0
    );
    angle = gravityAngle(camera.position, angle, 0.016);
    setHorizon(camera, angle, 0.64, -0.34, rotation);
    const up = camera.position.clone().normalize().negate();
    expect(camera.up.dot(up)).toBeCloseTo(1, 8);
    expect(
      new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion).dot(up)
    ).toBeCloseTo(0, 8);
    expect(camera.getWorldDirection(new THREE.Vector3()).dot(up)).toBeCloseTo(
      Math.sin(-0.34),
      8
    );
  }
  expect(gravityAngle(new THREE.Vector3(), angle, 0.016)).toBe(angle);
  expect(
    Math.abs(gravityAngle(new THREE.Vector3(0, 8, 0), angle, 0.016) - angle)
  ).toBeLessThan(0.05);
});
