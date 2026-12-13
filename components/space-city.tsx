'use client';

import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { simNowMs } from '@/lib/sim-clock';
import { world } from '@/lib/world';
import { METRE } from '@/lib/chase-camera';
import { useOrbitView, placeOrbitCamera } from '@/components/use-orbit-view';
import { SPACE_CITY, cityTimeMs, spaceCityPoseAt, windowCentre, type SpaceCityCam, type SpaceCityInfo } from '@/lib/space-city/config';
import { buildSpaceCityExterior } from '@/lib/space-city/exterior';
import { HALF_L, HUB_TIP_Z } from '@/lib/space-city/exterior-plan';

// The space city from outside: an O'Neill cylinder 8 km across and 24 km long,
// at its place on its orbit 1,200 km up, turning, with its three mirrors 70 km
// long opening towards the Sun. Loaded only when the Space City view is opened.
//
// While the visitor is on foot inside (components/habitat-walk) the hull is not
// drawn: the park draws the cylinder from within, and this one would stand
// between its windows and the Earth. It still says where the city is.

/** The orbit view's unit of distance (m): it zooms from 0.3 to 15 of these, 6 km to 300 km from the city. */
const ORBIT_UNIT_M = 20_000;
/** It opens 110 km out, far enough to take in the whole flower with the Earth beyond. */
const EXTERIOR_START = { azimuth: 0.65, elevation: 0.32, distance: 110_000 / ORBIT_UNIT_M };
/** Far out the view centres on the middle of the flower, between the mirrors' tips (55.6 km sunward) and the hub (m along the axis). */
const FLOWER_MIDDLE_M = -20_000;
/** The eye is kept this far outside a cylinder round the hull and its hub (m). */
const CLEARANCE_M = 1500;
const KEEP_OUT = { r: 4900, z0: -HALF_L - 900, z1: HUB_TIP_Z + 700 };

export interface SpaceCityProps {
  active: boolean;
  cam: SpaceCityCam;
  onInfo: (info: SpaceCityInfo | null) => void;
}

interface DevCity {
  /**
   * Azimuth and elevation in radians, distance in km from the point looked at, along in km up the axis
   * (+ towards the hub, null for the automatic choice). With `hull`, the angles are taken round the hull's
   * own axis (azimuth from its -Y, elevation towards its +Z end, the hub's) rather than the orbit's, so a
   * view stays on the same side of the city whatever the time of day.
   */
  view: (v: { azimuth?: number; elevation?: number; distance?: number; along?: number | null; hull?: boolean }) => void;
  hold: (spinDegrees: number | null) => void;
  /** Hold the spin so that window `i` (0, 1, 2) faces the eye, or let it turn again. */
  face: (window: number | null) => void;
}

const SpaceCity: React.FC<SpaceCityProps> = ({ active, cam, onInfo }) => {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const gl = useThree((s) => s.gl);
  const outside = active && cam === 'exterior';
  const exteriorView = useOrbitView(outside, EXTERIOR_START);

  const exterior = useMemo(() => {
    const ext = buildSpaceCityExterior();
    ext.root.scale.setScalar(SPACE_CITY.scale);
    ext.root.visible = false;
    return ext;
  }, []);

  useEffect(() => {
    return () => {
      exterior.dispose();
      world.nearOverride = null;
      onInfo(null);
    };
  }, [exterior, onInfo]);

  const basis = useMemo(() => new THREE.Matrix4(), []);
  const lastInfo = useRef(0);
  // Development: a spin held still, and a point along the axis to look at (m), for screenshots.
  const heldSpin = useRef<number | null>(null);
  const facing = useRef<number | null>(null);
  const along = useRef<number | null>(null);
  const hullView = useRef<{ azimuth: number; elevation: number } | null>(null);
  const scratch = useMemo(() => ({ target: new THREE.Vector3(), dir: new THREE.Vector3(), side: new THREE.Vector3(), buffer: new THREE.Vector2() }), []);

  useEffect(() => {
    if (process.env.NODE_ENV !== 'development') return;
    const w = window as unknown as { __xno?: Record<string, unknown> };
    const api: DevCity = {
      view: ({ azimuth, elevation, distance, along: alongKm, hull }) => {
        const v = exteriorView.current;
        v.held = true;
        if (hull) {
          hullView.current = { azimuth: azimuth ?? 0, elevation: elevation ?? 0 };
        } else {
          hullView.current = null;
          if (azimuth !== undefined) v.azimuth = azimuth;
          if (elevation !== undefined) v.elevation = THREE.MathUtils.clamp(elevation, -1.4, 1.4);
        }
        if (distance !== undefined) v.distance = THREE.MathUtils.clamp((distance * 1000) / ORBIT_UNIT_M, 0.3, 15);
        if (alongKm !== undefined) along.current = alongKm === null ? null : alongKm * 1000;
      },
      hold: (spinDegrees) => {
        heldSpin.current = spinDegrees === null ? null : THREE.MathUtils.degToRad(spinDegrees);
        facing.current = null;
      },
      face: (i) => {
        facing.current = i;
      }
    };
    w.__xno = { ...(w.__xno ?? {}), city: api };
    return () => {
      if (w.__xno) delete w.__xno.city;
    };
  }, [exteriorView]);

  useFrame(({ clock }, delta) => {
    exterior.root.visible = outside;
    if (!active) return;

    const pose = spaceCityPoseAt(cityTimeMs(simNowMs()), world.sunDirection);
    if (outside) {
      exterior.root.position.copy(pose.pos);
      basis.makeBasis(pose.hullX, pose.hullY, pose.hullZ);
      exterior.root.quaternion.setFromRotationMatrix(basis);
      // One turn in 127 s presses people to the ground inside with 0.99 g.
      exterior.rotatingHull.rotation.z = heldSpin.current ?? pose.spinRad;

      world.nearOverride = 40 * METRE;
      const v = exteriorView.current;
      if (!v.held) v.azimuth += delta * 0.025;
      // Far out, look at the middle of the flower; close in, at the hull.
      const want = v.distance * ORBIT_UNIT_M;
      const alongM = along.current ?? FLOWER_MIDDLE_M * THREE.MathUtils.smoothstep(want, 20_000, 80_000);
      const { target, dir, side } = scratch;
      target.copy(pose.pos).addScaledVector(pose.hullZ, alongM * METRE);
      side.crossVectors(pose.up, pose.fwd).normalize();
      const hv = hullView.current;
      if (hv) {
        // Development: turn angles round the hull's axis into the orbit view's.
        const flatH = Math.cos(hv.elevation);
        dir
          .copy(pose.hullX)
          .multiplyScalar(Math.sin(hv.azimuth) * flatH)
          .addScaledVector(pose.hullY, -Math.cos(hv.azimuth) * flatH)
          .addScaledVector(pose.hullZ, Math.sin(hv.elevation));
        v.azimuth = Math.atan2(dir.dot(side), -dir.dot(pose.fwd));
        v.elevation = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(dir.dot(pose.up), -1, 1)), -1.4, 1.4);
      }
      // Where the eye would be, seen from the target: as placeOrbitCamera puts it.
      const flat = Math.cos(v.elevation);
      dir
        .copy(pose.fwd)
        .multiplyScalar(-Math.cos(v.azimuth) * flat)
        .addScaledVector(side, Math.sin(v.azimuth) * flat)
        .addScaledVector(pose.up, Math.sin(v.elevation));
      // Keep it outside the hull and the hub, however the view is turned.
      const dx = dir.dot(pose.hullX);
      const dy = dir.dot(pose.hullY);
      const dz = dir.dot(pose.hullZ);
      const radial = Math.hypot(dx, dy);
      const outR = radial > 1e-6 ? KEEP_OUT.r / radial : Infinity;
      const outZ = dz > 1e-6 ? (KEEP_OUT.z1 - alongM) / dz : dz < -1e-6 ? (KEEP_OUT.z0 - alongM) / dz : Infinity;
      const inside = alongM > KEEP_OUT.z0 && alongM < KEEP_OUT.z1;
      const dist = inside ? Math.max(want, Math.min(outR, outZ) + CLEARANCE_M) : want;
      placeOrbitCamera(camera, target, pose.up, pose.fwd, dist / v.distance, v);
      if (facing.current !== null) {
        // Development: turn the hull so the window's centre line is the part nearest the eye.
        const eye = scratch.dir.copy(camera.position).sub(pose.pos);
        const a = Math.atan2(eye.dot(pose.hullX), -eye.dot(pose.hullY));
        heldSpin.current = a - windowCentre(facing.current);
        exterior.rotatingHull.rotation.z = heldSpin.current;
      }

      const pixelRad = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / Math.max(gl.getDrawingBufferSize(scratch.buffer).y, 1);
      exterior.update(camera, pixelRad, pose.up, world.sunDirection, clock.elapsedTime);
    } else {
      // On foot the walk places the camera, and nothing in the main scene is nearer than the Earth.
      world.nearOverride = null;
    }

    if (clock.elapsedTime - lastInfo.current > 0.5) {
      lastInfo.current = clock.elapsedTime;
      onInfo({
        altKm: pose.altKm,
        speedKms: pose.speedKms,
        spinRpm: SPACE_CITY.spinRpm,
        gravityG: SPACE_CITY.gravityG,
        diameterKm: (SPACE_CITY.radiusM * 2) / 1000,
        lengthKm: SPACE_CITY.lengthM / 1000,
        lat: pose.lat,
        lon: pose.lon,
        cam
      });
    }
  });

  return <primitive object={exterior.root} />;
};

export default SpaceCity;
