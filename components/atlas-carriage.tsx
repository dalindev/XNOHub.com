'use client';

import { useLayoutEffect, useMemo, useRef, useEffect } from 'react';
import { useThree, useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { buildCarriage, passenger } from '@/lib/space-city/octagon/carriage';
import { bindMotion } from './atlas-motion';
import { bindLook } from './atlas-look';

export function AtlasCarriage({
  valleySide = false
}: {
  valleySide?: boolean;
}) {
  const cabin = useMemo(() => buildCarriage(), []);
  const getScene = useThree((s) => s.get);
  const canvas = useThree((s) => s.gl.domElement);
  const rider = useMemo(() => passenger(valleySide), [valleySide]);
  const input = useRef({ keys: new Set<string>(), jump: false });
  const gaze = useRef({
    yaw: valleySide ? Math.PI - 0.61 : 0.61,
    pitch: -0.055
  });
  const swivel = useMemo(() => new THREE.Euler(0, 0, 0, 'YXZ'), []);
  const cabinUp = useMemo(() => new THREE.Vector3(), []);
  const local = useMemo(() => new THREE.Quaternion(), []);
  useEffect(() => () => cabin.dispose(), [cabin]);
  useLayoutEffect(() => {
    const { camera } = getScene();
    if (!(camera instanceof THREE.PerspectiveCamera)) return;
    const { near, fov } = camera;
    camera.near = 0.00014;
    camera.fov = 77;
    camera.updateProjectionMatrix();
    const detachMotion = bindMotion(input.current, true);
    const detach = bindLook(canvas, gaze.current);
    return () => {
      delete canvas.dataset.passenger;
      detachMotion();
      detach();
      camera.near = near;
      camera.fov = fov;
      camera.updateProjectionMatrix();
    };
  }, [getScene, canvas]);
  // Parent rail pose is updated first. Never overwrite the passenger's local gaze.
  useFrame(({ camera }, delta) => {
    const p = input.current;
    const held = (a: string, b: string) =>
      Number(p.keys.has(a) || p.keys.has(b));
    const dt = Math.min(0.06, delta);
    gaze.current.yaw +=
      (Number(p.keys.has('KeyE')) - Number(p.keys.has('KeyQ'))) * dt * 1.7;
    rider.advance(
      gaze.current.yaw,
      held('KeyW', 'ArrowUp') - held('KeyS', 'ArrowDown'),
      held('KeyD', 'ArrowRight') - held('KeyA', 'ArrowLeft'),
      held('ShiftLeft', 'ShiftRight') ? 3 : 1.55,
      dt,
      p.jump
    );
    p.jump = false;
    if (process.env.NODE_ENV === 'development')
      canvas.dataset.passenger = rider.eye
        .toArray()
        .map((n) => n.toFixed(3))
        .join(',');
    cabin.root.updateWorldMatrix(true, false);
    camera.position.copy(rider.eye).applyMatrix4(cabin.root.matrixWorld);
    cabin.root.getWorldQuaternion(camera.quaternion);
    // Level the passenger against local gravity even on a straight bridge or a grade.
    camera.up.set(-camera.position.x, -camera.position.y, 0).normalize();
    cabinUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
    camera.quaternion.premultiply(local.setFromUnitVectors(cabinUp, camera.up));
    swivel.set(gaze.current.pitch, -gaze.current.yaw, 0, 'YXZ');
    camera.quaternion.multiply(local.setFromEuler(swivel));
  }, -1);
  return <primitive object={cabin.root} />;
}
