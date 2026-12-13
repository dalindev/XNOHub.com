'use client';
import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { gravityAngle, setHorizon } from '@/lib/space-city/octagon/gravity';
import { vertical } from '@/lib/space-city/octagon/views';
import { bindLook } from './atlas-look';
import { bindMotion } from './atlas-motion';

export function FreeFlight({
  speed,
  setSpeed
}: {
  speed: number;
  setSpeed: React.Dispatch<React.SetStateAction<number>>;
}) {
  const camera = useThree((s) => s.camera);
  const canvas = useThree((s) => s.gl.domElement);
  const pilot = useRef({
    ready: false,
    keys: new Set<string>(),
    jump: false,
    yaw: 0,
    pitch: 0,
    angle: 0,
    rotation: new THREE.Euler(),
    velocity: new THREE.Vector3(),
    target: new THREE.Vector3()
  });
  useEffect(() => {
    const p = pilot.current;
    p.ready = true;
    const up = vertical(camera.position);
    if (up.lengthSq() < 0.5) up.set(0, 1, 0);
    p.angle = Math.atan2(-up.x, up.y);
    const ahead = camera.getWorldDirection(p.target);
    p.pitch = Math.asin(THREE.MathUtils.clamp(ahead.dot(up), -1, 1));
    p.yaw = Math.atan2(ahead.x * up.y - ahead.y * up.x, -ahead.z);
    const look = bindLook(canvas, p),
      motion = bindMotion(p);
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY * (e.deltaMode === 0 ? 1 : 32);
      setSpeed((v) =>
        Math.round(
          THREE.MathUtils.clamp(
            v * Math.exp(-THREE.MathUtils.clamp(delta, -150, 150) * 0.004),
            2,
            8000
          )
        )
      );
    };
    const brake = () => p.velocity.setScalar(0);
    canvas.addEventListener('wheel', wheel, { passive: false });
    window.addEventListener('blur', brake);
    return () => {
      p.ready = false;
      look();
      motion();
      canvas.removeEventListener('wheel', wheel);
      window.removeEventListener('blur', brake);
    };
  }, [camera, canvas, setSpeed]);
  useFrame((_, delta) => {
    const p = pilot.current,
      dt = Math.min(delta, 0.08);
    if (!p.ready) return;
    const held = (a: string, b?: string) =>
      Number(p.keys.has(a) || (!!b && p.keys.has(b)));
    setHorizon(camera, p.angle, p.yaw, p.pitch, p.rotation);
    p.target
      .set(
        held('KeyD', 'ArrowRight') - held('KeyA', 'ArrowLeft'),
        0,
        held('KeyS', 'ArrowDown') - held('KeyW', 'ArrowUp')
      )
      .applyQuaternion(camera.quaternion)
      .addScaledVector(camera.up, held('KeyE', 'Space') - held('KeyQ'))
      .normalize()
      .multiplyScalar(
        0.001 * speed * (held('ShiftLeft', 'ShiftRight') ? 8 : 1)
      );
    p.velocity.lerp(
      p.target,
      1 - Math.exp(-dt * (p.target.lengthSq() ? 9 : 18))
    );
    camera.position.addScaledVector(p.velocity, dt).clampLength(0, 230);
    p.angle = gravityAngle(camera.position, p.angle, dt);
    setHorizon(camera, p.angle, p.yaw, p.pitch, p.rotation);
  }, -1);
  return null;
}
