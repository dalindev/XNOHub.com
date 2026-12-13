import * as THREE from 'three';
import { FLOOR_R, toPark } from './frame';
import type { Quality } from './light';
import { seeded } from './noise';
import { PARK, insideOutline, insideWater, pathAt, rockAt, terrainAt } from './park';
import { HAB, type Patch } from './shading';
import { patchAlso } from './plants-material';

// Grass near the eye: blades standing on the lawn within some 30 m of the
// visitor, thinning out with distance into the ground's own lawn (./terrain),
// whose colour they are matched to, so that where they end nothing is seen to
// end. Each blade is three triangles, 1.2 to 3 cm wide at the foot and 7 to
// 15 cm tall (a lawn left a little long), in tufts of five or six.
//
// The blades come in square patches, 4 m across near the eye and 8 m (with
// fewer, broader blades) further off. Every frame the patches round the eye
// that the camera can see are listed for one instanced draw of each size; each
// blade then finds the ground's height and the lawn's edge in a map of the
// hilltop baked once (1 m squares), and grows, shrinks or vanishes by that and
// by its distance from the eye.

/** The lawn's map: 1 m squares from (u0, v0), nu by nv of them, heights kept as metres above `base`. */
export const GRASS_MAP = { u0: -136, v0: 12, nu: 273, nv: 212, base: 36 } as const;

/** Rock less deep than this (m) is still grassed over: the rock's own surface takes over above it. */
const ROCK_GRASS = 0.15;
/** The rock lies only inside this box (m): see ROCK_BOX in ./ground-mesh. */
const ROCK_BOX = { u0: -64, u1: 88, v0: 88, v1: 204 } as const;

/**
 * How far (u, v) is inside the lawn's edge (m; negative off it), as near as
 * grass needs: clear of the kerb at the hilltop's rim, the planting strip,
 * the paths, the water's edge, the rock and the pavilion's terrace. Clamped
 * to -2 and 3.
 */
export function lawnEdge(u: number, v: number): number {
  let d = Math.min(insideOutline(u, v) - 1.3, v - (PARK.stripV + 0.12));
  if (d < -2) return -2;
  d = Math.min(d, -insideWater(u, v) - 0.45);
  const pv = PARK.pavilion;
  d = Math.min(d, Math.hypot(u - pv.u, v - pv.v) - pv.r - 0.4);
  if (d < -2) return -2;
  const path = pathAt(u, v, 3);
  if (path) d = Math.min(d, path.off - 0.06);
  if (u > ROCK_BOX.u0 && u < ROCK_BOX.u1 && v > ROCK_BOX.v0 && v < ROCK_BOX.v1) d = Math.min(d, (ROCK_GRASS - rockAt(u, v)) * 3);
  return Math.max(-2, Math.min(3, d));
}

interface GrassMap {
  /** Per square: height above GRASS_MAP.base, and lawnEdge. */
  data: Float32Array;
  /** Per 4 m block of the map: is any of it lawn? */
  any: Uint8Array;
}

let baked: GrassMap | null = null;

function bakeMap(): GrassMap {
  if (baked) return baked;
  const { u0, v0, nu, nv, base } = GRASS_MAP;
  const data = new Float32Array(nu * nv * 2);
  const bu = Math.ceil(nu / 4);
  const any = new Uint8Array(bu * Math.ceil(nv / 4));
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const u = u0 + i;
      const v = v0 + j;
      const edge = lawnEdge(u, v);
      const k = (j * nu + i) * 2;
      // Off the lawn the height is not looked at: the hilltop's level saves working it out.
      data[k] = (edge > -1.5 ? terrainAt(u, v) : PARK.plateauH) - base;
      data[k + 1] = edge;
      if (edge > -0.5) any[(j >> 2) * bu + (i >> 2)] = 1;
    }
  }
  baked = { data, any };
  return baked;
}

interface Kind {
  /** The patch's side (m), the spacing of its tufts (m), blades to a tuft. */
  patch: number;
  spacing: number;
  blades: number;
  /** Blade height (m) and width at the foot (m): least, and range above it. */
  tall: [number, number];
  wide: [number, number];
  /** A tuft grows between distances from the eye (m) that differ tuft to tuft: from (nearest, furthest) to (nearest, furthest). */
  from: [number, number];
  to: [number, number];
}

const NEAR: Kind = { patch: 4, spacing: 0.19, blades: 4, tall: [0.07, 0.06], wide: [0.014, 0.008], from: [0, 0], to: [6, 9.5] };
const FAR: Kind = { patch: 8, spacing: 0.48, blades: 5, tall: [0.08, 0.06], wide: [0.026, 0.012], from: [5, 9], to: [15, 25] };

/** One patch's blades, from its corner: positions round each tuft's root, and per vertex the root, the place along the blade and the normal it is lit by. */
function patchGeometry(kind: Kind, seed: number) {
  const rand = seeded(seed);
  const per = Math.round(kind.patch / kind.spacing);
  const tufts = per * per;
  const verts = tufts * kind.blades * 5;
  const position = new Float32Array(verts * 3);
  const normal = new Float32Array(verts * 3);
  const root = new Float32Array(verts * 3);
  const along = new Float32Array(verts * 2);
  const shade = new Float32Array(verts * 3);
  const index = new Uint16Array(tufts * kind.blades * 9);
  let n = 0;
  let m = 0;
  for (let ti = 0; ti < per; ti++) {
    for (let tj = 0; tj < per; tj++) {
      const ru = (ti + 0.5 + (rand() - 0.5) * 0.8) * kind.spacing;
      const rv = (tj + 0.5 + (rand() - 0.5) * 0.8) * kind.spacing;
      const tuftRand = rand();
      const tall = kind.tall[0] + rand() * kind.tall[1];
      for (let b = 0; b < kind.blades; b++) {
        const az = rand() * Math.PI * 2;
        // Leaning out from the tuft's middle, 5 to 35 degrees, curving further towards the tip.
        const lean = (5 + rand() * 30) * (Math.PI / 180);
        const h = tall * (0.7 + rand() * 0.45);
        const w = kind.wide[0] + rand() * kind.wide[1];
        const ou = Math.cos(az);
        const ov = Math.sin(az);
        // Spread over the tuft's square, so the lawn is even and not a scatter of tufts.
        const foot = [(rand() - 0.5) * kind.spacing * 0.7, (rand() - 0.5) * kind.spacing * 0.7];
        // Its face turned a little off square to the way it leans.
        const twist = az + Math.PI / 2 + (rand() - 0.5) * 0.8;
        const fu = Math.cos(twist);
        const fv = Math.sin(twist);
        const bladeRand = rand();
        const first = n;
        for (const [t, half] of [[0, 0.5], [0, -0.5], [0.55, 0.38], [0.55, -0.38], [1, 0]] as const) {
          const out = h * Math.sin(lean) * Math.pow(t, 1.5) * 1.3;
          const up = h * t * Math.cos(lean * t);
          position[n * 3] = foot[0] + ou * out + fu * w * half * (1 - t * 0.2);
          position[n * 3 + 1] = up;
          position[n * 3 + 2] = foot[1] + ov * out + fv * w * half * (1 - t * 0.2);
          // Lit mostly as the lawn is, from straight up; a little by the blade's face.
          const face = [fv * 0.35, 0, -fu * 0.35];
          const len = Math.hypot(face[0], 1, face[2]);
          normal[n * 3] = 0;
          normal[n * 3 + 1] = 1;
          normal[n * 3 + 2] = 0;
          shade[n * 3] = face[0] / len;
          shade[n * 3 + 1] = 1 / len;
          shade[n * 3 + 2] = face[2] / len;
          root[n * 3] = ru;
          root[n * 3 + 1] = rv;
          root[n * 3 + 2] = tuftRand;
          along[n * 2] = t;
          along[n * 2 + 1] = bladeRand;
          n++;
        }
        index.set([first, first + 1, first + 2, first + 1, first + 3, first + 2, first + 2, first + 3, first + 4], m);
        m += 9;
      }
    }
  }
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geo.setAttribute('grassRoot', new THREE.BufferAttribute(root, 3));
  geo.setAttribute('grassAlong', new THREE.BufferAttribute(along, 2));
  geo.setAttribute('grassShade', new THREE.BufferAttribute(shade, 3));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  return geo;
}

const VERTEX_PARS = /* glsl */ `
  attribute vec3 grassRoot;
  attribute vec2 grassAlong;
  attribute vec3 grassShade;
  attribute vec2 grassPatch;
  uniform sampler2D uGrassMap;
  uniform vec4 uGrassBox;
  uniform vec3 uGrassEye;
  uniform vec4 uGrassReach;
  uniform float uPlantsTime;
  uniform vec2 uPlantsWind;
  varying vec2 vGrassAlong;
  varying float vGrassTuft;
`;

const VERTEX_TRANSFORM = /* glsl */ `
  vec3 grassN;
  {
    vec2 root = grassPatch + grassRoot.xy;
    vec2 cover = texture2D(uGrassMap, (root - uGrassBox.xy + 0.5) * uGrassBox.zw).rg;
    float dist = length(root - uGrassEye.xy);
    float r = grassRoot.z;
    // Each tuft has its own reach, so the lawn thins out over metres and never along a line.
    float inner = mix(uGrassReach.x, uGrassReach.y, r);
    float outer = mix(uGrassReach.z, uGrassReach.w, r);
    float grow = smoothstep(inner - 1.5, inner, dist) * (1.0 - smoothstep(outer - 2.0, outer, dist));
    grow *= smoothstep(0.0, 0.3, cover.y - r * 0.15);
    // The wind, in the same gusts that move the trees (./plants-material).
    float speed = length(uPlantsWind);
    vec2 dir = uPlantsWind / max(speed, 1e-3);
    float t = uPlantsTime;
    float downWind = dot(root, dir);
    float gust = 0.55 + 0.45 * sin(downWind * 0.1 - t * 0.5 + 1.3 * sin(dot(root, vec2(-dir.y, dir.x)) * 0.045 + t * 0.11));
    float wave = 0.5 + 0.5 * sin(t * 2.3 - downWind * 0.8 + r * 6.2831853);
    vec2 push = dir * speed * gust * (0.12 + 0.12 * wave) + vec2(-dir.y, dir.x) * speed * 0.04 * sin(t * 3.1 + r * 40.0);
    vec3 local = position * grow;
    float bend = grassAlong.x * grassAlong.x;
    local.xz += push * position.y * bend * grow;
    local.y -= dot(push, push) * position.y * 0.3 * bend * grow;
    vec3 unrolled = vec3(root.x + local.x, ${GRASS_MAP.base.toFixed(1)} + cover.x - 0.015 + local.y, root.y + local.z);
    float a = unrolled.x / ${FLOOR_R.toFixed(1)};
    float s = sin(a);
    float c = cos(a);
    float rr = ${FLOOR_R.toFixed(1)} - unrolled.y;
    transformed = vec3(rr * s, ${FLOOR_R.toFixed(1)} - rr * c, unrolled.z);
    grassN = vec3(grassShade.x * c - grassShade.y * s, grassShade.x * s + grassShade.y * c, grassShade.z);
    vGrassAlong = grassAlong;
    vGrassTuft = r;
  }
`;

const VERTEX_END = /* glsl */ `
  vNormal = normalize(normalMatrix * grassN);
`;

const FRAGMENT_PARS = /* glsl */ `
  uniform vec3 uGrassFoot;
  uniform vec3 uGrassTip;
  varying vec2 vGrassAlong;
  varying float vGrassTuft;
`;

const FRAGMENT_ALBEDO = /* glsl */ `
  {
    float t = vGrassAlong.x;
    vec3 grass = mix(uGrassFoot, uGrassTip, smoothstep(0.0, 1.0, t));
    // Tuft to tuft a little darker or lighter, and here and there a blade gone straw-coloured at its tip.
    grass *= 0.86 + 0.28 * vGrassTuft;
    grass = mix(grass, vec3(0.32, 0.3, 0.12), step(0.94, vGrassAlong.y) * t * 0.7);
    // Its foot is in the shade of the blades round it.
    grass *= mix(0.5, 1.0, smoothstep(0.0, 0.7, t));
    diffuseColor.rgb = grass;
  }
`;

const FRAGMENT_NORMAL = /* glsl */ `
  // Both sides of a blade are lit alike, mostly as the lawn under it is.
  normal = normalize(vNormal);
`;

// Light comes through a blade: seen against the sun, the lawn glows.
const LIGHTING = /* glsl */ `
  void grassDirect(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
    float nl = dot(geometryNormal, directLight.direction);
    reflectedLight.directDiffuse += directLight.color * saturate(nl * 0.85 + 0.15) * BRDF_Lambert(material.diffuseContribution);
    float against = saturate(dot(-geometryViewDir, directLight.direction));
    reflectedLight.directDiffuse += directLight.color * (against * against * against) * 0.3 * vGrassAlong.x * RECIPROCAL_PI * material.diffuseContribution * vec3(1.0, 1.2, 0.5);
    reflectedLight.directSpecular += directLight.color * saturate(nl) * 0.5 * BRDF_GGX(directLight.direction, geometryViewDir, geometryNormal, material);
  }
  #undef RE_Direct
  #define RE_Direct grassDirect
`;

export interface Grass {
  object: THREE.Group;
  update(camera: THREE.Camera, u: number, v: number, h: number): void;
  dispose(): void;
}

/** The grass near the eye: none at quality low, the near patches only at medium. */
export function makeGrass(quality: Quality): Grass {
  const group = new THREE.Group();
  group.name = 'grass';
  const kinds = quality === 'low' ? [] : quality === 'medium' ? [NEAR] : [NEAR, FAR];
  const { data, any } = bakeMap();
  const { u0, v0, nu, nv } = GRASS_MAP;
  const half = new Uint16Array(data.length);
  for (let i = 0; i < data.length; i++) half[i] = THREE.DataUtils.toHalfFloat(data[i]);
  const map = new THREE.DataTexture(half, nu, nv, THREE.RGFormat, THREE.HalfFloatType);
  map.name = 'habitat-lawn';
  map.minFilter = THREE.LinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.generateMipmaps = false;
  map.needsUpdate = true;

  const eye = { value: new THREE.Vector3() };
  const shared = {
    uGrassMap: { value: map },
    uGrassBox: { value: new THREE.Vector4(u0, v0, 1 / nu, 1 / nv) },
    uGrassEye: eye,
    // The lawn's own colour is (0.17, 0.30, 0.08) (./terrain): the blades average to it, darker at the foot, paler at the tip.
    uGrassFoot: { value: new THREE.Color(0.09, 0.18, 0.04) },
    uGrassTip: { value: new THREE.Color(0.2, 0.33, 0.085) },
    uPlantsTime: HAB.time,
    uPlantsWind: HAB.wind
  };

  const parts = kinds.map((kind, i) => {
    const geo = patchGeometry(kind, 811 + i * 97);
    const reach = Math.ceil((kind.to[1] + kind.patch) / kind.patch);
    const most = (2 * reach + 1) ** 2;
    const at = new THREE.InstancedBufferAttribute(new Float32Array(most * 2), 2);
    at.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('grassPatch', at);
    geo.instanceCount = 0;
    const patch: Patch = {
      key: 'plants-grass',
      uniforms: { ...shared, uGrassReach: { value: new THREE.Vector4(kind.from[0], kind.from[1], kind.to[0], kind.to[1]) } },
      vertexPars: VERTEX_PARS,
      vertexTransform: VERTEX_TRANSFORM,
      vertexEnd: VERTEX_END,
      fragmentPars: FRAGMENT_PARS,
      fragmentAlbedo: FRAGMENT_ALBEDO,
      fragmentNormal: FRAGMENT_NORMAL
    };
    const material = patchAlso(new THREE.MeshStandardMaterial({ name: 'habitat-grass', side: THREE.DoubleSide, roughness: 0.78, metalness: 0 }), patch, [['fragmentShader', 'lights_physical_pars_fragment', LIGHTING]]);
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = i ? 'grass far' : 'grass near';
    // Its blades are placed in the shader, all over the hilltop: the patches are culled here, by update().
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    group.add(mesh);
    return { kind, geo, at, material, reach };
  });

  const frustum = new THREE.Frustum();
  const view = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  const heightAt = (u: number, v: number) => {
    const i = Math.max(0, Math.min(nu - 1, Math.round(u - u0)));
    const j = Math.max(0, Math.min(nv - 1, Math.round(v - v0)));
    return GRASS_MAP.base + data[(j * nu + i) * 2];
  };
  const bu = Math.ceil(nu / 4);
  /** Is any of the square from (u, v), `size` metres across, lawn? */
  const lawnIn = (u: number, v: number, size: number) => {
    const i0 = Math.max(0, Math.floor((u - u0) / 4));
    const i1 = Math.min(bu - 1, Math.floor((u + size - u0) / 4));
    const j0 = Math.max(0, Math.floor((v - v0) / 4));
    const j1 = Math.min(Math.ceil(nv / 4) - 1, Math.floor((v + size - v0) / 4));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (any[j * bu + i]) return true;
    return false;
  };

  return {
    object: group,
    update(camera, u, v, h) {
      eye.value.set(u, v, h);
      frustum.setFromProjectionMatrix(view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      for (const p of parts) {
        const size = p.kind.patch;
        const far = p.kind.to[1];
        const ci = Math.floor(u / size);
        const cj = Math.floor(v / size);
        const list = p.at.array as Float32Array;
        let count = 0;
        // Patches more than this above or below the eye carry no blade it can see (m).
        const tall = far + size;
        for (let j = cj - p.reach; j <= cj + p.reach; j++) {
          for (let i = ci - p.reach; i <= ci + p.reach; i++) {
            const pu = i * size;
            const pv = j * size;
            // The nearest point of the patch to the eye.
            const nu2 = Math.max(pu, Math.min(u, pu + size));
            const nv2 = Math.max(pv, Math.min(v, pv + size));
            if (Math.hypot(nu2 - u, nv2 - v) > far) continue;
            // A patch wholly nearer than its tufts begin has nothing to show.
            if (Math.hypot(Math.max(Math.abs(pu - u), Math.abs(pu + size - u)), Math.max(Math.abs(pv - v), Math.abs(pv + size - v))) < p.kind.from[0] - 1.5) continue;
            if (!lawnIn(pu, pv, size)) continue;
            const mid = heightAt(pu + size / 2, pv + size / 2);
            if (Math.abs(mid - h) > tall) continue;
            toPark(pu + size / 2, pv + size / 2, mid, sphere.center);
            sphere.radius = size * 0.71 + 1;
            if (!frustum.intersectsSphere(sphere)) continue;
            list[count * 2] = pu;
            list[count * 2 + 1] = pv;
            count++;
          }
        }
        p.geo.instanceCount = count;
        p.at.clearUpdateRanges();
        p.at.addUpdateRange(0, count * 2);
        p.at.needsUpdate = true;
      }
    },
    dispose() {
      for (const p of parts) {
        p.geo.dispose();
        p.material.dispose();
      }
      map.dispose();
    }
  };
}
