'use client';
import { bindMotion } from './atlas-motion';
import { bindLook } from './atlas-look';
import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import {
  advanceJump,
  type Walker,
  stepWalker,
  walkPose
} from '@/lib/space-city/octagon/streets';

export function StreetWalker({ origin }: { origin: Walker }) {
  const canvas = useThree((s) => s.gl.domElement);
  const player = useRef({
    ...origin,
    yaw: 0,
    pitch: 0.035,
    height: 0,
    velocity: 0,
    jump: false,
    keys: new Set<string>()
  });
  useEffect(() => {
    const p = player.current;
    Object.assign(p, origin, {
      yaw: 0,
      pitch: 0.035,
      height: 0,
      velocity: 0,
      jump: false
    });
    const detachLook = bindLook(canvas, p);
    const detachMotion = bindMotion(p);
    return () => {
      detachMotion();
      detachLook();
    };
  }, [canvas, origin]);
  useFrame(({ camera }, delta) => {
    const dt = Math.min(delta, 0.08);
    const p = player.current;
    const held = (a: string, b: string) =>
      Number(p.keys.has(a) || p.keys.has(b));
    p.yaw +=
      (Number(p.keys.has('KeyE')) - Number(p.keys.has('KeyQ'))) * dt * 1.7;
    const ahead = held('KeyW', 'ArrowUp') - held('KeyS', 'ArrowDown');
    const side = held('KeyD', 'ArrowRight') - held('KeyA', 'ArrowLeft');
    const speed = held('ShiftLeft', 'ShiftRight') ? 0.007 : 0.00235;
    const distance = (speed * dt) / Math.max(1, Math.hypot(ahead, side));
    const c = Math.cos(p.yaw),
      s = Math.sin(p.yaw);
    stepWalker(
      p,
      (side * c + ahead * s) * distance,
      (side * s - ahead * c) * distance
    );
    advanceJump(p, p.jump, dt);
    p.jump = false;
    const { eye, aim, up } = walkPose(p, p.yaw, p.pitch);
    camera.position.copy(eye).addScaledVector(up, p.height);
    camera.up.copy(up);
    camera.lookAt(aim.addScaledVector(up, p.height));
  });
  return null;
}
