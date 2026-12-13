import * as THREE from 'three';
import { AIR_UNIFORMS } from './air';
import { FLOOR_R, toPark } from './frame';
import { HAB_NOISE_GLSL } from './glsl';
import type { Quality } from './light';
import { seeded } from './noise';
import { HAB_FRAGMENT_PARS, HAB_VERTEX_PARS } from './shading';
import { PORTAL } from './shell';
import { WATER_PARK_GLSL, WATER_UNIFORMS_GLSL } from './water-glsl';
import { FALL, fallFoot, fallPath, fallThread, fallTime, type FallState } from './water-plan';

// The fall's mist and spray, as soft sprites that always face the eye:
//
//   billows  clouds of mist, 1 to 4 m across, that boil up from where the
//            water lands and roll out over the pool for five to eight seconds;
//   veils    wisps torn off the lower half of the falling water, carried down
//            with it and out from it;
//   drops    spray thrown up to a couple of metres from the foot, falling back
//            under the park's 0.99 g.
//
// Each sprite lives the same life over and over, with fresh numbers each
// time, all worked out on the GPU from the park's clock: nothing is stored or
// sorted on the CPU. They are all the same white, so the order they are drawn
// in hardly shows. With no depth to read, they are faded by place instead:
// towards the pool's surface, the rock face behind the fall, and the eye.

interface MistCounts {
  billows: number;
  veils: number;
  drops: number;
}

const COUNTS: Record<Quality, MistCounts> = {
  low: { billows: 30, veils: 16, drops: 50 },
  medium: { billows: 50, veils: 32, drops: 100 },
  high: { billows: 64, veils: 54, drops: 160 }
};

/** The rock face behind the fall stands at about this v (m); mist is faded out before it gets there. */
const CLIFF_V = 127.1;

const VERTEX = /* glsl */ `
  ${HAB_VERTEX_PARS}
  ${WATER_UNIFORMS_GLSL}
  ${HAB_NOISE_GLSL}
  ${WATER_PARK_GLSL}
  uniform vec2 uMistFilm;
  uniform vec4 uMistFoot;
  // x, y: a corner of the sprite, −1 to 1.
  attribute vec4 aMistSeed;
  attribute vec4 aMistFrom;
  varying vec2 vMistCorner;
  varying float vMistAlpha;
  varying float vMistSeed;
  varying float vMistKind;
  void main() {
    float kind = aMistFrom.w;
    vec4 r = aMistSeed;
    float life = kind < 0.5 ? 5.0 + 3.0 * r.x : kind < 1.5 ? 1.6 + 1.2 * r.y : 0.45 + 0.9 * r.z;
    float cycle = uWaterTime / life + r.w;
    float age = fract(cycle);
    float gen = floor(cycle);
    float secs = age * life;
    // Fresh numbers for each life.
    vec3 q = vec3(habHash1(r.xy * 91.7 + gen * 1.37), habHash1(r.yz * 57.3 + gen * 2.11), habHash1(r.zx * 33.1 + gen * 0.73));
    vec3 at = aMistFrom.xyz;
    vec3 speed = vec3(0.0);
    float size;
    float alpha;
    if (kind < 0.5) {
      // A billow: born along the foot, more of them towards its middle, rising and rolling out over the pool, mostly
      // away from the cliff; a few climb three or four metres, most stay low.
      vec2 spread = vec2(q.x + habHash1(q.yz * 17.3 + gen) - 1.0, q.y + habHash1(q.zx * 23.9 + gen) - 1.0);
      at.xy += spread * 1.25 * uMistFoot.zw;
      float bearing = -1.5708 + (q.z - 0.5) * 2.8;
      float reach = 1.7 * (1.0 - exp(-secs * 0.6)) * (0.5 + 0.9 * q.y) + 0.12 * secs;
      at.xy += vec2(cos(bearing), sin(bearing)) * reach + uWaterWind * secs * 0.12;
      float climb = habHash1(r.zw * 41.3 + gen * 0.91);
      at.z += 0.3 + 0.12 * secs + 1.3 * (1.0 - exp(-secs * 0.7)) * (0.15 + 1.7 * climb * climb);
      size = (0.45 + 1.9 * sqrt(age)) * (0.7 + 0.6 * q.z);
      alpha = 0.2 * smoothstep(0.0, 0.08, age) * (1.0 - smoothstep(0.3, 1.0, age));
    } else if (kind < 1.5) {
      // A veil: torn off the falling water, dragged down with it, then left hanging.
      float down = 4.0 + 3.0 * q.x;
      at.z -= down * (secs - 0.25 * secs * secs / life);
      at.y -= (0.5 + 0.9 * q.y) * secs;
      at.x += (q.z - 0.5) * 1.4 * secs + uWaterWind.x * secs * 0.15;
      size = 0.3 + 1.3 * age;
      alpha = 0.13 * smoothstep(0.0, 0.2, age) * (1.0 - smoothstep(0.45, 1.0, age));
    } else {
      // A drop: thrown up and out from the foot, back down to the pool at the end of its life.
      float rise = 0.5 * 9.6 * life;
      float bearing = -1.5708 + (q.z - 0.5) * 3.6;
      float reach = 1.2 + 3.4 * q.y;
      at.xy += vec2((q.x - 0.5) * 2.0 * uMistFoot.z, (fract(q.x * 7.31) - 0.5) * 2.0 * uMistFoot.w);
      at.xy += vec2(cos(bearing), sin(bearing)) * reach * secs;
      at.z += 0.1 + rise * secs - 0.5 * 9.6 * secs * secs;
      speed = vec3(vec2(cos(bearing), sin(bearing)) * reach, rise - 9.6 * secs);
      size = 0.025 + 0.035 * q.y;
      alpha = 0.55 * (1.0 - smoothstep(0.75, 1.0, age));
    }
    vec3 world = waterToPark(at);
    vec4 mv = viewMatrix * vec4(world, 1.0);
    // A sprite too small for a pixel is drawn a pixel and a half across, and fainter, so it does not flicker.
    float pixel = 2.0 * -mv.z / (projectionMatrix[1][1] * uMistFilm.y);
    float shown = max(size, 0.75 * pixel);
    alpha *= min(1.0, (size * size) / (shown * shown));
    vec2 offset = position.xy * shown;
    if (kind > 1.5) {
      // A drop is smeared along its way over the time a frame shows it.
      vec3 sideways = vec3(cos(at.x / ${FLOOR_R.toFixed(1)}), sin(at.x / ${FLOOR_R.toFixed(1)}), 0.0);
      vec3 upward = vec3(-sin(at.x / ${FLOOR_R.toFixed(1)}), cos(at.x / ${FLOOR_R.toFixed(1)}), 0.0);
      vec3 seen = mat3(viewMatrix) * (sideways * speed.x + vec3(0.0, 0.0, 1.0) * speed.y + upward * speed.z);
      vec2 way = seen.xy / max(length(seen.xy), 1e-4);
      float smear = 1.0 + length(seen.xy) * 0.02 / shown;
      offset = (way * position.y * smear + vec2(-way.y, way.x) * position.x) * shown;
      alpha /= sqrt(smear);
    }
    mv.xy += offset;
    vHabView = mv.xyz;
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vHabWorld = world + right * offset.x + up * offset.y;
    vMistCorner = position.xy;
    vMistAlpha = alpha;
    vMistSeed = r.x + gen * 0.618;
    vMistKind = kind;
    gl_Position = projectionMatrix * mv;
  }
`;

const FRAGMENT = /* glsl */ `
  ${HAB_FRAGMENT_PARS}
  ${WATER_UNIFORMS_GLSL}
  ${HAB_NOISE_GLSL}
  uniform vec3 uMistSun;
  uniform vec3 uMistSunLight;
  uniform vec3 uMistSkyLight;
  varying vec2 vMistCorner;
  varying float vMistAlpha;
  varying float vMistSeed;
  varying float vMistKind;
  void main() {
    float r2 = dot(vMistCorner, vMistCorner);
    if (r2 > 1.0) discard;
    float a;
    if (vMistKind > 1.5) {
      a = 1.0 - r2;
    } else {
      // A soft round cloud, torn at its edges, its wisps turning slowly.
      vec2 p = vMistCorner * 1.6 + vMistSeed * 31.0;
      float wisp = habNoise2(p + uWaterTime * 0.12) * 0.6 + habNoise2(p * 2.3 - uWaterTime * 0.2) * 0.4;
      a = exp(-r2 * 2.6) * smoothstep(0.3, 0.85, wisp + 0.3 * (1.0 - r2));
    }
    a *= vMistAlpha;
    // Faded where it would cut into the pool, the rock behind the fall, or the eye.
    vec3 here = habUnrolled(vHabWorld);
    a *= smoothstep(${FALL.poolH.toFixed(2)}, ${(FALL.poolH + 0.7).toFixed(2)}, here.y);
    // Thinner the higher it gets, so the cloud has no top edge: 60 % as dense 3 m up, 40 % at 4.5 m.
    a *= 1.0 - 0.6 * smoothstep(${(FALL.poolH + 0.8).toFixed(2)}, ${(FALL.poolH + 4.5).toFixed(2)}, here.y);
    a *= smoothstep(0.0, 1.4, ${CLIFF_V.toFixed(2)} - here.z);
    float dist = length(vHabView);
    a *= smoothstep(0.5, 3.0, dist);
    if (a < 0.002) discard;
    // Lit by the sun, brightest looking towards it through the mist (a forward-scattering phase), and by the sky.
    vec3 dir = normalize((vec4(vHabView, 0.0) * viewMatrix).xyz);
    float m = dot(dir, uMistSun);
    float phase = 0.6975 / pow(1.3025 - 1.1 * m, 1.5);
    vec3 lit = uMistSunLight * 0.3183 * 0.92 * (0.6 + 0.25 * phase) + uMistSkyLight * 0.85;
    gl_FragColor = vec4(habAir(lit, dir, dist), a);
  }
`;

export interface MistLight {
  sunDir: THREE.Vector3;
  sunLight: THREE.Color;
  skyLight: THREE.Color;
}

export function makeMist(quality: Quality, shared: Record<string, THREE.IUniform>, light: MistLight) {
  const counts = COUNTS[quality];
  const total = counts.billows + counts.veils + counts.drops;
  const foot = fallFoot();
  const random = seeded(0x3157);
  const seed = new Float32Array(total * 4);
  const from = new Float32Array(total * 4);
  const at: FallState = { u: 0, v: 0, h: 0, du: 0, dv: 0, dh: 0 };
  for (let i = 0; i < total; i++) {
    seed.set([random(), random(), random(), random()], i * 4);
    if (i < counts.billows) {
      from.set([foot.u, foot.v, FALL.poolH, 0], i * 4);
    } else if (i < counts.billows + counts.veils) {
      // Somewhere on the lower half of the fall, more of it towards the foot.
      const across = random() * 2.1 - 1.05;
      const { from: lip, launch } = fallThread(across, FALL.slowMs + (FALL.fastMs - FALL.slowMs) * random(), undefined, undefined, 0.34);
      const t = fallTime(FALL.poolH, lip, launch) * (0.42 + 0.5 * Math.sqrt(random()));
      fallPath(t, lip, launch, at);
      from.set([at.u, at.v, at.h, 1], i * 4);
    } else {
      from.set([foot.u, foot.v, FALL.poolH, 2], i * 4);
    }
  }

  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  geo.setAttribute('aMistSeed', new THREE.InstancedBufferAttribute(seed, 4));
  geo.setAttribute('aMistFrom', new THREE.InstancedBufferAttribute(from, 4));
  geo.instanceCount = total;
  // Everything it draws stays within this of the foot.
  geo.boundingSphere = new THREE.Sphere(toPark(foot.u, foot.v - 3, FALL.poolH + 4), 16);

  const material = new THREE.ShaderMaterial({
    name: 'waterfall-mist',
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      ...AIR_UNIFORMS,
      ...shared,
      uMistFilm: PORTAL.film,
      uMistFoot: { value: new THREE.Vector4(foot.u, foot.v, foot.halfU, foot.halfV) },
      uMistSun: { value: light.sunDir },
      uMistSunLight: { value: light.sunLight },
      uMistSkyLight: { value: light.skyLight }
    },
    transparent: true,
    depthWrite: false
  });
  const object = new THREE.Mesh(geo, material);
  object.name = 'waterfall-mist';
  object.renderOrder = 2;
  return {
    object,
    material,
    dispose() {
      geo.dispose();
      material.dispose();
    }
  };
}
