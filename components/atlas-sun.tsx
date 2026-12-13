'use client';

import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { WORLD, elevation } from '@/lib/space-city/octagon/world';
import * as THREE from 'three';

export const SOLAR_PRESETS = {
  日出: 6.25,
  正午: 12,
  午后: 15.8,
  日落: 17.75,
  深夜: 0
} as const;
export type SolarMode = keyof typeof SOLAR_PRESETS | '自动';

export function AtlasSun({
  mode,
  overcast
}: {
  mode: SolarMode;
  overcast: boolean;
}) {
  const light = useRef<THREE.DirectionalLight>(null);
  const ambient = useRef<THREE.AmbientLight>(null);
  const sky = useRef<THREE.ShaderMaterial>(null);
  const hour = useRef<number>(SOLAR_PRESETS.日出);
  const uniforms = useMemo(
    () => ({
      sunDir: { value: new THREE.Vector3() },
      gain: { value: 1 },
      haze: { value: 0 },
      tint: { value: new THREE.Color() }
    }),
    []
  );
  useEffect(() => {
    if (mode !== '自动') hour.current = SOLAR_PRESETS[mode];
  }, [mode]);
  useFrame(({ scene, camera }, dt) => {
    if (!light.current || !ambient.current || !sky.current) return;
    // Three minutes per solar day for the atlas. East and west lie along the valley.
    if (mode === '自动')
      hour.current = (hour.current + (Math.min(dt, 0.2) * 24) / 180) % 24;
    const angle = ((hour.current - 6) * Math.PI) / 12;
    const height = Math.sin(angle);
    const daylight = THREE.MathUtils.smoothstep(height, -0.09, 0.28);
    const high = THREE.MathUtils.smoothstep(height, 0, 0.68);
    const dir = sky.current.uniforms.sunDir.value
      .set(0.24, height, -Math.cos(angle))
      .normalize();
    const distance = Math.hypot(camera.position.x, camera.position.y);
    const exterior = THREE.MathUtils.smoothstep(
      Math.max(distance - 42, Math.abs(camera.position.z) - 60),
      0,
      12
    );
    const u =
      Math.atan2(camera.position.x, -camera.position.y) * WORLD.seaRadius;
    const localHeight = Math.abs(
      WORLD.seaRadius -
        distance -
        Math.max(0, elevation(0, u, camera.position.z))
    );
    const span = THREE.MathUtils.clamp(
      0.32 + localHeight * 4 + exterior * 70,
      0.32,
      76
    );
    const shadow = light.current.shadow.camera;
    shadow.left = shadow.bottom = -span;
    shadow.right = shadow.top = span;
    shadow.updateProjectionMatrix();
    const target = light.current.target;
    target.position.copy(camera.position).multiplyScalar(1 - exterior);
    target.updateMatrixWorld();
    light.current.position.copy(target.position).addScaledVector(dir, 130);
    light.current.color.setRGB(1, 0.36 + high * 0.59, 0.14 + high * 0.76);
    light.current.intensity =
      daylight * (1.25 + 1.65 * high) * (overcast ? 0.35 : 1);
    ambient.current.color.setRGB(0.62 + 0.25 * high, 0.74 + 0.18 * high, 1);
    ambient.current.intensity = 0.14 + daylight * 0.92;
    sky.current.uniforms.haze.value = daylight * (1 - exterior);
    sky.current.uniforms.tint.value.copy(light.current.color);
    sky.current.uniforms.gain.value =
      THREE.MathUtils.smoothstep(height, -0.035, 0.045) * (overcast ? 0.25 : 1);
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.density = 0.024 - 0.022 * exterior;
      scene.fog.color.setRGB(
        0.012 + daylight * (0.53 - high * 0.18),
        0.022 + daylight * (0.22 + high * 0.22),
        0.045 + daylight * (0.13 + high * 0.35)
      );
    }
  });
  return (
    <>
      <ambientLight ref={ambient} />
      <directionalLight
        ref={light}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.000001}
        shadow-normalBias={0.00015}
        shadow-camera-left={-70}
        shadow-camera-right={70}
        shadow-camera-top={70}
        shadow-camera-bottom={-70}
        shadow-camera-near={1}
        shadow-camera-far={220}
      />
      <mesh renderOrder={-110} frustumCulled={false}>
        <sphereGeometry args={[1, 48, 24]} />
        <shaderMaterial
          ref={sky}
          side={THREE.BackSide}
          uniforms={uniforms}
          depthWrite={false}
          vertexShader={`varying vec3 direction;
          void main(){ direction = position; vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 0.); gl_Position = clip.xyww; }`}
          fragmentShader={`uniform vec3 sunDir, tint; uniform float gain,haze; varying vec3 direction;
          void main(){ float d = length(normalize(direction) - sunDir);
            float disc = 1. - smoothstep(.004, .0055, d);
            float glow = .24 * exp(-d * 35.) + .06 * exp(-d * 7.);
            float horizon=exp(-6.*abs(normalize(direction).y));
            gl_FragColor = vec4(vec3(.001, .002, .005) + haze*vec3(.16,.33,.55)*horizon*horizon + tint * gain * (disc * 4. + glow), 1.);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`}
        />
      </mesh>
    </>
  );
}
