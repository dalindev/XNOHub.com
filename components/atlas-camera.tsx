'use client';

import { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { streetFlight } from '@/lib/space-city/octagon/flight';
import * as THREE from 'three';
import {
  isPedestrian,
  viewpoint,
  vertical,
  type Destination
} from '@/lib/space-city/octagon/views';

export function AtlasCamera({
  id,
  land
}: {
  id: Destination;
  land: () => void;
}) {
  const camera = useThree((s) => s.camera);

  const previous = useRef<Destination | null>(null);
  const animated = useRef(false);
  const reported = useRef(false);
  const flight = useRef({
    start: new THREE.Vector3(),
    end: new THREE.Vector3(),
    from: new THREE.Quaternion(),
    to: new THREE.Quaternion(),
    up: new THREE.Vector3(),
    elapsed: 0,
    duration: 0,
    lift: 0,
    route: null as ReturnType<typeof streetFlight> | null
  });
  const riding = id === 'metro' || id === 'train' || id === 'arrival';
  const shot = useMemo(() => (riding ? null : viewpoint(id)), [id, riding]);
  useLayoutEffect(() => {
    // Let free flight take over the exact pose, even mid-transition or mid-ride.
    if (!shot || (id === 'fly' && previous.current !== null)) {
      animated.current = false;
      previous.current = id;
      return;
    }
    const f = flight.current;
    reported.current = false;
    f.start.copy(camera.position);
    f.from.copy(camera.quaternion);
    f.end.copy(shot.eye);
    vertical(f.end, f.up);
    f.to.setFromRotationMatrix(
      new THREE.Matrix4().lookAt(f.end, shot.aim, f.up)
    );
    f.elapsed = 0;
    const distance = f.start.distanceTo(f.end);
    f.duration = Math.min(3.5, 1.2 + distance * 0.07);
    f.lift = Math.min(8, distance * 0.38);
    animated.current =
      previous.current !== null &&
      previous.current !== 'metro' &&
      previous.current !== 'train' &&
      previous.current !== 'arrival' &&
      previous.current !== id &&
      distance > 0.001;
    f.route =
      animated.current && (isPedestrian(previous.current) || isPedestrian(id))
        ? streetFlight(f.start, f.from, shot, isPedestrian(id))
        : null;
    if (f.route) f.duration = f.route.duration;
    previous.current = id;
    if (!animated.current) {
      camera.position.copy(f.end);
      camera.up.copy(f.up);
      camera.quaternion.copy(f.to);
    }
  }, [camera, flight, id, shot]);
  useFrame(({ controls }) => {
    if (controls && 'enabled' in controls)
      controls.enabled = !animated.current && !isPedestrian(id);
  }, -2);
  useFrame(({ camera }, delta) => {
    if (!animated.current) {
      if (shot && id !== 'fly' && !isPedestrian(id)) {
        vertical(camera.position, camera.up);
        camera.lookAt(shot.aim);
      }
      if (isPedestrian(id) && !reported.current) {
        reported.current = true;
        land();
      }
      return;
    }
    const f = flight.current;
    f.elapsed += Math.min(0.1, delta);
    const t = THREE.MathUtils.smootherstep(f.elapsed, 0, f.duration);
    if (f.route)
      f.route.sample(
        f.elapsed / f.duration,
        camera.position,
        camera.quaternion
      );
    else {
      camera.position.lerpVectors(f.start, f.end, t);
      camera.position.y += 4 * t * (1 - t) * f.lift;
      camera.quaternion.slerpQuaternions(f.from, f.to, t);
    }
    camera.up.copy(f.up);
    if (t >= 1) animated.current = false;
  });
  if (riding || id === 'fly' || !shot) return null;
  return (
    <OrbitControls
      makeDefault
      target={shot.aim}
      enablePan={false}
      minDistance={0.015}
      maxDistance={210}
    />
  );
}
