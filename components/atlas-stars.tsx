'use client';

import { useLoader } from '@react-three/fiber';
import { useMemo } from 'react';
import * as THREE from 'three';
import { decodeStars, raDecToSky, starColor } from '@/lib/sky';

/** Catalogue directions at infinity, so travelling across a district introduces no stellar parallax. */
export default function AtlasStars() {
  const bytes = useLoader(THREE.FileLoader, '/sky/stars.bin', loader => loader.setResponseType('arraybuffer'));
  const stars = useMemo(() => {
    const s = decodeStars(bytes as ArrayBuffer);
    const positions = new Float32Array(s.n * 3);
    const colours = new Float32Array(s.n * 3);
    const direction = new THREE.Vector3();
    const colour = new THREE.Color();
    for (let i = 0; i < s.n; i++) {
      raDecToSky(s.ra[i], s.dec[i], direction).toArray(positions, i * 3);
      starColor(s.bv[i], colour).toArray(colours, i * 3);
    }
    return { positions, colours, mag: s.mag };
  }, [bytes]);
  return <points frustumCulled={false} renderOrder={-100}>
    <bufferGeometry>
      <bufferAttribute attach="attributes-position" args={[stars.positions, 3]} />
      <bufferAttribute attach="attributes-color" args={[stars.colours, 3]} />
      <bufferAttribute attach="attributes-magnitude" args={[stars.mag, 1]} />
    </bufferGeometry>
    <shaderMaterial vertexColors depthWrite={false} transparent blending={THREE.AdditiveBlending}
      vertexShader={`
        attribute float magnitude;
        varying vec3 tint;
        void main() {
          vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 0.);
          gl_Position = clip.xyww;
          gl_PointSize = clamp(4.0 - magnitude * 0.44, 1., 5.);
          tint = color * clamp(exp2(-0.55 * (magnitude - 2.)), 0.045, 1.);
        }`}
      fragmentShader={`
        varying vec3 tint;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.;
          gl_FragColor = vec4(tint, 1. - smoothstep(0.12, 1., r));
          #include <colorspace_fragment>
        }`} />
  </points>;
}
