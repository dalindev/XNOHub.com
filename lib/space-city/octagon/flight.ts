import * as THREE from 'three';
import { vertical } from './views';

export type Pose = { eye: THREE.Vector3; aim: THREE.Vector3 };

// Tangents are almost vertical near the pedestrian deck. Reversing the
// path gives the same clearance when taking off from a street.
export function streetFlight(
  start: THREE.Vector3,
  rotation: THREE.Quaternion,
  end: Pose,
  landing: boolean
) {
  const a = start.clone(),
    b = end.eye.clone();
  const startRotation = rotation.clone();
  const up = vertical(b);
  const finish = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().lookAt(b, end.aim, up)
  );
  const street = landing ? b : a,
    far = landing ? a : b;
  const distance = a.distanceTo(b);
  const lift = vertical(street);
  const approach = street
    .clone()
    .addScaledVector(lift, Math.min(0.25, distance * 0.5));
  if (landing)
    approach.addScaledVector(
      end.aim.clone().sub(b).normalize(),
      -Math.min(0.065, distance * 0.09)
    );
  const high = street
    .clone()
    .lerp(far, 0.23)
    .addScaledVector(lift, Math.min(5, distance * 0.33));
  const path = landing
    ? new THREE.CubicBezierCurve3(a, high, approach, b)
    : new THREE.CubicBezierCurve3(a, approach, high, b);
  const look = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().lookAt(high, street, lift)
  );
  return {
    duration: THREE.MathUtils.clamp(4 + Math.log1p(distance) * 1.55, 4, 11),
    sample(progress: number, eye: THREE.Vector3, q: THREE.Quaternion) {
      const t = THREE.MathUtils.smootherstep(progress, 0, 1);
      path.getPoint(t, eye);
      q.slerpQuaternions(startRotation, finish, t);
      if (distance > 2) {
        const u = landing ? progress : 1 - progress;
        const blend =
          THREE.MathUtils.smoothstep(u, 0.02, 0.43) *
          (1 - THREE.MathUtils.smoothstep(u, 0.47, 0.88));
        q.slerp(look, blend * 0.78);
      }
    }
  };
}
