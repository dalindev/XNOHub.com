'use client';

import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { AtlasCarriage } from './atlas-carriage';
import * as THREE from 'three';
import { bridgeWorks, onBridge } from '@/lib/space-city/octagon/bridge';
export function FjordExpress({ riding }: { riding: boolean }) {
  const works = useMemo(() => bridgeWorks(), []);
  const train = useRef<THREE.Group>(null);
  const clock = useRef(39);
  useEffect(() => () => works.dispose(), [works]);
  useFrame((_, dt) => {
    if (!train.current) return;
    clock.current = (clock.current + Math.min(dt, 0.15)) % 160;
    const leg = clock.current % 80;
    const progress = Math.max(0, Math.min(1, (leg - 3) / 74));
    const direction = clock.current < 80 ? 1 : -1;
    const x = direction * (-2.57 * Math.cos(Math.PI * progress));
    onBridge(x, 0.006, -0.019, train.current.position);
    train.current.quaternion.copy(works.root.quaternion);
  }, -2);
  return (
    <>
      <primitive object={works.root} />
      <group ref={train}>
        {riding && <AtlasCarriage />}
        {Array.from({ length: 6 }, (_, i) => (
          <group key={i} position-x={(i - 2) * 0.034}>
            <mesh position-y={0.0007}>
              <boxGeometry args={[0.032, 0.0014, 0.0058]} />
              <meshStandardMaterial color="#c8c3b6" />
            </mesh>
            {(!riding || i !== 2) && (
              <mesh position-y={0.003}>
                <boxGeometry args={[0.031, 0.0036, 0.0054]} />
                <meshStandardMaterial
                  color="#28495b"
                  metalness={0.4}
                  roughness={0.23}
                />
              </mesh>
            )}
            <mesh position-y={0.006}>
              <boxGeometry args={[0.0318, 0.001, 0.006]} />
              <meshStandardMaterial color="#f0ede3" />
            </mesh>
            {[-1, 1].map((s) => (
              <group key={s}>
                <mesh position={[s * 0.014, 0.0036, -0.0028]}>
                  <boxGeometry args={[0.00035, 0.005, 0.0004]} />
                  <meshStandardMaterial color="#819699" />
                </mesh>
                <mesh position={[0, 0.0019, s * 0.0028]}>
                  <boxGeometry args={[0.031, 0.00025, 0.00025]} />
                  <meshBasicMaterial color="#71ddeb" />
                </mesh>
              </group>
            ))}
          </group>
        ))}
      </group>
    </>
  );
}
