import * as THREE from 'three';
import { WORLD } from './world';

// Axial free fall has no preferred horizon. Keep the last usable frame there
// and in space. Limit roll on re-entry and when crossing the spin axis.
export function gravityAngle(
  position: THREE.Vector3,
  last: number,
  dt: number
) {
  const r = Math.hypot(position.x, position.y);
  if (
    r < WORLD.coreRadius ||
    r > WORLD.apothem + 2 ||
    Math.abs(position.z) > WORLD.length / 2
  )
    return last;
  const offset = Math.atan2(position.x, -position.y) - last;
  return (
    last +
    THREE.MathUtils.clamp(
      Math.atan2(Math.sin(offset), Math.cos(offset)),
      -dt * 3,
      dt * 3
    )
  );
}

export function setHorizon(
  camera: THREE.Camera,
  angle: number,
  heading: number,
  pitch: number,
  rotation: THREE.Euler
) {
  camera.up.set(-Math.sin(angle), Math.cos(angle), 0);
  camera.quaternion.setFromEuler(rotation.set(pitch, -heading, angle, 'ZYX'));
}
