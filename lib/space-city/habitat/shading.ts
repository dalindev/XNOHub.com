import * as THREE from 'three';
import { AIR_GLSL, AIR_UNIFORMS } from './air';
import { FLOOR_R } from './frame';

// How the park's materials are extended. three's own materials (standard,
// physical, Lambert, basic, depth) are kept for their lighting and shadows,
// and pieces of GLSL are added at named places: to move vertices (wind), to
// colour by place (ground, rock), and, for everything, to put the air between
// the eye and the thing (./air).
//
// Every patched shader has, in both stages:
//   varying vec3 vHabView;    the point in view space (metres)
//   varying vec3 vHabWorld;   the point in the park frame (metres)
// and in the fragment stage:
//   vec3 habUnrolled(vec3 world)   → (u, h, v): along the ground, above it, along the axis
//   vec3 habAir(colour, dir, dist)

/**
 * What every module's shaders may read, kept up to date by the park (./world):
 * `time` in seconds, and the wind as a direction along the ground (u, v) whose
 * length is its speed in m/s. Pass these same objects as uniforms.
 */
export const HAB = {
  time: { value: 0 },
  wind: { value: new THREE.Vector2(1.6, 0.7) }
};

export interface Patch {
  /** Names the patch: materials with the same key and settings share a program. */
  key: string;
  /** Extra uniforms. Give shared `{ value }` objects to change them later for every material at once. */
  uniforms?: Record<string, THREE.IUniform>;
  /** Vertex stage, outside main(): uniforms, attributes, functions. */
  vertexPars?: string;
  /** After begin_vertex: `transformed` (and, earlier, `objectNormal`) may be changed. */
  vertexTransform?: string;
  /** After project_vertex: `mvPosition` and gl_Position are set. */
  vertexEnd?: string;
  /** Fragment stage, outside main(). */
  fragmentPars?: string;
  /** After the colour map: change `diffuseColor`. */
  fragmentAlbedo?: string;
  /** After roughness and metalness are read: change `roughnessFactor`, `metalnessFactor`. */
  fragmentSurface?: string;
  /** After the normal map: change `normal`. */
  fragmentNormal?: string;
  /** After the emissive map: change `totalEmissiveRadiance`. */
  fragmentEmissive?: string;
  /** After lighting, before the air: change gl_FragColor. */
  fragmentFinal?: string;
  /** Put the air in front (default true). False for depth materials. */
  air?: boolean;
}

const VARYINGS = /* glsl */ `
  varying vec3 vHabView;
  varying vec3 vHabWorld;
`;

const UNROLL = /* glsl */ `
  vec3 habUnrolled(vec3 world) {
    vec2 fromAxis = vec2(world.x, ${FLOOR_R.toFixed(1)} - world.y);
    return vec3(atan(fromAxis.x, fromAxis.y) * ${FLOOR_R.toFixed(1)}, ${FLOOR_R.toFixed(1)} - length(fromAxis), world.z);
  }
`;

const WORLD_POINT = /* glsl */ `
  vHabView = mvPosition.xyz;
  {
    vec4 habPoint = vec4(transformed, 1.0);
    #ifdef USE_INSTANCING
      habPoint = instanceMatrix * habPoint;
    #endif
    vHabWorld = (modelMatrix * habPoint).xyz;
  }
`;

const AIR_CALL = /* glsl */ `
  gl_FragColor.rgb = habAir(gl_FragColor.rgb, normalize((vec4(vHabView, 0.0) * viewMatrix).xyz), length(vHabView));
`;

function after(source: string, anchor: string, code: string | undefined, name: string) {
  if (!code) return source;
  const at = `#include <${anchor}>`;
  if (!source.includes(at)) {
    console.warn(`habitat shading: no <${anchor}> for ${name}`);
    return source;
  }
  return source.replace(at, `${at}\n${code}`);
}

/**
 * Extend one of three's materials in place and return it. Call once per
 * material; a second call replaces the first.
 */
export function patchMaterial<M extends THREE.Material>(material: M, patch: Patch): M {
  const air = patch.air !== false;
  material.onBeforeCompile = (shader) => {
    // three hands over fresh copies of the uniforms each time it compiles: put the shared ones back.
    Object.assign(shader.uniforms, air ? AIR_UNIFORMS : null, patch.uniforms);
    let v = shader.vertexShader;
    v = after(v, 'common', VARYINGS + (patch.vertexPars ?? ''), patch.key);
    v = after(v, 'begin_vertex', patch.vertexTransform, patch.key);
    v = after(v, 'project_vertex', WORLD_POINT + (patch.vertexEnd ?? ''), patch.key);
    shader.vertexShader = v;
    let f = shader.fragmentShader;
    f = after(f, 'common', VARYINGS + UNROLL + (air ? AIR_GLSL : '') + (patch.fragmentPars ?? ''), patch.key);
    f = after(f, 'map_fragment', patch.fragmentAlbedo, patch.key);
    f = after(f, 'metalnessmap_fragment', patch.fragmentSurface, patch.key);
    f = after(f, 'normal_fragment_maps', patch.fragmentNormal, patch.key);
    f = after(f, 'emissivemap_fragment', patch.fragmentEmissive, patch.key);
    if (air || patch.fragmentFinal) f = after(f, 'opaque_fragment', (patch.fragmentFinal ?? '') + (air ? AIR_CALL : ''), patch.key);
    shader.fragmentShader = f;
  };
  material.customProgramCacheKey = () => `habitat:${patch.key}:${air ? 'air' : 'bare'}`;
  material.needsUpdate = true;
  return material;
}

/** The plain case: one of three's materials, seen through the park's air. */
export const inAir = <M extends THREE.Material>(material: M) => patchMaterial(material, { key: 'air' });

/** GLSL for hand-written shaders: the varyings, habUnrolled() and habAir(). */
export const HAB_FRAGMENT_PARS = VARYINGS + UNROLL + AIR_GLSL;
export const HAB_VERTEX_PARS = VARYINGS;
