import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { AIR_UNIFORMS } from './air';
import type { GlassPortal } from './far-glass';
import { FLOOR_R, HALF_LENGTH_M, PARK_ANCHOR } from './frame';
import { HAB_FRAGMENT_PARS, HAB_VERTEX_PARS } from './shading';
import { TONEMAP_GLSL } from './tonemap';

/** The axial port occupies the inner tenth of the near pressure bulkhead in elevation. */
export function makePortCap(portal: GlassPortal) {
  const parts: THREE.BufferGeometry[] = [];
  const pearl = new THREE.Color(0xc7d4d7);
  const titanium = new THREE.Color(0x647984);
  const bridge = new THREE.Color(0x245777);
  const beacon = new THREE.Color(0x79cfff).multiplyScalar(3);
  const bore = 390;
  const shell = 1210;
  function add(g: THREE.BufferGeometry, depth: number, colour: THREE.Color, glass = false) {
    g.translate(0, FLOOR_R, HALF_LENGTH_M - PARK_ANCHOR.zM - depth);
    const count = g.getAttribute('position').count;
    const colours = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) colour.toArray(colours, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    g.setAttribute('pane', new THREE.BufferAttribute(new Float32Array(count).fill(Number(glass)), 1));
    parts.push(g);
  }
  function collar(inner: number, outer: number, depth: number, colour: THREE.Color) {
    add(new THREE.RingGeometry(inner, outer, 144), depth, colour);
  }
  function wall(radius: number, start: number, end: number, colour: THREE.Color) {
    const tube = new THREE.CylinderGeometry(radius, radius, end - start, 144, 1, true);
    add(tube.rotateX(Math.PI / 2), (start + end) / 2, colour);
  }

  add(new THREE.RingGeometry(shell, FLOOR_R + 5, 144), 0, pearl, true);
  // Four ring beams carry loads from the radial ribs to the hull.
  for (const r of [1800, 2500, 3230, FLOOR_R - 10]) {
    add(new THREE.TorusGeometry(r, 10, 6, 144), 10, pearl);
  }
  const span = FLOOR_R - shell;
  for (let i = 0; i < 32; i++) {
    const rib = new THREE.BoxGeometry(i % 4 === 0 ? 20 : 9, span, 28);
    rib.translate(0, shell + span / 2, 0).rotateZ(i * Math.PI / 16);
    add(rib, 14, titanium);
  }
  // Recessed launch throat, with approach lights that recede towards open space.
  wall(bore, -180, 415, titanium);
  for (const depth of [-150, 20, 190, 410]) collar(bore - 12, bore + 6, depth, beacon);
  wall(shell, 0, 125, titanium);
  collar(940, shell, 125, pearl);
  wall(940, 125, 255, bridge);
  collar(740, 940, 255, pearl);
  wall(740, 255, 410, titanium);
  collar(bore, 740, 410, pearl);
  // The bridge's panoramic window band is divided into occupied sectors.
  for (let i = 0; i < 24; i++) {
    const angle = i * Math.PI / 12;
    const fin = new THREE.BoxGeometry(22, 44, 132);
    fin.translate(0, 940, 0).rotateZ(angle);
    add(fin, 190, pearl);
  }
  // Portal at the outer end of the bore also provides its view beyond the hull.
  add(new THREE.CircleGeometry(bore, 144), -181, pearl, true);
  const geometry = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  const material = new THREE.ShaderMaterial({
    name: 'habitat-port-cap',
    side: THREE.DoubleSide,
    vertexColors: true,
    uniforms: { ...AIR_UNIFORMS, tSpace: portal.space, uFilm: portal.film },
    vertexShader: `
      ${HAB_VERTEX_PARS}
      attribute float pane;
      varying float vPane;
      varying vec3 vFinish, vNormal;
      void main() {
        vPane = pane;
        vFinish = color;
        vNormal = normal;
        vHabWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vHabView = mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      ${HAB_FRAGMENT_PARS}
      ${TONEMAP_GLSL}
      varying float vPane;
      varying vec3 vFinish, vNormal;
      uniform sampler2D tSpace;
      uniform vec2 uFilm;
      void main() {
        vec3 dir = normalize((vec4(vHabView, 0.0) * viewMatrix).xyz);
        vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 lit = vFinish * (0.32 + 0.9 * max(dot(n, uAirSuns[0]), 0.0));
        if (vPane > 0.5) {
          vec3 shown = texture2D(tSpace, gl_FragCoord.xy / uFilm).rgb;
          lit = habAcesInverse(habToLinear(clamp(shown, 0.0, 1.0)));
          if (vHabWorld.z < ${(HALF_LENGTH_M - PARK_ANCHOR.zM + 1).toFixed(1)}) {
            lit = lit * vec3(0.89, 0.94, 0.96) + vec3(0.001, 0.003, 0.005);
          }
        }
        gl_FragColor = vec4(habAir(lit, dir, length(vHabView)), 1.0);
      }`
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'axial-port';
  return { mesh, dispose() { geometry.dispose(); material.dispose(); } };
}
