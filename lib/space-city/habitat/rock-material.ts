import * as THREE from 'three';
import { HAB_NOISE_GLSL } from './glsl';
import { SUN_DIR, type Quality } from './light';
import { seeded } from './noise';
import { BENCH_M, LEDGE_RISE_M, ROCK_HASH_GLSL, STRATA_MAX_M, STRATA_MIN_M, STRATA_TEXELS, strataTexels } from './rock-strata';
import { patchMaterial } from './shading';

// What the rock looks like, painted from where each point is (no picture is
// stretched over it): the beds of ./rock-strata as bands of buff and grey
// sandstone with dark shale partings between them, the joints as cracks that
// line up with the blocks the mesh sets back, black rain streaks under every
// lip, lichen and moss where the sun does not reach, dark wet stone by the
// stream, the fall and the pools. Close to, a grain picture laid on from three
// sides gives the stone its sand and pitting; it is a picture so that the card
// filters it as it recedes and nothing sparkles at 200 m.
//
// Each vertex carries:
//   rockPlace  (u, z, v): where it is on the plan and its rock height above the
//              lawn (m), which is what the beds are counted in; a loose block
//              carries its own, so its beds tilt with it
//   rockWet    0 dry to 1 running with water
//   rockShade  how open it is to the sky, 0 (deep in a crack) to 1

/** The grain picture: texels on a side, and how much rock one repeat covers at its two scales (m). */
const GRAIN_TEXELS = 256;
const GRAIN_COARSE_M = 2.3;
const GRAIN_FINE_M = 0.53;

/** Periodic gradient noise: `cells` lattice cells across one repeat, about −0.7 to 0.7. */
function periodicNoise(cells: number, seed: number) {
  const rnd = seeded(seed);
  const gx = new Float32Array(cells * cells);
  const gy = new Float32Array(cells * cells);
  for (let k = 0; k < cells * cells; k++) {
    const a = rnd() * Math.PI * 2;
    gx[k] = Math.cos(a);
    gy[k] = Math.sin(a);
  }
  return (x: number, y: number) => {
    const px = x * cells;
    const py = y * cells;
    const i = Math.floor(px);
    const j = Math.floor(py);
    const fx = px - i;
    const fy = py - j;
    const corner = (di: number, dj: number) => {
      const k = (((j + dj) % cells) + cells) % cells * cells + ((((i + di) % cells) + cells) % cells);
      return gx[k] * (fx - di) + gy[k] * (fy - dj);
    };
    const sx = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const sy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = corner(0, 0) + (corner(1, 0) - corner(0, 0)) * sx;
    const b = corner(0, 1) + (corner(1, 1) - corner(0, 1)) * sx;
    return a + (b - a) * sy;
  };
}

let grainCache: Uint8Array | null = null;

/**
 * The stone's grain, one repeat: red its tone (sand, pits, the odd pebble),
 * green a second mottling for lichen and stains, blue and alpha which way its
 * surface leans. Made once per page (about 40 ms).
 */
export function grainTexels(): Uint8Array {
  if (grainCache) return grainCache;
  const n = GRAIN_TEXELS;
  const octaves = [4, 8, 16, 32, 64].map((cells, k) => ({ f: periodicNoise(cells, 9100 + k), amp: 0.62 ** k }));
  const mottle = [3, 6, 12, 24].map((cells, k) => ({ f: periodicNoise(cells, 9200 + k), amp: 0.6 ** k }));
  const pits = periodicNoise(40, 9300);
  const height = new Float32Array(n * n);
  const second = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = i / n;
      const y = j / n;
      let h = 0;
      for (const o of octaves) h += o.f(x, y) * o.amp;
      // Weathered sandstone is pitted: small hollows where softer grains have gone.
      const p = pits(x, y);
      h -= 0.9 * Math.max(0, p - 0.3) ** 2;
      let m = 0;
      for (const o of mottle) m += o.f(x, y) * o.amp;
      height[j * n + i] = h;
      second[j * n + i] = m;
    }
  }
  const out = new Uint8Array(n * n * 4);
  const at = (i: number, j: number) => height[((j + n) % n) * n + ((i + n) % n)];
  // Each value is dithered by up to half a step before it is rounded to 8 bits: the grain's gentle slopes would
  // otherwise come out in steps, which light as rings like a fingerprint's.
  const dither = seeded(9400);
  const byte = (x: number) => Math.max(0, Math.min(255, Math.round(255 * x + dither() - 0.5)));
  /** How steep one texel of height difference reads as (the grain's relief). */
  const RELIEF = 3.6;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const dx = (at(i + 1, j) - at(i - 1, j)) * RELIEF;
      const dy = (at(i, j + 1) - at(i, j - 1)) * RELIEF;
      const len = Math.hypot(dx, dy, 1);
      out[k * 4] = byte(0.5 + height[k] * 0.9);
      out[k * 4 + 1] = byte(0.5 + second[k] * 0.9);
      out[k * 4 + 2] = byte(0.5 - (0.5 * dx) / len);
      out[k * 4 + 3] = byte(0.5 - (0.5 * dy) / len);
    }
  }
  grainCache = out;
  return out;
}

let strataCache: { look: Uint8Array; ids: Uint8Array } | null = null;

export interface RockTextures {
  look: THREE.DataTexture;
  ids: THREE.DataTexture;
  grain: THREE.DataTexture;
  dispose(): void;
}

export function makeRockTextures(quality: Quality): RockTextures {
  strataCache ??= strataTexels();
  const look = new THREE.DataTexture(strataCache.look, STRATA_TEXELS, 1, THREE.RGBAFormat);
  look.minFilter = THREE.LinearMipmapLinearFilter;
  look.magFilter = THREE.LinearFilter;
  look.generateMipmaps = true;
  look.needsUpdate = true;
  const ids = new THREE.DataTexture(strataCache.ids, STRATA_TEXELS, 1, THREE.RGBAFormat);
  ids.minFilter = THREE.NearestFilter;
  ids.magFilter = THREE.NearestFilter;
  ids.needsUpdate = true;
  const grain = new THREE.DataTexture(grainTexels(), GRAIN_TEXELS, GRAIN_TEXELS, THREE.RGBAFormat);
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
  grain.minFilter = THREE.LinearMipmapLinearFilter;
  grain.magFilter = THREE.LinearFilter;
  grain.generateMipmaps = true;
  grain.anisotropy = quality === 'high' ? 8 : quality === 'medium' ? 4 : 1;
  grain.needsUpdate = true;
  return {
    look,
    ids,
    grain,
    dispose() {
      look.dispose();
      ids.dispose();
      grain.dispose();
    }
  };
}

const f = (x: number) => x.toFixed(4);

const VERTEX_PARS = /* glsl */ `
  attribute vec3 rockPlace;
  attribute float rockWet;
  attribute float rockShade;
  varying vec3 vRockPlace;
  varying float vRockWet;
  varying float vRockShade;
  varying vec3 vRockNormal;
`;

const VERTEX_TRANSFORM = /* glsl */ `
  vRockPlace = rockPlace;
  vRockWet = rockWet;
  vRockShade = rockShade;
  vRockNormal = normalize(mat3(modelMatrix) * objectNormal);
`;

const FRAGMENT_PARS = /* glsl */ `
  uniform sampler2D uRockLook;
  uniform sampler2D uRockIds;
  uniform sampler2D uRockGrain;
  uniform vec3 uRockSun;
  varying vec3 vRockPlace;
  varying float vRockWet;
  varying float vRockShade;
  varying vec3 vRockNormal;
  ${HAB_NOISE_GLSL}
  ${ROCK_HASH_GLSL}
  float rockStrip(float z) {
    return (z - ${f(STRATA_MIN_M)}) / ${f(STRATA_MAX_M - STRATA_MIN_M)};
  }
  // The grain from three sides: tone, mottling, and a nudge to the normal (world axes).
  vec3 rockGrain(vec3 p, vec3 w, out vec3 bump) {
    vec4 gx = texture2D(uRockGrain, p.zy);
    vec4 gy = texture2D(uRockGrain, p.xz);
    vec4 gz = texture2D(uRockGrain, p.xy);
    vec2 bx = gx.ba * 2.0 - 1.0;
    vec2 by = gy.ba * 2.0 - 1.0;
    vec2 bz = gz.ba * 2.0 - 1.0;
    bump = vec3(0.0, bx.y, bx.x) * w.x + vec3(by.x, 0.0, by.y) * w.y + vec3(bz.x, bz.y, 0.0) * w.z;
    return vec3(gx.r * w.x + gy.r * w.y + gz.r * w.z, gx.g * w.x + gy.g * w.y + gz.g * w.z, 0.0);
  }
`;

// Everything about the stone at this point, worked out once with the albedo; the normal and the roughness use it later.
const FRAGMENT_ALBEDO = /* glsl */ `
  vec3 rockN = normalize(vRockNormal);
  vec3 rockW = vHabWorld;
  float rockDist = length(vHabView);
  // A pixel's width on the rock (m), for fading what is finer than that.
  float rockPixel = max(rockDist * 0.0011, 0.001);
  float rockZ = vRockPlace.y;
  vec2 rockPlan = vRockPlace.xz;
  float rockSteep = 1.0 - smoothstep(0.42, 0.8, abs(rockN.y));
  float rockTop = smoothstep(0.55, 0.85, rockN.y);
  float rockUnder = smoothstep(-0.2, -0.6, rockN.y);

  float rockT = rockStrip(rockZ);
  vec4 rockLook = texture2D(uRockLook, vec2(rockT, 0.5));
  vec4 rockIds = texture2D(uRockIds, vec2(rockT, 0.5)) * 255.0;
  vec2 rockBlk = rockBlock(rockPlan, int(rockIds.g + 0.5), int(rockIds.r + 0.5));
  float rockTint = rockLook.r;
  float rockHard = rockLook.b;

  // The bed's own colour: grey, pale and buff sandstones, and dark crumbling shale.
  vec3 rockGrey = vec3(0.25, 0.245, 0.235);
  vec3 rockPale = vec3(0.37, 0.35, 0.31);
  vec3 rockBuff = vec3(0.35, 0.305, 0.245);
  vec3 rockShale = vec3(0.15, 0.142, 0.13);
  vec3 rockAlbedo = mix(rockGrey, rockPale, smoothstep(0.15, 0.6, rockTint));
  rockAlbedo = mix(rockAlbedo, rockBuff, smoothstep(0.62, 0.95, rockTint));
  rockAlbedo = mix(rockShale, rockAlbedo, smoothstep(0.3, 0.68, rockHard));
  // Each block a little lighter or darker than its neighbours, as quarried stone is.
  rockAlbedo *= 0.9 + 0.2 * rockBlk.y;

  // Large stains: iron washing out of the beds, and grey where water has stood.
  float rockStain = habFbm3(rockW * vec3(0.09, 0.22, 0.09) + 3.7);
  rockAlbedo *= mix(vec3(0.84, 0.85, 0.87), vec3(1.04, 0.99, 0.93), smoothstep(0.3, 0.75, rockStain));
  // Weathering in patches a metre or two across: a dark skin on old surfaces, paler where it has flaked away.
  float rockSkin = habNoise3(rockW * 0.28 + 5.3) * 0.7 + habNoise3(rockW * 0.9 + 1.1) * 0.3;
  rockAlbedo *= mix(0.84, 1.06, smoothstep(0.2, 0.8, rockSkin));

  // The grain, coarse and fine.
  vec3 rockTri = habTriplanar(rockN, 4.0);
  vec3 rockBumpA;
  vec3 rockBumpB;
  vec3 rockGA = rockGrain(rockW / ${f(GRAIN_COARSE_M)}, rockTri, rockBumpA);
  vec3 rockGB = rockGrain(rockW / ${f(GRAIN_FINE_M)} + 0.37, rockTri, rockBumpB);
  float rockTone = rockGA.x * 0.55 + rockGB.x * 0.45;
  rockAlbedo *= 0.72 + 0.56 * rockTone;

  // The partings between beds, as dark lines along the faces (and broad bands where a ledge crosses one).
  // On a ledge the fine laminations would run as contour lines: there only the partings between beds show, faintly.
  float rockGroove = rockLook.g * mix(0.08, 1.0, rockSteep * rockSteep) * smoothstep(0.1, 0.75, habNoise2(vec2(dot(rockPlan, vec2(0.37, 0.93)) * 0.55, rockZ * 1.5)) * 0.8 + 0.25);
  rockAlbedo *= 1.0 - 0.55 * rockGroove;

  // Joints: cracks a couple of centimetres wide, fading to a faint darkening once they are finer than a pixel.
  // A joint opens and closes along its length.
  float rockJointW = (0.006 + 0.022 * rockHard) * smoothstep(0.15, 0.7, habNoise3(rockW * vec3(0.7, 0.35, 0.7) + 9.0));
  float rockCrack = 1.0 - smoothstep(rockJointW, rockJointW + rockPixel * 1.5, rockBlk.x);
  rockCrack *= min(1.0, rockJointW * 3.0 / rockPixel) * mix(0.55, 1.0, rockSteep);
  float rockJointEdge = 1.0 - smoothstep(0.0, 0.12, rockBlk.x);
  rockAlbedo *= (1.0 - 0.7 * rockCrack) * (1.0 - 0.12 * rockJointEdge);

  // Rain streaks: dark runs down the faces from under each lip, along the face and strongest near its top.
  float rockInBench = mod(rockZ, ${f(BENCH_M)});
  float rockBelowLip = ${f(BENCH_M - 0.14)} - rockInBench;
  // Noise drawn out up and down: runs on a face of any aspect. (Not measured along the face: a direction taken from
  // the normal, times a plan position a hundred metres out, would swing with every bump and ring the face.)
  float rockRun = habNoise3(vec3(rockPlan.x * 2.1, rockZ * 0.16, rockPlan.y * 2.1)) * 0.65 + habNoise3(vec3(rockPlan.x * 6.3, rockZ * 0.5 + 3.1, rockPlan.y * 6.3)) * 0.35;
  float rockStreak = smoothstep(0.42, 0.75, rockRun) * exp(-max(rockBelowLip, 0.0) / 1.4) * rockSteep;
  rockStreak *= step(${f(LEDGE_RISE_M - 0.1)}, rockInBench);
  rockAlbedo *= 1.0 - 0.45 * rockStreak;

  // Facing the sun: bleached. Facing away, and under ledges: green-grey with algae.
  vec2 rockSunFlat = normalize(uRockSun.xz);
  float rockSunward = dot(normalize(rockN.xz + vec2(1e-5, 0.0)), rockSunFlat);
  float rockLit = dot(rockN, uRockSun);
  rockAlbedo *= 1.0 + 0.14 * smoothstep(0.35, 0.9, rockLit);
  float rockShady = smoothstep(0.1, -0.6, rockSunward) * rockSteep + rockUnder * 0.6;
  rockAlbedo = mix(rockAlbedo, rockAlbedo * vec3(0.78, 0.9, 0.74), clamp(rockShady, 0.0, 1.0) * 0.55);

  // Lichen: crusts of pale grey-green and rusty orange, in patches, on stone that stays dry.
  float rockMottle = rockGA.y * 0.6 + rockGB.y * 0.4;
  float rockPatch = habNoise3(rockW * 0.4 + 11.0);
  float rockSpots = habNoise3(rockW * 3.1 + 4.0);
  float rockLichen = smoothstep(0.6, 0.68, rockSpots * 0.75 + rockMottle * 0.25) * smoothstep(0.35, 0.6, rockPatch) * (1.0 - vRockWet) * (1.0 - rockGroove);
  vec3 rockLichenTint = mix(vec3(0.42, 0.43, 0.38), vec3(0.42, 0.33, 0.18), smoothstep(0.72, 0.86, rockPatch));
  rockAlbedo = mix(rockAlbedo, rockLichenTint, rockLichen * 0.4);

  // Moss and blown soil on what is level, more in the shade and near water.
  float rockMossy = rockTop * (0.45 + 0.4 * smoothstep(0.0, -0.6, rockLit - 0.5)) + 0.35 * vRockWet * (1.0 - rockSteep);
  float rockMoss = smoothstep(0.5, 0.75, habFbm3(rockW * vec3(0.6, 1.2, 0.6)) * 0.45 + rockMossy * 0.7 + (1.0 - vRockShade) * 0.2);
  vec3 rockMossTint = mix(vec3(0.07, 0.1, 0.035), vec3(0.16, 0.13, 0.08), smoothstep(0.4, 0.7, rockMottle));
  rockAlbedo = mix(rockAlbedo, rockMossTint, rockMoss * 0.85);

  // Wet stone: dark, a little green where it is always wet.
  float rockWet = clamp(vRockWet, 0.0, 1.0);
  rockAlbedo *= mix(1.0, 0.42, rockWet);
  rockAlbedo = mix(rockAlbedo, rockAlbedo * vec3(0.8, 1.0, 0.75), smoothstep(0.6, 1.0, rockWet) * 0.6);

  // Where the rock meets the lawn: soil washed onto it and moss, over the last half metre.
  float rockFoot = (1.0 - smoothstep(0.04, 0.55, rockZ)) * (1.0 - rockSteep * 0.6);
  vec3 rockSoil = mix(vec3(0.12, 0.1, 0.07), vec3(0.08, 0.11, 0.04), smoothstep(0.35, 0.65, rockMottle));
  rockAlbedo = mix(rockAlbedo, rockSoil, rockFoot * smoothstep(0.25, 0.6, rockMottle * 0.5 + rockSkin * 0.5 + rockFoot * 0.35));

  // Cracks and hollows hold dirt and shadow both: what the sky cannot see is darker stone too.
  rockAlbedo *= mix(0.72, 1.0, vRockShade);
  diffuseColor.rgb = rockAlbedo;
`;

const FRAGMENT_SURFACE = /* glsl */ `
  roughnessFactor = mix(0.93 - 0.12 * rockGroove, 0.28, rockWet * (1.0 - rockMoss * 0.5));
  metalnessFactor = 0.0;
`;

// The normal: the grain, coarse and fine, worked in the park's axes and then turned to view. (The partings are left
// to the mesh, which sets the soft beds back: drawn into the normal too, every fine lamination would ring a rounded
// face like a fingerprint.)
const FRAGMENT_NORMAL = /* glsl */ `
  {
    vec3 nudge = (rockBumpA * 0.6 + rockBumpB * 0.3) * mix(0.8, 0.45, rockWet);
    vec3 bent = normalize(rockN + nudge - rockN * dot(nudge, rockN));
    normal = normalize((viewMatrix * vec4(bent, 0.0)).xyz);
    #ifdef DOUBLE_SIDED
      normal *= faceDirection;
    #endif
  }
`;

const AO_FRAGMENT = /* glsl */ `
  reflectedLight.indirectDiffuse *= mix(0.4, 1.0, vRockShade);
  reflectedLight.indirectSpecular *= mix(0.25, 1.0, vRockShade);
`;

/** The rock's material: one for the massif and every loose stone. */
export function makeRockMaterial(textures: RockTextures) {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
  material.name = 'habitat-rock';
  patchMaterial(material, {
    key: 'rock',
    uniforms: {
      uRockLook: { value: textures.look },
      uRockIds: { value: textures.ids },
      uRockGrain: { value: textures.grain },
      uRockSun: { value: SUN_DIR.clone() }
    },
    vertexPars: VERTEX_PARS,
    vertexTransform: VERTEX_TRANSFORM,
    fragmentPars: FRAGMENT_PARS,
    fragmentAlbedo: FRAGMENT_ALBEDO,
    fragmentSurface: FRAGMENT_SURFACE,
    fragmentNormal: FRAGMENT_NORMAL
  });
  // The rock's own hollows shade the light of the sky: after three's lighting is summed, before it is put out.
  const patched = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    patched.call(material, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <aomap_fragment>', `#include <aomap_fragment>\n${AO_FRAGMENT}`);
  };
  return material;
}
