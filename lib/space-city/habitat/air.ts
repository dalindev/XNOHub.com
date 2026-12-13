import * as THREE from 'three';
import { STRIP_ARC } from '@/lib/space-city/config';
import { FLOOR_R } from './frame';

// The air inside the cylinder. It is real air at sea-level pressure, and there
// are kilometres of it in every direction, so it does what the Earth's does:
// it scatters blue light sideways (Rayleigh) and all light forwards off dust
// and droplets (Mie). Looking 8 km straight up through it to the window
// overhead is looking through as much air as the whole of the Earth's sky, and
// the black of space behind the glass turns the same deep blue: that is the
// city's sky. Looking 18 km down the valley, the far end fades into pale haze.
//
// One model for everything that is drawn: light from a thing `dist` metres off
// is dimmed by T = exp(−β·dist), and the sunlight scattered into the line of
// sight on the way is added. The air is evenly dense (the cylinder is only
// 8 km across), so nothing has to be marched: the sums are exact.
//
// Each valley is lit through the window opposite it, so the air holds three
// beams of sunlight, 120° apart round the axis, each a slab as wide as its
// window. The air shines only where a beam runs through it: near the ground
// that is the valley's own beam, in the middle of the cylinder all three.

/** Sea-level Rayleigh scattering for red, green, blue (1/m). */
const RAYLEIGH = [5.8e-6, 13.5e-6, 33.1e-6];
/** Half the width of a beam of sunlight (m): it came in by a window 60° of the hull wide. */
export const BEAM_HALF_M = FLOOR_R * Math.sin(STRIP_ARC / 2);
/**
 * Haze: Mie scattering off dust and droplets (1/m). The city's air is kept clean, like country air after rain
 * (half of an ordinary clear day's), so the far end of the valley, 18 km off, still shows through.
 */
const HAZE = 6e-6;
/** How strongly the haze scatters forwards (Henyey-Greenstein's g): mostly ahead, a glow round the sun. */
const HAZE_G = 0.7;

export const AIR = {
  /** Towards each of the three suns (park frame, unit length); [0] is the one that lights the park's valley. */
  suns: { value: [new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 1, 0)] },
  /** The sunlight's strength and colour, in the units of the park's sun (see ./light). */
  light: { value: new THREE.Color(1, 1, 1) },
  rayleigh: { value: new THREE.Vector3(RAYLEIGH[0], RAYLEIGH[1], RAYLEIGH[2]) },
  /** Haze (1/m). */
  mie: { value: HAZE },
  /** Light that reaches the air round about: off the ground and off the air itself, as radiance. */
  ambient: { value: new THREE.Color(0, 0, 0) }
};

const axis = new THREE.Vector3(0, 0, 1);

/** Set the air for a sun towards `sunDir` (park frame) of colour and strength `light`. */
export function setAir(sunDir: THREE.Vector3, light: THREE.Color, opts: { density?: number; haze?: number; ambient?: THREE.Color } = {}) {
  const [a, b, c] = AIR.suns.value;
  a.copy(sunDir).normalize();
  b.copy(a).applyAxisAngle(axis, (2 * Math.PI) / 3);
  c.copy(a).applyAxisAngle(axis, (4 * Math.PI) / 3);
  AIR.light.value.copy(light);
  const k = opts.density ?? 1;
  AIR.rayleigh.value.set(RAYLEIGH[0] * k, RAYLEIGH[1] * k, RAYLEIGH[2] * k);
  AIR.mie.value = opts.haze ?? HAZE;
  if (opts.ambient) AIR.ambient.value.copy(opts.ambient);
}

/** The uniforms a shader that calls habAir() needs, by their GLSL names: shared objects, so one write reaches every material. */
export const AIR_UNIFORMS = {
  uAirSuns: AIR.suns,
  uAirLight: AIR.light,
  uAirRayleigh: AIR.rayleigh,
  uAirMie: AIR.mie,
  uAirAmbient: AIR.ambient
};

/**
 * The stretch of a line of sight that runs inside one beam of sunlight: from
 * `eye` (park frame) along the unit vector `dir`, as far as `dist`, for the
 * beam of the sun towards `sun`. The beam is a slab through the spin axis,
 * BEAM_HALF_M either side of it, lying along the sun's direction. Returns
 * [from, to] in metres, with to ≤ from when the line misses the beam.
 */
export function beamStretch(eye: THREE.Vector3, dir: THREE.Vector3, dist: number, sun: THREE.Vector3, out: [number, number] = [0, 0]) {
  const k = 1 / Math.hypot(sun.x, sun.y);
  const nx = sun.y * k;
  const ny = -sun.x * k;
  const a = eye.x * nx + (eye.y - FLOOR_R) * ny;
  const b = dir.x * nx + dir.y * ny;
  out[0] = 0;
  out[1] = dist;
  if (Math.abs(b) > 1e-5) {
    const ta = (-BEAM_HALF_M - a) / b;
    const tb = (BEAM_HALF_M - a) / b;
    out[0] = Math.max(Math.min(ta, tb), 0);
    out[1] = Math.min(Math.max(ta, tb), dist);
  } else if (Math.abs(a) > BEAM_HALF_M) {
    out[1] = 0;
  }
  return out;
}

const stretch: [number, number] = [0, 0];

/**
 * What a thing of colour `behind` looks like from `eye` through `dist` metres
 * of the park's air along `dir`: the same sums as the shaders' habAir(), for
 * tests and for anything worked out off the GPU.
 */
export function airAlong(eye: THREE.Vector3, dir: THREE.Vector3, dist: number, behind = new THREE.Color(0, 0, 0), out = new THREE.Color()) {
  const light = AIR.light.value.toArray();
  const amb = AIR.ambient.value.toArray();
  const ray = AIR.rayleigh.value.toArray();
  const from = [behind.r, behind.g, behind.b];
  const got = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const r = ray[c];
    const ext = r + AIR.mie.value;
    const through = Math.exp(-ext * dist);
    let beams = 0;
    for (const sun of AIR.suns.value) {
      const [t0, t1] = beamStretch(eye, dir, dist, sun, stretch);
      if (t1 <= t0) continue;
      const m = dir.dot(sun);
      const rayleigh = (3 / (16 * Math.PI)) * (1 + m * m);
      const haze = (1 - HAZE_G * HAZE_G) / (4 * Math.PI * Math.pow(1 + HAZE_G * HAZE_G - 2 * HAZE_G * m, 1.5));
      beams += (r * rayleigh + AIR.mie.value * haze) * (Math.exp(-ext * t0) - Math.exp(-ext * t1));
    }
    got[c] = from[c] * through + (light[c] * beams) / ext + amb[c] * (1 - through);
  }
  return out.setRGB(got[0], got[1], got[2]);
}

/**
 * GLSL: habAir(colour, dir, dist) returns the colour of a thing seen through
 * `dist` metres of air along the unit vector `dir` (from the eye, park frame).
 * It reads three's own cameraPosition, so it is for fragment shaders of
 * ShaderMaterial and three's own materials, not RawShaderMaterial.
 */
export const AIR_GLSL = /* glsl */ `
  uniform vec3 uAirSuns[3];
  uniform vec3 uAirLight;
  uniform vec3 uAirRayleigh;
  uniform float uAirMie;
  uniform vec3 uAirAmbient;
  // What one beam of sunlight scatters into the line of sight: the air shines only where the line runs inside
  // the beam, a slab through the spin axis as wide as the window the light came in by.
  vec3 habAirBeam(vec3 ext, vec3 dir, float dist, vec3 sun) {
    vec2 across = normalize(vec2(sun.y, -sun.x));
    float a = dot(cameraPosition.xy - vec2(0.0, ${FLOOR_R.toFixed(1)}), across);
    float b = dot(dir.xy, across);
    float t0 = 0.0;
    float t1 = dist;
    if (abs(b) > 1e-5) {
      float ta = (${(-BEAM_HALF_M).toFixed(1)} - a) / b;
      float tb = (${BEAM_HALF_M.toFixed(1)} - a) / b;
      t0 = max(min(ta, tb), 0.0);
      t1 = min(max(ta, tb), dist);
    } else if (abs(a) > ${BEAM_HALF_M.toFixed(1)}) {
      t1 = 0.0;
    }
    if (t1 <= t0) return vec3(0.0);
    float m = dot(dir, sun);
    // Rayleigh's phase, 3/(16 pi)(1 + cos^2); the haze's, Henyey-Greenstein with g = ${HAZE_G}.
    float ray = 0.0596831 * (1.0 + m * m);
    float haze = ${((1 - HAZE_G * HAZE_G) / (4 * Math.PI)).toFixed(7)} / pow(${(1 + HAZE_G * HAZE_G).toFixed(4)} - ${(2 * HAZE_G).toFixed(4)} * m, 1.5);
    return (uAirRayleigh * ray + uAirMie * haze) * (exp(-ext * t0) - exp(-ext * t1));
  }
  vec3 habAir(vec3 colour, vec3 dir, float dist) {
    vec3 ext = uAirRayleigh + uAirMie;
    vec3 through = exp(-ext * dist);
    vec3 beams = habAirBeam(ext, dir, dist, uAirSuns[0]) + habAirBeam(ext, dir, dist, uAirSuns[1]) + habAirBeam(ext, dir, dist, uAirSuns[2]);
    return colour * through + uAirLight * beams / ext + uAirAmbient * (1.0 - through);
  }
`;
