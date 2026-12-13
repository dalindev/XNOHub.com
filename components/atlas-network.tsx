'use client';
import { useFrame } from '@react-three/fiber';
import { memo, useRef, useMemo } from 'react';
import * as THREE from 'three';
import { REGIONS } from '@/lib/space-city/octagon/world';
import {
  STEP,
  RAIL_Z,
  RAIL_RADIUS,
  route,
  type Trip
} from '@/lib/space-city/octagon/network';
import { AtlasCarriage } from './atlas-carriage';

export type Fix = { angle: number; radius: number; z: number };
export function Locator({ report }: { report: (p: Fix) => void }) {
  const timer = useRef(1);
  useFrame(({ camera }, dt) => {
    timer.current += dt;
    if (timer.current < 0.15) return;
    timer.current = 0;
    const { x, y, z } = camera.position;
    report({ angle: Math.atan2(x, -y), radius: Math.hypot(x, y), z });
  });
  return null;
}
export const RingLine = memo(function RingLine() {
  return (
    <group position-z={RAIL_Z}>
      <mesh>
        <torusGeometry args={[RAIL_RADIUS + 0.004, 0.004, 6, 2048]} />
        <meshStandardMaterial color="#486476" />
      </mesh>
      <mesh position-z={-0.004}>
        <torusGeometry args={[RAIL_RADIUS + 0.001, 0.00065, 5, 2048]} />
        <meshBasicMaterial color="#80e6ff" />
      </mesh>
      {REGIONS.map(({ name, water }, i) => (
        <group key={name} rotation-z={STEP * i}>
          <group position={[0, -RAIL_RADIUS, -0.014]}>
            <mesh position-y={-0.001}>
              <boxGeometry args={[0.22, 0.005, 0.021]} />
              <meshStandardMaterial color="#87999d" />
            </mesh>
            <mesh position-y={0.009}>
              <boxGeometry args={[0.216, 0.001, 0.021]} />
              <meshStandardMaterial color="#263d53" />
            </mesh>
            <mesh position={[0, 0.008, 0.01]}>
              <boxGeometry args={[0.214, 0.0005, 0.0004]} />
              <meshBasicMaterial color="#c6faff" />
            </mesh>
            {[-0.09, -0.06, -0.03, 0, 0.03, 0.06, 0.09].map((x) => (
              <mesh key={x} position={[x, 0.004, -0.005]}>
                <boxGeometry args={[0.0015, 0.01, 0.0015]} />
                <meshBasicMaterial color={water} />
              </mesh>
            ))}
            <mesh position={[0, 0.004, -0.009]}>
              <boxGeometry args={[0.216, 0.006, 0.002]} />
              <meshStandardMaterial color={water} />
            </mesh>
          </group>
        </group>
      ))}
    </group>
  );
});

export function Interpark({
  trip,
  report
}: {
  trip: Trip;
  report: (remaining: number) => void;
}) {
  const vehicle = useRef<THREE.Group>(null);
  const travel = useMemo(() => route(trip), [trip]);
  const time = useRef(0),
    last = useRef(-1);
  const look = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera }, dt) => {
    const obj = vehicle.current;
    if (!obj) return;
    time.current = Math.min(travel.duration, time.current + Math.min(dt, 0.1));
    const remaining = Math.ceil(travel.duration - time.current);
    if (remaining !== last.current) {
      last.current = remaining;
      report(remaining);
    }
    const { angle, radius, z } = travel.sample(time.current);
    obj.position.set(radius * Math.sin(angle), -radius * Math.cos(angle), z);
    obj.rotation.z = angle;
    if (trip.air) {
      const sign = Math.sign(travel.hops) || 1;
      obj.rotation.order = 'ZYX';
      obj.rotation.y = (-sign * Math.PI) / 2;

      camera.position
        .set(0.018, 0.012, 0.05)
        .applyQuaternion(obj.quaternion)
        .add(obj.position);
      camera.up.set(-camera.position.x, -camera.position.y, 0).normalize();
      camera.lookAt(
        look
          .set(0, -0.003, -0.01)
          .applyQuaternion(obj.quaternion)
          .add(obj.position)
      );
    }
  }, -2);
  return (
    <group ref={vehicle}>{trip.air ? <Shuttle /> : <AtlasCarriage />}</group>
  );
}

function Shuttle() {
  return (
    <group scale={0.001}>
      <mesh scale={[2.1, 1.8, 9]}>
        <sphereGeometry args={[1, 24, 16]} />
        <meshStandardMaterial color="#dde7eb" />
      </mesh>
      <mesh position={[0, 1, -3]} scale={[1.6, 1.35, 4.2]}>
        <sphereGeometry />
        <meshStandardMaterial color="#1e4566" metalness={0.36} />
      </mesh>
      {[-1, 1].map((side) => (
        <group key={side}>
          <mesh position={[side * 5, 0, 1.5]} rotation-y={-side * 0.34}>
            <boxGeometry args={[11, 0.48, 3.3]} />
            <meshStandardMaterial color="#abbacb" />
          </mesh>
          <mesh position={[side * 2.3, 1.15, 5.5]} rotation-z={-side * 0.5}>
            <boxGeometry args={[0.35, 4, 2.8]} />
            <meshStandardMaterial color="#de6626" />
          </mesh>
          <mesh position={[side * 4.5, 0, 2]} rotation-x={Math.PI / 2}>
            <cylinderGeometry args={[1.1, 0.85, 6, 24]} />
            <meshStandardMaterial color="#233445" />
          </mesh>
          <mesh position={[side * 4.5, 0, 5.05]}>
            <circleGeometry args={[0.87, 24]} />
            <meshBasicMaterial color="#71edff" />
          </mesh>
        </group>
      ))}
    </group>
  );
}
