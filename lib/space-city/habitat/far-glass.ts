import * as THREE from 'three';
import { STRIP_ARC, windowCentre } from '@/lib/space-city/config';
import { AIR_UNIFORMS } from './air';
import { SHELL_SEEN_GLSL, STRIP_VERTEX, stripsGeometry } from './far-land';
import { ANCHOR_ANGLE, FLOOR_R, HALF_LENGTH_M, PARK_ANCHOR, STRIP_HALF_M, toPark } from './frame';
import { HAB_NOISE_GLSL } from './glsl';
import { SUN_RADIUS } from './light';
import { HAB_FRAGMENT_PARS, HAB_VERTEX_PARS } from './shading';
import { TONEMAP_GLSL } from './tonemap';

// The three windows, each 4.1 km of glass across and 24 km long, and what
// holds them against the air inside: ring ribs every 480 m along the hull,
// girders every 518 m across it, both standing deep into the cylinder, and a
// sill along each edge where the glass meets the land. Between the ribs and
// girders the glass is held in panes 40 m by 43 m, each in turn split by
// glazing bars. The structure is white, lit through its own window by the
// sun of the valley opposite, so one side of every rib is in sunlight and the
// other in the cylinder's own light.

/** Ring ribs: every this far along the hull, this wide and this deep (m). */
export const RIB = { every: 480, width: 8, depth: 34 } as const;
/** Long girders: this many bays across a window, this wide and this deep (m). */
export const GIRDER = { bays: 8, width: 4, depth: 9 } as const;
/** The sills along a window's edges: how wide (on the window's side) and how high above the floor (m). */
export const SILL = { width: 46, height: 14 } as const;
/** Squares across a window strip, as the land's own grid there: the ribs follow the same polygon. */
const ACROSS = 32;

export interface GlassPortal {
  space: { value: THREE.Texture | null };
  film: { value: THREE.Vector2 };
  sunDisc: { value: number };
}

const paneFragment = /* glsl */ `
  ${HAB_FRAGMENT_PARS}
  ${TONEMAP_GLSL}
  ${SHELL_SEEN_GLSL}
  varying vec2 vPlace;
  varying float vStrip;
  uniform vec3 uSun;
  uniform vec3 uSky;
  uniform vec3 uGlassFill;
  uniform sampler2D tSpace;
  uniform float uHasSpace;
  uniform vec2 uFilm;
  uniform float uSunDisc;
  // How much of a pixel a bar \`width\` wide covers, for bars every \`every\` metres along x; \`px\` is a pixel's size there.
  float glassBars(float x, float every, float width, float px) {
    float d = abs(fract(x / every - 0.5) - 0.5) * every;
    float sharp = clamp((0.5 * (width + px) - d) / px, 0.0, 1.0) * min(1.0, width / px);
    return mix(sharp, width / every, smoothstep(0.3 * every, 0.6 * every, px));
  }
  void main() {
    vec3 dir = normalize((vec4(vHabView, 0.0) * viewMatrix).xyz);
    // The view out: the picture of space at this pixel, taken back to the light that made it.
    vec3 shown = texture2D(tSpace, gl_FragCoord.xy / uFilm).rgb;
    vec3 colour = habAcesInverse(habToLinear(clamp(shown, 0.0, 1.0))) * uHasSpace;
    // The Sun, where this valley's mirror shows it.
    float off = length(cross(dir, uAirSuns[0]));
    float disc = (1.0 - smoothstep(${(SUN_RADIUS * 0.93).toFixed(5)}, ${(SUN_RADIUS * 1.05).toFixed(5)}, off)) * step(0.0, dot(dir, uAirSuns[0]));
    colour += uSun * uSunDisc * disc;
    // The glass takes a little, greener than not, and at a slant it mirrors the lit inside of the cylinder.
    colour *= vec3(0.88, 0.93, 0.92);
    vec3 n = vec3(normalize(vec2(-vHabWorld.x, ${FLOOR_R.toFixed(1)} - vHabWorld.y)), 0.0);
    float slant = 1.0 - clamp(dot(-dir, n), 0.0, 1.0);
    float fresnel = 0.04 + 0.96 * slant * slant * slant * slant * slant;
    colour += shellSeen(vHabWorld, reflect(dir, n)) * fresnel * 0.55;
    // The frames: mullions round the 40 m panes, glazing bars every 8 m within them.
    vec2 px = fwidth(vPlace);
    float mullions = max(glassBars(vPlace.y, 40.0, 1.2, px.y), glassBars(vPlace.x, ${(STRIP_HALF_M / 48).toFixed(4)}, 1.2, px.x));
    float bars = max(glassBars(vPlace.y, 8.0, 0.22, px.y), glassBars(vPlace.x, ${(STRIP_HALF_M / 240).toFixed(4)}, 0.22, px.x));
    float frame = max(mullions, bars * 0.9);
    vec3 frameColour = vec3(0.72, 0.72, 0.7) * (uSky + uGlassFill) * 0.3183;
    colour = mix(colour, frameColour, frame);
    gl_FragColor = vec4(habAir(colour, dir, length(vHabView)), 1.0);
  }
`;

const frameVertex = /* glsl */ `
  ${HAB_VERTEX_PARS}
  attribute float glassWin;
  attribute float glassPart;
  varying vec3 vGlassNormal;
  varying float vGlassWin;
  varying float vGlassPart;
  void main() {
    vGlassNormal = normal;
    vGlassWin = glassWin;
    vGlassPart = glassPart;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vHabView = mvPosition.xyz;
    vHabWorld = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const frameFragment = /* glsl */ `
  ${HAB_FRAGMENT_PARS}
  ${HAB_NOISE_GLSL}
  varying vec3 vGlassNormal;
  varying float vGlassWin;
  varying float vGlassPart;
  uniform vec3 uSun;
  uniform vec3 uSky;
  uniform vec3 uGlassFill;
  void main() {
    vec3 n = normalize(vGlassNormal);
    vec3 p = vHabWorld;
    vec3 inward = vec3(normalize(vec2(-p.x, ${FLOOR_R.toFixed(1)} - p.y)), 0.0);
    // Window w is lit by the sun of the valley opposite it: valley (w + 2) mod 3. The light has come in through the
    // glass, so what faces out through it is lit and what faces the axis is not.
    int w = int(vGlassWin + 0.5);
    vec3 sun = w == 0 ? uAirSuns[2] : w == 1 ? uAirSuns[0] : uAirSuns[1];
    float ndl = max(dot(n, sun), 0.0) * 0.9;
    float facing = dot(n, inward);
    vec3 albedo = vec3(0.74, 0.74, 0.72) * (0.93 + 0.1 * habNoise2(p.xz / 37.0 + p.y / 53.0));
    if (vGlassPart > 0.5) {
      // A sill: a paved walk along its top, stone walls.
      albedo = facing > 0.7 ? vec3(0.5, 0.48, 0.43) * (0.9 + 0.15 * habNoise2(p.yz / 9.0)) : vec3(0.6, 0.58, 0.54);
    }
    vec3 ambient = (uSky + uGlassFill) * (0.55 + 0.45 * facing);
    vec3 lit = albedo * (uSun * ndl + ambient) * 0.3183;
    vec3 dir = normalize((vec4(vHabView, 0.0) * viewMatrix).xyz);
    gl_FragColor = vec4(habAir(lit, dir, length(vHabView)), 1.0);
  }
`;

interface Builder {
  position: number[];
  normal: number[];
  win: number[];
  part: number[];
}

/** Hull angle and height → the park frame. */
const at = (theta: number, v: number, h: number, out: THREE.Vector3) => toPark((theta - ANCHOR_ANGLE) * FLOOR_R, v, h, out);
/** Towards the axis at hull angle θ, and the way of increasing θ (park frame). */
const inwardAt = (theta: number, out: THREE.Vector3) => out.set(-Math.sin(theta - ANCHOR_ANGLE), Math.cos(theta - ANCHOR_ANGLE), 0);
const tangentAt = (theta: number, out: THREE.Vector3) => out.set(Math.cos(theta - ANCHOR_ANGLE), Math.sin(theta - ANCHOR_ANGLE), 0);

/** One flat quad, a b c d round its edge, facing `n`, with its own four corners. */
function quad(b: Builder, corners: THREE.Vector3[], n: THREE.Vector3, win: number, part: number) {
  const [p0, p1, p2, p3] = corners;
  // Wind it to face n.
  const e1 = p1.clone().sub(p0);
  const e2 = p2.clone().sub(p0);
  const order = e1.cross(e2).dot(n) >= 0 ? [p0, p1, p2, p0, p2, p3] : [p0, p2, p1, p0, p3, p2];
  for (const p of order) {
    b.position.push(p.x, p.y, p.z);
    b.normal.push(n.x, n.y, n.z);
    b.win.push(win);
    b.part.push(part);
  }
}

/** The ribs, girders and sills of the three windows, as one mesh. */
export function frameGeometry() {
  const b: Builder = { position: [], normal: [], win: [], part: [] };
  const P = () => new THREE.Vector3();
  const [a0, a1, a2, a3] = [P(), P(), P(), P()];
  const n = P();
  const zOf = (zHull: number) => zHull - PARK_ANCHOR.zM;
  for (let w = 0; w < 3; w++) {
    const c = windowCentre(w);
    const from = c - STRIP_ARC / 2;
    const step = STRIP_ARC / ACROSS;
    // Ring ribs across the window, following the glass's polygon.
    for (let k = 1; k < (2 * HALF_LENGTH_M) / RIB.every; k++) {
      const v = zOf(-HALF_LENGTH_M + k * RIB.every);
      const v0 = v - RIB.width / 2;
      const v1 = v + RIB.width / 2;
      for (let i = 0; i < ACROSS; i++) {
        const t0 = from + i * step;
        const t1 = t0 + step;
        // Its face towards the axis.
        quad(b, [at(t0, v0, RIB.depth, a0), at(t1, v0, RIB.depth, a1), at(t1, v1, RIB.depth, a2), at(t0, v1, RIB.depth, a3)], inwardAt(t0 + step / 2, n), w, 0);
        // Its two sides, down the valley and up it.
        quad(b, [at(t0, v0, 0, a0), at(t1, v0, 0, a1), at(t1, v0, RIB.depth, a2), at(t0, v0, RIB.depth, a3)], n.set(0, 0, -1), w, 0);
        quad(b, [at(t0, v1, 0, a0), at(t1, v1, 0, a1), at(t1, v1, RIB.depth, a2), at(t0, v1, RIB.depth, a3)], n.set(0, 0, 1), w, 0);
      }
    }
    // Long girders between the bays, straight down the hull.
    const vA = zOf(-HALF_LENGTH_M);
    const vB = zOf(HALF_LENGTH_M);
    for (let j = 1; j < GIRDER.bays; j++) {
      const t = from + (j / GIRDER.bays) * STRIP_ARC;
      const half = GIRDER.width / 2 / FLOOR_R;
      quad(b, [at(t - half, vA, GIRDER.depth, a0), at(t + half, vA, GIRDER.depth, a1), at(t + half, vB, GIRDER.depth, a2), at(t - half, vB, GIRDER.depth, a3)], inwardAt(t, n), w, 0);
      quad(b, [at(t - half, vA, 0, a0), at(t - half, vB, 0, a1), at(t - half, vB, GIRDER.depth, a2), at(t - half, vA, GIRDER.depth, a3)], tangentAt(t, n).negate(), w, 0);
      quad(b, [at(t + half, vA, 0, a0), at(t + half, vB, 0, a1), at(t + half, vB, GIRDER.depth, a2), at(t + half, vA, GIRDER.depth, a3)], tangentAt(t, n), w, 0);
    }
    // The sills: along each edge, on the glass's side, a wall up from the land and a walk along its top.
    for (const side of [-1, 1]) {
      const edge = c + (side * STRIP_ARC) / 2;
      const inner = edge - (side * SILL.width) / FLOOR_R;
      const mid = (edge + inner) / 2;
      quad(b, [at(edge, vA, SILL.height, a0), at(inner, vA, SILL.height, a1), at(inner, vB, SILL.height, a2), at(edge, vB, SILL.height, a3)], inwardAt(mid, n), w, 1);
      // Towards the land, and towards the glass.
      quad(b, [at(edge, vA, 0, a0), at(edge, vB, 0, a1), at(edge, vB, SILL.height, a2), at(edge, vA, SILL.height, a3)], tangentAt(edge, n).multiplyScalar(side), w, 1);
      quad(b, [at(inner, vA, 0, a0), at(inner, vB, 0, a1), at(inner, vB, SILL.height, a2), at(inner, vA, SILL.height, a3)], tangentAt(inner, n).multiplyScalar(-side), w, 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(b.position, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.normal, 3));
  geo.setAttribute('glassWin', new THREE.Float32BufferAttribute(b.win, 1));
  geo.setAttribute('glassPart', new THREE.Float32BufferAttribute(b.part, 1));
  return geo;
}

export function makeFarGlass(sunLight: THREE.Color, skyLight: THREE.Color, fill: THREE.Color, landLit: THREE.Color, portal: GlassPortal) {
  const light = { uSun: { value: sunLight }, uSky: { value: skyLight }, uGlassFill: { value: fill } };
  const hasSpace = { value: 0 };
  const paneGeometry = stripsGeometry(windowCentre, 0, ACROSS, 48);
  const paneMaterial = new THREE.ShaderMaterial({
    name: 'habitat-window',
    vertexShader: STRIP_VERTEX,
    fragmentShader: paneFragment,
    uniforms: {
      ...AIR_UNIFORMS,
      ...light,
      uShellLandLit: { value: landLit },
      tSpace: portal.space,
      uHasSpace: hasSpace,
      uFilm: portal.film,
      uSunDisc: portal.sunDisc
    }
  });
  const panes = new THREE.Mesh(paneGeometry, paneMaterial);
  panes.name = 'windows';

  const frameGeo = frameGeometry();
  const frameMaterial = new THREE.ShaderMaterial({
    name: 'habitat-window-frame',
    vertexShader: frameVertex,
    fragmentShader: frameFragment,
    uniforms: { ...AIR_UNIFORMS, ...light }
  });
  const frame = new THREE.Mesh(frameGeo, frameMaterial);
  frame.name = 'window-frame';
  for (const mesh of [panes, frame]) mesh.frustumCulled = false;

  return {
    panes,
    frame,
    update() {
      hasSpace.value = portal.space.value ? 1 : 0;
    },
    dispose() {
      paneGeometry.dispose();
      paneMaterial.dispose();
      frameGeo.dispose();
      frameMaterial.dispose();
    }
  };
}
