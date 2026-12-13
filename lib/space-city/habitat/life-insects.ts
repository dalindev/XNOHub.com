import { cellRandom, noise2, seeded, smoothstep } from './noise';
import { PARK, insideWater } from './park';

// Insects. Butterflies over the planting strip between the promenade and the
// lawn and along the lawn's edge, fluttering from flower to flower half a
// metre to two metres up, never quite straight; dragonflies patrolling the
// pond's margin, each its own few metres of shore, hovering and darting.
// Where they are is worked out from the time directly.

/** Butterflies: wingspan (m), how high over the ground they flutter (m), and wing beats a second. */
export const BUTTERFLY = { span: 0.05, low: 0.5, high: 2, beatHz: [6, 10] } as const;

/** Dragonflies: length and wingspan (m), wing beats a second, darting speed (m/s), and how high over the water they hover (m). */
export const DRAGONFLY = { length: 0.07, span: 0.095, beatHz: 30, dart: 6, low: 0.3, high: 1.2 } as const;

/** Wing patterns: cabbage white, brimstone, red admiral, peacock, common blue, painted lady; then the dragonflies' clear wings. */
export const BUTTERFLY_SPECIES = 6;
export const DRAGONFLY_CELL = 6;

export interface BugPose {
  u: number;
  v: number;
  h: number;
  /** Radians from +u towards +v. */
  heading: number;
  /** Nose up (rad). */
  climb: number;
  /** Wing stroke phase (rad), and how much the wings beat (0 held, 1 beating). */
  beat: number;
  flap: number;
}

export const newBugPose = (): BugPose => ({ u: 0, v: 0, h: 0, heading: 0, climb: 0, beat: 0, flap: 1 });

export interface Butterfly {
  u0: number;
  v0: number;
  /** How far it wanders along and across its patch (m). */
  au: number;
  av: number;
  /** Rates (rad/s) and phases of its wandering. */
  w: [number, number, number, number, number, number];
  p: [number, number, number, number, number, number];
  beatHz: number;
  species: number;
  seed: number;
}

/**
 * Where along the planting strip (u, m) the lavender is thickest: butterflies
 * gather on it, two or three to a patch, most near the middle where people
 * come in.
 */
const NECTAR = [-86, -55, -31, -14, 3, 21, 44, 78];

/** A few dozen butterflies: two in three over the planting strip, the rest along the edge of the lawn. */
export function makeButterflies(count: number, seed = 7): Butterfly[] {
  const rand = seeded(seed);
  const out: Butterfly[] = [];
  // The commonest are whites; then brimstones, blues and the rest.
  const weights = [0.32, 0.16, 0.13, 0.12, 0.15, 0.12];
  let onStrip = 0;
  for (let i = 0; i < count; i++) {
    const strip = i % 3 !== 2;
    let r = rand();
    let species = 0;
    while (species < weights.length - 1 && r > weights[species]) r -= weights[species++];
    const along = rand();
    out.push({
      u0: strip ? NECTAR[onStrip++ % NECTAR.length] + (along - 0.5) * 5 : -112 + 224 * ((i + along) / count),
      // The strip runs from v 6 to 13; the lawn's edge from 13 to 20.
      v0: strip ? 9.6 : 16.8,
      au: strip ? 1.5 + rand() * 2.5 : 3 + rand() * 5,
      av: strip ? 1.3 + rand() * 1.4 : 1.5 + rand() * 1.6,
      w: [0.2 + rand() * 0.15, 0.55 + rand() * 0.3, 0.17 + rand() * 0.2, 0.3 + rand() * 0.3, 0.9 + rand() * 0.5, 0.35 + rand() * 0.25],
      p: [rand() * 6.28, rand() * 6.28, rand() * 6.28, rand() * 6.28, rand() * 6.28, rand() * 6.28],
      beatHz: BUTTERFLY.beatHz[0] + rand() * (BUTTERFLY.beatHz[1] - BUTTERFLY.beatHz[0]),
      species,
      seed: 200 + i * 11.7
    });
  }
  return out;
}

/** Its place along its wanderings at `t`: a butterfly dawdles and hurries, never at an even pace. */
function butterflyPlace(b: Butterfly, t: number, out: { u: number; v: number }) {
  const { w, p } = b;
  // Time that runs slow and fast: its rate swings between a fifth and nearly twice the clock's.
  const tau = t - (0.8 * Math.sin(w[5] * t + p[5])) / w[5];
  out.u = b.u0 + b.au * (Math.sin(w[0] * tau + p[0]) + 0.4 * Math.sin(w[1] * tau + p[1])) / 1.4;
  out.v = b.v0 + b.av * Math.sin(w[2] * tau + p[2]);
  return tau;
}

const at0 = { u: 0, v: 0 };
const at1 = { u: 0, v: 0 };

/**
 * Butterfly `b` at time `t` (s), over ground `ground(u, v)` (m above the
 * valley floor): 0.5 to 2 m up, bobbing with each beat, with now and then a
 * moment's glide on open wings.
 */
export function butterflyAt(b: Butterfly, t: number, ground: (u: number, v: number) => number, out: BugPose): BugPose {
  const { w, p } = b;
  const tau = butterflyPlace(b, t, at0);
  butterflyPlace(b, t + 0.08, at1);
  out.u = at0.u;
  out.v = at0.v;
  // Up and down between flowers; every stroke lifts it and it sinks between.
  const rise = (0.5 + 0.5 * Math.sin(w[3] * tau + p[3])) * (0.62 + 0.38 * Math.sin(w[4] * t * 0.5 + p[4]));
  out.beat = 2 * Math.PI * b.beatHz * t;
  const glide = smoothstep(0.55, 0.8, Math.sin(t * 0.9 + p[4] * 3));
  out.flap = 1 - glide;
  const bob = 0.045 * Math.sin(out.beat - 1) * out.flap + 0.05 * noise2(t * 2.3, b.seed);
  out.h = ground(at0.u, at0.v) + BUTTERFLY.low + 0.08 + (BUTTERFLY.high - BUTTERFLY.low - 0.28) * rise + bob;
  // It faces the way it is going, give or take a jink.
  out.heading = Math.atan2(at1.v - at0.v, at1.u - at0.u) + 0.35 * noise2(t * 1.9, b.seed + 3);
  out.climb = 0.25 + 0.2 * Math.sin(out.beat);
  return out;
}

export interface Shore {
  /** Points round the pond's edge, a little in from the water's edge (m), with the way in over the water at each, and the distance round to each. */
  u: Float32Array;
  v: Float32Array;
  inU: Float32Array;
  inV: Float32Array;
  along: Float32Array;
  /** Whether a dragonfly may patrol there: not by the bridge or the neck into the plunge pool. */
  open: Uint8Array;
  length: number;
}

let shoreCache: Shore | null = null;

/** The pond's shore, as 180 points round it: where each ray from the pond's middle first leaves the water. */
export function pondShore(): Shore {
  if (shoreCache) return shoreCache;
  const N = 180;
  const { pond, bridge } = PARK;
  const u = new Float32Array(N);
  const v = new Float32Array(N);
  const inU = new Float32Array(N);
  const inV = new Float32Array(N);
  const along = new Float32Array(N);
  const open = new Uint8Array(N);
  let total = 0;
  for (let k = 0; k < N; k++) {
    const a = (k / N) * 2 * Math.PI;
    const du = Math.cos(a);
    const dv = Math.sin(a);
    let r = 2;
    while (r < 90 && insideWater(pond.u + du * r, pond.v + dv * r) > 0) r += 0.5;
    let lo = r - 0.5;
    let hi = r;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      if (insideWater(pond.u + du * mid, pond.v + dv * mid) > 0) lo = mid;
      else hi = mid;
    }
    u[k] = pond.u + du * lo;
    v[k] = pond.v + dv * lo;
    // In over the water: down the slope of insideWater.
    const e = 0.5;
    const gu = insideWater(u[k] + e, v[k]) - insideWater(u[k] - e, v[k]);
    const gv = insideWater(u[k], v[k] + e) - insideWater(u[k], v[k] - e);
    const g = Math.hypot(gu, gv) || 1;
    inU[k] = gu / g;
    inV[k] = gv / g;
    // Not where the ray ran on through the neck into the plunge pool, nor within 7 m of the bridge.
    const nearBridge = Math.abs(v[k] - bridge.v) < 7 + bridge.halfWidth && u[k] > bridge.u0 - 7 && u[k] < bridge.u1 + 7;
    open[k] = lo < pond.a * 1.2 && !nearBridge ? 1 : 0;
    if (k > 0) total += Math.hypot(u[k] - u[k - 1], v[k] - v[k - 1]);
    along[k] = total;
  }
  total += Math.hypot(u[0] - u[N - 1], v[0] - v[N - 1]);
  shoreCache = { u, v, inU, inV, along, open, length: total };
  return shoreCache;
}

/** The shore point `s` metres round from the first (wrapping), and the way in over the water there. */
function shorePoint(sh: Shore, s: number, out: { u: number; v: number; inU: number; inV: number }) {
  const L = sh.length;
  s = ((s % L) + L) % L;
  const n = sh.u.length;
  let k = 0;
  while (k + 1 < n && sh.along[k + 1] <= s) k++;
  const k1 = (k + 1) % n;
  const seg = (k1 === 0 ? L : sh.along[k1]) - sh.along[k];
  const f = seg > 0 ? (s - sh.along[k]) / seg : 0;
  out.u = sh.u[k] + (sh.u[k1] - sh.u[k]) * f;
  out.v = sh.v[k] + (sh.v[k1] - sh.v[k]) * f;
  out.inU = sh.inU[k] + (sh.inU[k1] - sh.inU[k]) * f;
  out.inV = sh.inV[k] + (sh.inV[k1] - sh.inV[k]) * f;
  return out;
}

export interface Dragonfly {
  /** The middle of its beat, metres round the shore, and how far either way it ranges. */
  centre: number;
  half: number;
  /** Seconds for one hover and dart. */
  cycle: number;
  seed: number;
  /** Body colour: 0 blue, 1 red, 2 green. */
  species: number;
}

/** A dozen dragonflies, each with its own stretch of the open shore. */
export function makeDragonflies(count: number, seed = 11, shore = pondShore()): Dragonfly[] {
  const rand = seeded(seed);
  const out: Dragonfly[] = [];
  const n = shore.u.length;
  for (let i = 0; i < count; i++) {
    // Spread round the shore, on open stretches only.
    let k = Math.floor(((i + 0.5 * rand()) / count) * n);
    for (let tries = 0; tries < n && !(shore.open[k] && shore.open[(k + 4) % n] && shore.open[(k + n - 4) % n]); tries++) k = (k + 1) % n;
    out.push({ centre: shore.along[k], half: 3 + rand() * 3.5, cycle: 2.3 + rand() * 1.4, seed: 400 + i * 17.9, species: Math.floor(rand() * 3) });
  }
  return out;
}

const wa = { u: 0, v: 0, inU: 0, inV: 0 };
const wb = { u: 0, v: 0, inU: 0, inV: 0 };
const wp = { u: 0, v: 0, inU: 0, inV: 0 };
const wh = [0, 0, 0];

/** Waypoint `k` of dragonfly `d`: a point over the water near its stretch of shore, and how high over the water. */
function waypoint(d: Dragonfly, shore: Shore, k: number, out: { u: number; v: number; inU: number; inV: number }, h: number[], slot: number) {
  const r = (x: number) => cellRandom(k, Math.floor(d.seed) + x, 7);
  shorePoint(shore, d.centre + d.half * (2 * r(0) - 1), out);
  const off = 1.2 + 2.3 * r(1);
  out.u += out.inU * off;
  out.v += out.inV * off;
  h[slot] = PARK.waterH + DRAGONFLY.low + (DRAGONFLY.high - DRAGONFLY.low) * r(2);
}

const smoother = (x: number) => x * x * x * (x * (x * 6 - 15) + 10);

/**
 * Dragonfly `d` at time `t` (s): hovering at one point over the water for a
 * second or two, then darting to the next along its beat at 6 m/s or more,
 * turning on the spot before it goes.
 */
export function dragonflyAt(d: Dragonfly, t: number, out: BugPose, shore = pondShore()): BugPose {
  const k = Math.floor(t / d.cycle);
  const into = t - k * d.cycle;
  waypoint(d, shore, k, wa, wh, 0);
  waypoint(d, shore, k + 1, wb, wh, 1);
  const dist = Math.hypot(wb.u - wa.u, wb.v - wa.v);
  const dart = Math.min(0.55 * d.cycle, Math.max(0.25, dist / DRAGONFLY.dart));
  const x = smoother(Math.max(0, (into - (d.cycle - dart)) / dart));
  out.u = wa.u + (wb.u - wa.u) * x;
  out.v = wa.v + (wb.v - wa.v) * x;
  out.h = wh[0] + (wh[1] - wh[0]) * x;
  // Hovering, it holds its place to a centimetre or two.
  const still = 1 - x;
  out.u += 0.025 * noise2(t * 2.1, d.seed) * still;
  out.v += 0.025 * noise2(t * 2.1, d.seed + 5) * still;
  out.h += 0.03 * noise2(t * 1.7, d.seed + 9) * still;
  // It hovers facing the way it came, and turns to face the next point a moment before it goes.
  waypoint(d, shore, k - 1, wp, wh, 2);
  const facing = Math.atan2(wb.v - wa.v, wb.u - wa.u);
  const before = Math.atan2(wa.v - wp.v, wa.u - wp.u);
  const turnAt = smoothstep(d.cycle - dart - 0.35, d.cycle - dart - 0.1, into);
  out.heading = before + turnAt * ((((facing - before) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI);
  out.climb = 0.05 + 0.1 * still;
  out.beat = 2 * Math.PI * DRAGONFLY.beatHz * t + d.seed;
  out.flap = 1;
  return out;
}
