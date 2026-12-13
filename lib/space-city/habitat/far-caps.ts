import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { AIR_UNIFORMS } from './air';
import { ANCHOR_ANGLE, FLOOR_R, HALF_LENGTH_M, PARK_ANCHOR } from './frame';
import { HAB_NOISE_GLSL } from './glsl';
import { fbm2, smoothstep } from './noise';
import { HAB_FRAGMENT_PARS, HAB_VERTEX_PARS } from './shading';

// The two end caps. Each is a mountain: the valleys' floors rise at their ends
// in terraces, shelf over cliff, up the 3.6 km to the hub on the spin axis,
// where there is hardly any weight left to climb against. Level ground on a
// cap faces the axis, as everywhere in the cylinder, so a shelf is a ring of
// land and a cliff faces down the valley. The cap behind the park faces the
// Sun's way and stands in its beams; the one 18 km off faces away, its cliffs
// in shade and its windows lit.
//
// A place on a cap: d metres out from the cap's own plane into the cylinder,
// φ its angle round the axis (as landCentre: valleys at 0°, 120° and 240°),
// and h, the share of the climb from the valley floor to the hub (0 to 1).

export const CAP = {
  /** Terraces from the floor to the hub. */
  terraces: 13,
  /** The hub's radius (m): the terraces end against it. */
  hubR: 320,
  /** How far the hub stands out from the cap into the cylinder (m). */
  hubLength: 760,
  /** How far the mountain's foot reaches into a valley from the cap (m), and in line with a window. */
  footLand: 2600,
  footWindow: 1100
} as const;

/** How far up the climb (0 at the valley floor, 1 at the hub) the ground is at x, 0 at the mountain's foot and 1 at the hub. */
export function capHeight(x: number) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const n = CAP.terraces;
  const k = Math.min(Math.floor(x * n), n - 1);
  const f = x * n - k;
  // Each terrace: a shelf for its first 62 %, then a steep face up to the next; under it all a steady rise.
  const stair = (k + smoothstep(0.62, 1, f)) / n;
  return 0.55 * stair + 0.45 * Math.pow(x, 1.4);
}

/** How far into the cylinder the mountain's foot lies at angle φ round the axis (m): furthest in line with a valley. */
export function capFoot(phi: number) {
  const land = smoothstep(-0.3, 0.3, Math.cos(3 * phi));
  return CAP.footWindow + (CAP.footLand - CAP.footWindow) * land;
}

/** A place on cap `sign` (+1 the cap behind the park, −1 the far one) → the park frame. */
export function capPoint(sign: number, d: number, phi: number, h: number, out = new THREE.Vector3()) {
  const r = FLOOR_R - (FLOOR_R - CAP.hubR) * h;
  const a = phi - ANCHOR_ANGLE;
  return out.set(r * Math.sin(a), FLOOR_R - r * Math.cos(a), sign * (HALF_LENGTH_M - d) - PARK_ANCHOR.zM);
}

/** Where on each terrace the rings of the mesh lie: three on the shelf, five up the cliff. */
const RINGS_PER_TERRACE = [0, 0.3, 0.62, 0.72, 0.82, 0.92];
const SPOKES = 192;

/** One cap's mountain: position, normal, capPlace (d, φ, h) and capKind 0. */
function mountainGeometry(sign: number) {
  const xs: number[] = [];
  for (let k = 0; k < CAP.terraces; k++) for (const f of RINGS_PER_TERRACE) xs.push((k + f) / CAP.terraces);
  xs.push(1);
  const rows = xs.length;
  const cols = SPOKES + 1;
  const position = new Float32Array(rows * cols * 3);
  const place = new Float32Array(rows * cols * 3);
  const p = new THREE.Vector3();
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const phi = (j / SPOKES) * 2 * Math.PI;
      // The cliffs wander in plan, and the shelves are not quite level: nothing about a mountain is round.
      const bend = Math.sin(Math.PI * xs[i]);
      const x = xs[i] + 0.022 * bend * fbm2(Math.cos(phi) * 4 + 9, Math.sin(phi) * 4 + sign * 5, 3, 31);
      const h = Math.min(1, Math.max(0, capHeight(x) + 0.01 * bend * fbm2(Math.cos(phi) * 9, Math.sin(phi) * 9 + xs[i] * 7, 3, 32)));
      const d = capFoot(phi) * (1 - xs[i]);
      capPoint(sign, d, phi, h, p);
      position.set([p.x, p.y, p.z], (i * cols + j) * 3);
      place.set([d, phi, h], (i * cols + j) * 3);
    }
  }
  const index: number[] = [];
  // Wound so the surface faces into the cylinder.
  const centre = new THREE.Vector3(0, FLOOR_R, -PARK_ANCHOR.zM);
  const a = new THREE.Vector3().fromArray(position, 0);
  const b = new THREE.Vector3().fromArray(position, 3);
  const c = new THREE.Vector3().fromArray(position, cols * 3);
  const facing = b.clone().sub(a).cross(c.clone().sub(a)).dot(centre.sub(a)) > 0;
  for (let i = 0; i < rows - 1; i++) {
    for (let j = 0; j < SPOKES; j++) {
      const v0 = i * cols + j;
      const v1 = v0 + 1;
      const v2 = v0 + cols;
      const v3 = v2 + 1;
      if (facing) index.push(v0, v1, v2, v1, v3, v2);
      else index.push(v0, v2, v1, v1, v2, v3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('capPlace', new THREE.BufferAttribute(place, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  // The seam where φ wraps: its two columns share their normals.
  const n = geo.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < rows; i++) {
    const s0 = i * cols;
    const s1 = s0 + SPOKES;
    const nx = n.getX(s0) + n.getX(s1);
    const ny = n.getY(s0) + n.getY(s1);
    const nz = n.getZ(s0) + n.getZ(s1);
    const l = Math.hypot(nx, ny, nz) || 1;
    n.setXYZ(s0, nx / l, ny / l, nz / l);
    n.setXYZ(s1, nx / l, ny / l, nz / l);
  }
  geo.setAttribute('capKind', new THREE.BufferAttribute(new Float32Array(rows * cols), 1));
  return geo;
}

/** The hub on the axis: a drum standing out of the cap, its face, and the docking ring round it. */
function hubGeometry(sign: number) {
  const z0 = sign * HALF_LENGTH_M - PARK_ANCHOR.zM;
  const parts: THREE.BufferGeometry[] = [];
  const drum = new THREE.CylinderGeometry(CAP.hubR, CAP.hubR, CAP.hubLength, 96, 4, true);
  // Its axis is y; turn it onto the cylinder's own axis, out from the cap.
  drum.rotateX(Math.PI / 2);
  drum.translate(0, FLOOR_R, z0 - sign * CAP.hubLength / 2);
  parts.push(drum);
  const face = new THREE.CircleGeometry(CAP.hubR, 96);
  // The circle faces +z; the far cap's face must look back up the valley (+z), the near one's down it (−z).
  if (sign > 0) face.rotateY(Math.PI);
  face.translate(0, FLOOR_R, z0 - sign * CAP.hubLength);
  parts.push(face);
  const ring = new THREE.TorusGeometry(CAP.hubR + 140, 34, 10, 96);
  ring.translate(0, FLOOR_R, z0 - sign * CAP.hubLength * 0.62);
  parts.push(ring);
  for (const g of parts) {
    g.deleteAttribute('uv');
    const count = g.getAttribute('position').count;
    g.setAttribute('capPlace', new THREE.BufferAttribute(new Float32Array(count * 3).fill(0), 3));
    g.setAttribute('capKind', new THREE.BufferAttribute(new Float32Array(count).fill(1), 1));
  }
  const merged = mergeGeometries(parts);
  for (const g of parts) g.dispose();
  return merged;
}

const capVertex = /* glsl */ `
  ${HAB_VERTEX_PARS}
  attribute vec3 capPlace;
  attribute float capKind;
  varying vec3 vCapPlace;
  varying float vCapKind;
  varying vec3 vCapNormal;
  void main() {
    vCapPlace = capPlace;
    vCapKind = capKind;
    vCapNormal = normal;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vHabView = mvPosition.xyz;
    vHabWorld = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const capFragment = /* glsl */ `
  ${HAB_FRAGMENT_PARS}
  ${HAB_NOISE_GLSL}
  varying vec3 vCapPlace;
  varying float vCapKind;
  varying vec3 vCapNormal;
  uniform vec3 uSun;
  uniform vec3 uSky;
  uniform vec3 uCapFill;
  // How much of the light of sun s reaches p. Traced back towards that sun, the line must leave the cylinder by the
  // window opposite valley s (the mirror out there sends this sun in by that window only), and within the hull's
  // length: the light runs up the cylinder, so the cap down the valley stands in the shadow of its own rim.
  float capSun(vec3 p, vec3 sun, float window) {
    vec2 o = vec2(p.x, p.y - ${FLOOR_R.toFixed(1)});
    float a = max(dot(sun.xy, sun.xy), 1e-6);
    float b = dot(o, sun.xy);
    float c = dot(o, o) - ${(FLOOR_R * FLOOR_R).toFixed(1)};
    float t = (-b + sqrt(max(b * b - a * c, 0.0))) / a;
    vec3 exit = p + sun * t;
    float inHull = smoothstep(${(-HALF_LENGTH_M - 150).toFixed(1)}, ${(-HALF_LENGTH_M + 150).toFixed(1)}, exit.z + ${PARK_ANCHOR.zM.toFixed(1)});
    float round_ = atan(exit.x, ${FLOOR_R.toFixed(1)} - exit.y) + ${ANCHOR_ANGLE.toFixed(6)};
    return inHull * smoothstep(0.855, 0.875, cos(round_ - window));
  }
  void main() {
    vec3 n = normalize(vCapNormal);
    vec3 p = vHabWorld;
    vec2 fromAxis = vec2(p.x, p.y - ${FLOOR_R.toFixed(1)});
    float r = length(fromAxis);
    vec3 inward = vec3(-fromAxis / max(r, 1.0), 0.0);
    // 1 on level ground (it faces the axis), 0 on a cliff.
    float level = clamp(dot(n, inward), 0.0, 1.0);
    float d = vCapPlace.x;
    float phi = vCapPlace.y;
    float h = vCapPlace.z;
    bool farCap = p.z < 0.0;
    vec3 dir = normalize((vec4(vHabView, 0.0) * viewMatrix).xyz);
    float dist = length(vHabView);
    // A pixel's footprint (m), to fade out what it cannot hold.
    float foot = max(length(fwidth(p)), 1.0);
    vec3 albedo;
    float lights = 0.0;
    if (vCapKind > 0.5) {
      // The hub: pale plating in panels, with rings of windows.
      float around = atan(fromAxis.x, -fromAxis.y) * ${CAP.hubR.toFixed(1)};
      vec2 panel = vec2(around / 24.0, p.z / 18.0);
      vec2 edge = abs(fract(panel) - 0.5);
      float seam = 1.0 - smoothstep(0.44, 0.5, max(edge.x, edge.y));
      albedo = vec3(0.58, 0.59, 0.6) * mix(0.82, 1.0, mix(seam, 0.9, smoothstep(6.0, 20.0, foot))) * (0.92 + 0.12 * habHash1(floor(panel)));
      float row = abs(fract(p.z / 36.0) - 0.5);
      lights = (1.0 - smoothstep(0.03, 0.06, row)) * step(0.4, habHash1(floor(panel) + 3.0));
      lights = mix(lights, 0.08, smoothstep(4.0, 12.0, foot));
    } else {
      // Seen from down the valley a cap is mostly its steep faces, so they are clothed: forest and terraced fields,
      // bands of bare rock where it is steepest, villages on the gentler ground, built terraces near the axis.
      vec2 q = vec2(phi * r, d + r);
      float wild = habFbm2(q / 760.0);
      vec3 forest = vec3(0.04, 0.068, 0.028) * (0.8 + 0.4 * habNoise2(q / 40.0));
      vec3 fields = mix(vec3(0.1, 0.15, 0.05), vec3(0.22, 0.23, 0.1), habHash1(floor(q / vec2(170.0, 55.0))));
      fields *= 0.9 + 0.2 * habNoise2(q / 23.0);
      // Fields and spinneys on the shelves, woods all over the faces between them, as on any terraced hillside: the
      // steps read as steps.
      // Woods come in spinneys of a few hundred metres inside larger wooded and open stretches.
      float spinney = mix(wild, habFbm2(q / 280.0 + 5.0), 0.6);
      float wooded = mix(smoothstep(0.5, 0.62, spinney), 1.0, smoothstep(0.75, 0.35, level));
      vec3 green = mix(fields, forest, wooded);
      // Crags: ledges of bare rock along the steepest faces, ragged at their edges, weathered dark.
      float band = habNoise2(vec2(r / 60.0, phi * 5.0)) + 0.35 * habNoise2(q / 120.0) + 0.2 * (habNoise2(q / 31.0) - 0.5);
      float rocky = (1.0 - smoothstep(0.08, 0.4, level)) * smoothstep(1.0, 1.12, band);
      vec3 rock = mix(vec3(0.12, 0.118, 0.11), vec3(0.19, 0.18, 0.165), habNoise2(q / 28.0));
      albedo = mix(green, rock, rocky);
      // Villages of a few hundred metres on the shelves (none on the faces): houses of about 11 m by 6 m on lots of
      // 18 m by 26 m, gardens between.
      float village = smoothstep(0.66, 0.74, habNoise2(q / 260.0 + 11.0)) * (1.0 - rocky) * smoothstep(0.55, 0.85, level);
      vec2 lp = q / vec2(18.0, 26.0);
      vec2 lot = floor(lp);
      vec2 inLot = abs(fract(lp) - 0.5);
      float house = step(0.42, habHash1(lot)) * step(inLot.x, 0.31) * step(inLot.y, 0.22);
      vec3 roofColour = mix(vec3(0.3, 0.28, 0.26), vec3(0.27, 0.15, 0.1), habHash1(lot + 5.0));
      // Gardens and lanes: a little paler and more broken than the fields round about.
      albedo = mix(albedo, vec3(0.13, 0.15, 0.08), village * 0.35);
      albedo = mix(albedo, roofColour, village * mix(house, 0.16, smoothstep(2.0, 6.0, foot)));
      vec3 built = vec3(0.36, 0.36, 0.37) * (0.85 + 0.25 * habHash1(floor(q / 36.0)));
      float town = smoothstep(0.88, 0.97, h);
      albedo = mix(albedo, built, town);
      // Windows in the villages and the built terraces, lit where the cap is in its own shade.
      vec2 cell = floor(q / vec2(7.0, 3.5));
      float windows = step(0.86, habHash1(cell)) * max(village * house, town);
      lights = mix(windows, 0.04 * village + 0.1 * town, smoothstep(2.5, 8.0, foot));
    }
    // The three suns: each lights what faces it, where its light gets in.
    vec3 sunlit = uSun * (
      max(dot(n, uAirSuns[0]), 0.0) * capSun(p, uAirSuns[0], ${Math.PI.toFixed(6)}) +
      max(dot(n, uAirSuns[1]), 0.0) * capSun(p, uAirSuns[1], ${((5 * Math.PI) / 3).toFixed(6)}) +
      max(dot(n, uAirSuns[2]), 0.0) * capSun(p, uAirSuns[2], ${((7 * Math.PI) / 3).toFixed(6)}));
    vec3 ambient = (uSky + uCapFill) * (0.55 + 0.45 * level);
    vec3 lit = albedo * (sunlit + ambient) * 0.3183;
    // Lamps and windows: only where the cap stands in its own shade.
    float dark = 1.0 - clamp(length(sunlit) / max(length(uSun) * 0.3, 1e-3), 0.0, 1.0);
    lit += vec3(1.0, 0.62, 0.3) * lights * (farCap ? 0.5 : 0.12) * dark;
    gl_FragColor = vec4(habAir(lit, dir, dist), 1.0);
  }
`;

export function makeFarCaps(sunLight: THREE.Color, skyLight: THREE.Color, fill: THREE.Color) {
  const parts = [mountainGeometry(-1), hubGeometry(-1)];
  const geometry = mergeGeometries(parts);
  for (const g of parts) g.dispose();
  const material = new THREE.ShaderMaterial({
    name: 'habitat-caps',
    vertexShader: capVertex,
    fragmentShader: capFragment,
    uniforms: { ...AIR_UNIFORMS, uSun: { value: sunLight }, uSky: { value: skyLight }, uCapFill: { value: fill } }
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'caps';
  mesh.frustumCulled = false;
  return {
    mesh,
    dispose() {
      geometry.dispose();
      material.dispose();
    }
  };
}
