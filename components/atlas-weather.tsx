'use client';

import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { elevation, HALF_ARC, WORLD, worldPoint } from '@/lib/space-city/octagon/world';

export const WEATHER = {
  '晴': { signal: '#abedff' },
  '降雨': { signal: '#518eed' },
  '降雪': { signal: '#e6efff' }
} as const;
export type WeatherMode = keyof typeof WEATHER;

function Precipitation({ snow }: { snow: boolean }) {
  const material = useRef<THREE.ShaderMaterial>(null);
  const points = useRef<THREE.Points>(null);
  const uniforms = useMemo(() => ({ elapsed: { value: 0 }, snowy: { value: 0 }, eye: { value: new THREE.Vector3() } }), []);
  const seeds = useMemo(() => {
    const data = new Float32Array(1800 * 3);
    // Deterministic particle placement without changing three's shared random state.
    let state = 317;
    for (let i = 0; i < data.length; i++) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      data[i] = state / 4294967296;
    }
    return data;
  }, []);
  useFrame(({camera}, dt) => {
    if (!points.current || !material.current) return;
    const { x, y, z } = camera.position;
    const u = Math.atan2(x, -y) * WORLD.seaRadius;
    const ground = Math.max(0, elevation(0, u, z));
    const altitude = WORLD.seaRadius - Math.hypot(x, y);
    points.current.visible = Math.abs(u) < HALF_ARC && Math.abs(z) < WORLD.length / 2 && altitude >= ground - 0.02 && altitude < ground + 1.25;
    material.current.uniforms.elapsed.value += Math.min(dt, 0.15);
    material.current.uniforms.snowy.value = Number(snow);
    material.current.uniforms.eye.value.set(u, altitude, z);
  });
  return <points ref={points} frustumCulled={false}>
    <bufferGeometry><bufferAttribute attach="attributes-position" args={[seeds, 3]} /></bufferGeometry>
    <shaderMaterial ref={material} uniforms={uniforms} transparent depthWrite={false}
      vertexShader={`uniform float elapsed, snowy; uniform vec3 eye;
        void main(){
          float drift = snowy * .0018 * sin(elapsed + position.z * 80.);
          vec3 offset = vec3(elapsed * .001 + drift, -elapsed * mix(.007, .0012, snowy), 0.);
          vec3 local = eye + mod(position * .048 + offset - eye + .024, .048) - .024;
          float a = local.x / ${WORLD.seaRadius.toFixed(2)}, r = ${WORLD.seaRadius.toFixed(2)} - local.y;
          vec4 mv = viewMatrix * vec4(r*sin(a), -r*cos(a), local.z, 1.);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(.035 / max(.002, -mv.z), 1.3, mix(6.,4.,snowy));
        }`}
      fragmentShader={`uniform float snowy;
        void main(){ vec2 p = gl_PointCoord-.5;
          float edge = length(vec2(p.x * mix(3.5,1.,snowy), p.y));
          gl_FragColor = vec4(mix(vec3(.54,.66,.79),vec3(.97,.98,1.),snowy), (1.-smoothstep(.18,.5,edge))*.75);
        }`} />
  </points>;
}

export function LocalWeather({ weather }: { weather: WeatherMode }) {
  // A cloud deck follows local terrain at the bottom of the spin-gravity well.
  const clouds = useMemo(() => Array.from({length: 90}, (_, i) => {
    const u = Math.sin(i * 19.43) * 12;
    const z = (i / 89 - 0.5) * 114;
    return worldPoint(0, u, z, Math.max(0, elevation(0,u,z)) + 1.3);
  }), []);
  const geometry = useMemo(() => new THREE.PlaneGeometry(1,1), []);
  if (weather === '晴') return null;
  return <>
    <instancedMesh args={[geometry, undefined, clouds.length]} ref={mesh => {
      if (!mesh) return;
      const pose = new THREE.Object3D();
      clouds.forEach((p,i) => {
        pose.position.fromArray(p);
        pose.rotation.set(-Math.PI/2, 0, i * 1.86);
        pose.scale.set(15, 9, 1);
        pose.updateMatrix();
        mesh.setMatrixAt(i, pose.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }}>
      <shaderMaterial transparent depthWrite={false} side={THREE.DoubleSide}
        vertexShader={`varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}`}
        fragmentShader={`varying vec2 vUv; void main(){vec2 p=(vUv-.5)*2.;
          float edge=length(p)+.08*sin(14.*p.x)*cos(9.*p.y);
          gl_FragColor=vec4(.48,.55,.62,(1.-smoothstep(.25,1.,edge))*.65);}`} />
    </instancedMesh>
    <Precipitation snow={weather === '降雪'} />
  </>;
}
