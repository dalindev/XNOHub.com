import { expect, it } from 'vitest';
import * as THREE from 'three';
import { avenueLayer, avenuePlant } from './avenue';
import { streetPoint, LANDING } from './streets';

it('keeps distant crowns and only draws nearby leaf instances on the curved deck', () => {
  const root = streetPoint(LANDING.x, LANDING.z);
  const other = streetPoint(LANDING.x + 0.24, LANDING.z);
  const layer = avenueLayer([
    avenuePlant(root, 0.006, 1),
    avenuePlant(other, 0.007, 2)
  ]);
  try {
    const crownCount = layer.proxy.count;
    expect(crownCount).toBeGreaterThan(1);
    const matrix = new THREE.Matrix4();
    for (const eye of [root, other]) {
      layer.update(eye);
      expect(layer.leaves.count).toBe(1);
      layer.leaves.getMatrixAt(0, matrix);
      const base = new THREE.Vector3().setFromMatrixPosition(matrix);
      expect(base.distanceTo(eye)).toBeLessThan(0.000005);
      const up = new THREE.Vector3().setFromMatrixColumn(matrix, 1).normalize();
      expect(
        up.dot(new THREE.Vector3(-eye.x, -eye.y, 0).normalize())
      ).toBeCloseTo(1);
    }
    layer.update(new THREE.Vector3());
    expect(layer.leaves.count).toBe(0);
    expect(layer.leaves.visible).toBe(false);
    expect(layer.proxy.count).toBe(crownCount);
  } finally {
    layer.dispose();
  }
});
