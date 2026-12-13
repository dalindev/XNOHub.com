// Repeatable noise for shaping ground and rock: the same numbers on every
// machine and every load, so the park is the same park for everyone and the
// tests can walk it. Gradient noise (Perlin's, with his smoother fade) from an
// integer hash; no tables, nothing random at run time.

function hash3(x: number, y: number, z: number, seed: number) {
  let h = (Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(z, 0x9e3779b1) ^ Math.imul(seed, 0x85ebca6b)) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}

/** A repeatable number from 0 up to (not including) 1 for a whole-number cell. */
export const cellRandom = (x: number, y: number, seed = 0) => hash3(x, y, 0, seed) / 4294967296;

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// Twelve edge directions of a cube (the classic set), four repeated: a dot product with one is two adds.
function grad3(h: number, x: number, y: number, z: number) {
  const k = h & 15;
  const a = k < 8 ? x : y;
  const b = k < 4 ? y : k === 12 || k === 14 ? x : z;
  return ((k & 1) === 0 ? a : -a) + ((k & 2) === 0 ? b : -b);
}

/** Smooth noise in 3D, about −1 to 1, with features one unit across. */
export function noise3(x: number, y: number, z: number, seed = 0) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;
  const u = fade(xf);
  const v = fade(yf);
  const w = fade(zf);
  const g = (i: number, j: number, k: number) => grad3(hash3(xi + i, yi + j, zi + k, seed), xf - i, yf - j, zf - k);
  return lerp(
    lerp(lerp(g(0, 0, 0), g(1, 0, 0), u), lerp(g(0, 1, 0), g(1, 1, 0), u), v),
    lerp(lerp(g(0, 0, 1), g(1, 0, 1), u), lerp(g(0, 1, 1), g(1, 1, 1), u), v),
    w
  );
}

// Eight directions round the compass, all the same length (√2, so the result spans about −1 to 1).
const G2 = [1, 1, -1, 1, 1, -1, -1, -1, Math.SQRT2, 0, -Math.SQRT2, 0, 0, Math.SQRT2, 0, -Math.SQRT2];

/** Smooth noise in 2D, about −1 to 1. */
export function noise2(x: number, y: number, seed = 0) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = fade(xf);
  const v = fade(yf);
  const g = (i: number, j: number) => {
    const k = (hash3(xi + i, yi + j, 0, seed) & 7) * 2;
    return G2[k] * (xf - i) + G2[k + 1] * (yf - j);
  };
  return lerp(lerp(g(0, 0), g(1, 0), u), lerp(g(0, 1), g(1, 1), u), v);
}

/** Layers of noise, each twice as fine and `gain` as strong: about −1 to 1. */
export function fbm2(x: number, y: number, octaves: number, seed = 0, gain = 0.5) {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += noise2(x, y, seed + o * 131) * amp;
    norm += amp;
    amp *= gain;
    x *= 2.03;
    y *= 2.03;
  }
  return sum / norm;
}

export function fbm3(x: number, y: number, z: number, octaves: number, seed = 0, gain = 0.5) {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += noise3(x, y, z, seed + o * 131) * amp;
    norm += amp;
    amp *= gain;
    x *= 2.03;
    y *= 2.03;
    z *= 2.03;
  }
  return sum / norm;
}

/** Sharp-crested noise, 0 to 1: ridges where plain noise crosses zero. Good for rock. */
export function ridged2(x: number, y: number, octaves: number, seed = 0) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const r = 1 - Math.abs(noise2(x, y, seed + o * 57));
    sum += r * r * amp;
    norm += amp;
    amp *= 0.5;
    x *= 2.11;
    y *= 2.11;
  }
  return sum / norm;
}

/** 0 below `a`, 1 above `b`, smooth between. */
export function smoothstep(a: number, b: number, x: number) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** A seeded stream of numbers from 0 up to 1 (mulberry32), for scattering things the same way every time. */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
