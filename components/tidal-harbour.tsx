'use client';

import { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import { AtlasCarriage } from './atlas-carriage';
import * as THREE from 'three';
import { makeHarbour } from '@/lib/space-city/octagon/harbour';
export function TidalHarbour({
  riding,
  arrival
}: {
  riding: boolean;
  arrival: () => void;
}) {
  const harbour = useMemo(() => makeHarbour(), []);
  const progress = useRef(0);
  const train = useRef<THREE.Group>(null);
  const scratch = useMemo(
    () => ({
      eye: new THREE.Vector3(),
      ahead: new THREE.Vector3(),
      up: new THREE.Vector3(),
      tangent: new THREE.Vector3()
    }),
    []
  );
  useEffect(() => {
    if (riding) progress.current = 0;
  }, [riding]);
  useEffect(
    () => () => {
      harbour.dispose();
    },
    [harbour]
  );
  useFrame((_, dt) => {
    if (!train.current) return;
    if (!riding) return;
    progress.current = Math.min(1, progress.current + Math.min(dt, 0.15) / 75);
    const t = progress.current,
      rail = harbour.rail;
    rail.getPointAt(t, scratch.eye);
    scratch.up.set(-scratch.eye.x, -scratch.eye.y, 0).normalize();
    rail.getTangentAt(t, scratch.tangent);
    train.current.position.copy(scratch.eye).addScaledVector(scratch.up, 0.009);
    train.current.up.copy(scratch.up);
    train.current.lookAt(
      scratch.ahead.copy(train.current.position).add(scratch.tangent)
    );
    if (t === 1) arrival();
  }, -2);
  return (
    <>
      <primitive object={harbour.root} />
      {riding && (
        <group ref={train}>
          <group rotation-y={-Math.PI / 2}>
            <AtlasCarriage valleySide />
          </group>
        </group>
      )}
    </>
  );
}
