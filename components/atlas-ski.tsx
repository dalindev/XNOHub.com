'use client';
import { useMemo, useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { bindLook } from './atlas-look';
import { bindMotion } from './atlas-motion';
import { buildSnowfield, skiPose, skiStep } from '@/lib/space-city/octagon/ski';

export function Snowfield({ active }: { active: boolean }) {
  const field = useMemo(() => buildSnowfield(), []);
  const clock = useRef(0);
  useEffect(() => () => field.dispose(), [field]);
  useFrame((_, dt) => {
    clock.current += Math.min(dt, 0.08);
    field.update(clock.current);
  });
  return (
    <>
      <primitive object={field.group} />
      {active && <Skier />}
    </>
  );
}
function Skier() {
  const canvas = useThree((s) => s.gl.domElement);
  const initial = { x: 0, distance: 0, speed: 0, yaw: 0, pitch: 0 };
  const player = useRef({ ...initial, keys: new Set<string>(), jump: false });
  useEffect(() => {
    const p = player.current;
    const look = bindLook(canvas, p),
      move = bindMotion(p);
    return () => {
      look();
      move();
      canvas.removeAttribute('data-skier');
    };
  }, [canvas]);
  useFrame(({ camera }, delta) => {
    const p = player.current;
    const held = (a: string, b: string) =>
      Number(p.keys.has(a) || p.keys.has(b));
    if (p.jump) Object.assign(p, initial, { jump: false });
    else
      skiStep(
        p,
        Math.min(0.08, delta),
        held('KeyW', 'ArrowUp') - held('KeyS', 'ArrowDown'),
        held('KeyD', 'ArrowRight') - held('KeyA', 'ArrowLeft'),
        !!held('ShiftLeft', 'ShiftRight')
      );
    const { eye, aim, up } = skiPose(p.x, p.distance, p.yaw, p.pitch);
    camera.position.copy(eye);
    camera.up.copy(up);
    camera.lookAt(aim);
    if (process.env.NODE_ENV === 'development')
      canvas.setAttribute(
        'data-skier',
        JSON.stringify([p.distance, p.x, p.speed])
      );
  });
  return null;
}
