import { FLOOR_R, SPIN_RAD_S } from './frame';
import { seeded, smoothstep } from './noise';
import { PARK, insideWater, terrainAt } from './park';

// The water's plan, as numbers: the path of the fall, the line of the stream,
// and a map of the pond for its shader (how far each point is from the shore,
// how sheltered from the wind, whether the bank beside it is rock). No
// three.js, so it is tested as numbers; ./water draws it.
//
// Unrolled metres throughout (see ./frame): u spinward along the ground,
// v along the cylinder, h above the hull floor.

/** A place, unrolled (m). */
export interface Place {
  u: number;
  v: number;
  h: number;
}

/** A velocity in the same axes (m/s). */
export interface Motion {
  du: number;
  dv: number;
  dh: number;
}

export type FallState = Place & Motion;

/** The pond's bed (./park's shape): it falls from the shore to this depth (m), this far in (m). */
export const BED = { depthM: 1.56, reachM: 9 } as const;

/** Depth of the pond `wetM` metres in from its edge, as insideWater() measures it (m). */
export const bedDepth = (wetM: number) => BED.depthM * smoothstep(0, BED.reachM, wetM);

export const FALL = {
  /** Where the stream leaves the rock, and the pool it lands in. */
  lip: PARK.stream.lip,
  poolH: PARK.waterH,
  /** The drop from the lip to the pool's surface (m): 15. */
  dropM: PARK.stream.lip.h - PARK.waterH,
  /** Half the width of the water at the lip (m): the stream's channel. */
  halfWidthM: PARK.stream.halfWidth,
  /** The water's depth over the lip (m). */
  depthM: 0.07,
  /**
   * How the middle of the fall leaves the lip: 2.5 m/s straight out from the
   * cliff (towards −v), and down with the bed's one-in-six slope. The stream
   * is 7 cm deep and steep, so it runs fast and clears the rock face.
   */
  launch: { du: 0, dv: -2.5, dh: -0.4 },
  /** The slowest and fastest water over the lip (m/s): the back of the fall and its front. */
  slowMs: 2.05,
  fastMs: 3.0,
  /** The fall widens as it drops: water at the lip's edge leaves with this much sideways speed (m/s). */
  spreadMs: 0.26
} as const;

/**
 * Where water is, and how it moves, `t` seconds after leaving `from` with
 * velocity `launch`. Seen from outside the cylinder it has no weight at all:
 * it flies in a straight line with the speed the turning hull gave it, while
 * the hull turns on under it. Bringing that line back into the park's turning
 * frame gives the fall (the hull's floor comes up to meet the water at 0.99 g)
 * and the drift against the spin, both exactly.
 */
export function fallPath(t: number, from: Place = FALL.lip, launch: Motion = FALL.launch, out: FallState = { u: 0, v: 0, h: 0, du: 0, dv: 0, dh: 0 }) {
  // In the plane across the axis, fixed in space: x along the ground at the lip, y the distance below the axis.
  const r0 = FLOOR_R - from.h;
  const vx = (SPIN_RAD_S + launch.du / FLOOR_R) * r0;
  const vy = -launch.dh;
  const x = vx * t;
  const y = r0 + vy * t;
  const r = Math.hypot(x, y);
  // The hull has turned by spin × t meanwhile.
  out.u = from.u + (Math.atan2(x, y) - SPIN_RAD_S * t) * FLOOR_R;
  out.v = from.v + launch.dv * t;
  out.h = FLOOR_R - r;
  out.du = ((vx * y - x * vy) / (r * r) - SPIN_RAD_S) * FLOOR_R;
  out.dv = launch.dv;
  out.dh = -(x * vx + y * vy) / r;
  return out;
}

const probe: FallState = { u: 0, v: 0, h: 0, du: 0, dv: 0, dh: 0 };

/** Seconds for water leaving `from` with `launch` to come down to height `h` (m above the hull floor). */
export function fallTime(h: number = FALL.poolH, from: Place = FALL.lip, launch: Motion = FALL.launch) {
  // Water thrown upwards rises first: start the search past the top of its arc.
  let lo = Math.max(0, launch.dh / 9.5);
  let hi = lo + 0.5;
  while (fallPath(hi, from, launch, probe).h > h && hi < 60) hi *= 2;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (fallPath(mid, from, launch, probe).h > h) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * One thread of the fall: where it leaves the lip and how. `across` runs −1
 * to 1 over the lip's width, `speed` is its speed out from the cliff (m/s).
 * Water at the sides leaves a little outwards (`spread` m/s at the very
 * edge), so the fall widens on its way down.
 */
export function fallThread(across: number, speed: number, from: Place = { u: 0, v: 0, h: 0 }, launch: Motion = { du: 0, dv: 0, dh: 0 }, spread: number = FALL.spreadMs) {
  const { lip } = FALL;
  from.u = lip.u + across * FALL.halfWidthM;
  from.v = lip.v;
  from.h = lip.h + FALL.depthM;
  launch.du = across * spread;
  launch.dv = -speed;
  launch.dh = (FALL.launch.dh / -FALL.launch.dv) * speed;
  return { from, launch };
}

/**
 * One layer of the falling water as it is drawn. Real falling water is not
 * one sheet: the fast water at the top of the stream overshoots the slow
 * water from its bed, so the fall leaves the lip as a curtain a hand thick
 * that has opened to a metre and a half by the pool, and it comes apart on
 * the way into ropes, veils and drops.
 */
export interface FallSheet {
  /** Where across the lip it runs, as fractions of the lip's half-width (−1 to 1, a little past at the sides). */
  from: number;
  to: number;
  /** Its speed out over the lip (m/s), between FALL.slowMs and FALL.fastMs. */
  speed: number;
  /** The sideways speed of its outer edge (m/s): how much it widens. */
  spread: number;
  /** How solid it is where it is whole, 0 to 1. */
  density: number;
  /** How far down the fall (0 the lip, 1 the pool) it starts to come apart. */
  breakAt: number;
  /** 0 a sheet, 1 a rope, 2 a veil. */
  kind: 0 | 1 | 2;
  /** Its own random number, for its pattern. */
  seed: number;
}

/**
 * The fall's layers, back to front (the order they are drawn in, seen from
 * the pond): the slow back curtain, the main sheet, `ropes` jets that hold
 * together longest, and the fast front veil.
 */
export function fallSheets(ropes = 6): FallSheet[] {
  const random = seeded(0x5eed1);
  const sheets: FallSheet[] = [
    { from: -1.06, to: 1.06, speed: FALL.slowMs, spread: 0.42, density: 0.4, breakAt: 0.18, kind: 2, seed: random() },
    { from: -1, to: 1, speed: 2.4, spread: FALL.spreadMs, density: 0.97, breakAt: 0.42, kind: 0, seed: random() }
  ];
  for (let i = 0; i < ropes; i++) {
    const middle = -0.86 + (1.72 * (i + 0.25 + 0.5 * random())) / Math.max(ropes, 1);
    const half = 0.045 + 0.055 * random();
    sheets.push({ from: middle - half, to: middle + half, speed: 2.45 + 0.5 * random(), spread: FALL.spreadMs, density: 1, breakAt: 0.45 + 0.3 * random(), kind: 1, seed: random() });
  }
  sheets.push({ from: -0.92, to: 0.92, speed: FALL.fastMs, spread: 0.36, density: 0.36, breakAt: 0.12, kind: 2, seed: random() });
  return sheets;
}

/** How far below the pool's surface the falling water is drawn (m), so it meets the water without a seam. */
export const FALL_SINK_M = 0.35;

/**
 * Where the falling water strikes the pool: the middle of the patch every
 * layer's edges land in, and its half-sizes along u and v (m).
 */
export function fallFoot(sheets: readonly FallSheet[] = fallSheets()) {
  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  const at: FallState = { u: 0, v: 0, h: 0, du: 0, dv: 0, dh: 0 };
  for (const s of sheets) {
    for (const across of [s.from, s.to]) {
      const { from, launch } = fallThread(across, s.speed, undefined, undefined, s.spread);
      fallPath(fallTime(FALL.poolH, from, launch), from, launch, at);
      u0 = Math.min(u0, at.u);
      u1 = Math.max(u1, at.u);
      v0 = Math.min(v0, at.v);
      v1 = Math.max(v1, at.v);
    }
  }
  return { u: (u0 + u1) / 2, v: (v0 + v1) / 2, halfU: (u1 - u0) / 2, halfV: (v1 - v0) / 2 };
}

const FOOT = fallFoot();

/**
 * How wet the fall's spray keeps a place, 0 (dry) to 1 (streaming): all of
 * it at the foot of the fall, the rock face beside the falling water a
 * little, nothing past about 9 m. For anything that wants to darken and
 * gloss what the spray reaches.
 */
export function sprayAt(u: number, v: number, h: number) {
  const { lip, poolH, dropM } = FALL;
  // The nearest point of the fall's middle line, taken as straight from the lip to the foot.
  const su = FOOT.u - lip.u;
  const sv = FOOT.v - lip.v;
  const sh = poolH - lip.h;
  const k = Math.max(0, Math.min(1, ((u - lip.u) * su + (v - lip.v) * sv + (h - lip.h) * sh) / (su * su + sv * sv + sh * sh)));
  const off = Math.hypot(u - (lip.u + su * k), v - (lip.v + sv * k), h - (lip.h + sh * k));
  // The spray is thickest where the water lands, and is thrown furthest there.
  const low = 1 - Math.max(0, Math.min(1, (h - poolH) / dropM));
  const reach = 2 + 7 * low * low;
  return (1 - smoothstep(0.4 * reach, reach, off)) * (0.35 + 0.65 * low);
}

/** The stream's depth at `t` of the way from its spring to the lip (m): a film at the spring, 9 cm in its run, 7 cm over the lip. */
export function streamDepth(t: number) {
  return 0.025 + 0.065 * smoothstep(0, 0.08, t) - (0.09 - FALL.depthM) * smoothstep(0.9, 1, t);
}

/** How fast the stream runs at `t` (m/s): it gathers speed down its one-in-six bed to leave the lip at the fall's 2.5 m/s. */
export function streamSpeed(t: number) {
  return 0.5 + 1.2 * smoothstep(0, 0.15, t) + (-FALL.launch.dv - 1.7) * smoothstep(0.55, 1, t);
}

/** Where the middle of the fall meets the pool, and after how long (s). */
export function fallLanding() {
  const { from, launch } = fallThread(0, -FALL.launch.dv);
  const t = fallTime(FALL.poolH, from, launch);
  const at = fallPath(t, from, launch);
  return { u: at.u, v: at.v, t, speed: Math.hypot(at.du, at.dv, at.dh) };
}

const STREAM_SPAN = (() => {
  const { spring, lip } = PARK.stream;
  const su = lip.u - spring.u;
  const sv = lip.v - spring.v;
  const len = Math.hypot(su, sv);
  return { su, sv, len, acrossU: -sv / len, acrossV: su / len };
})();

/** The stream's straight length from spring to lip (m), and the unit vector across it (to the left of its flow, seen from above with v up). */
export const STREAM = { lengthM: STREAM_SPAN.len, acrossU: STREAM_SPAN.acrossU, acrossV: STREAM_SPAN.acrossV, halfWidthM: PARK.stream.halfWidth } as const;

/**
 * The middle of the stream's channel `t` of the way from its spring (0) to
 * the lip (1), with the bed's height: the same wandering line ./park cuts
 * into the rock (a test holds the two together). Beyond the ends it runs on straight.
 */
export function streamPoint(t: number, out: Place = { u: 0, v: 0, h: 0 }) {
  const { spring, lip } = PARK.stream;
  const k = Math.max(0, Math.min(1, t));
  const sway = Math.sin(k * Math.PI * 2.5) * 1.1 * Math.sin(k * Math.PI);
  out.u = spring.u + STREAM_SPAN.su * t + STREAM_SPAN.acrossU * sway;
  out.v = spring.v + STREAM_SPAN.sv * t + STREAM_SPAN.acrossV * sway;
  out.h = spring.h + (lip.h - spring.h) * k;
  return out;
}

/** The pond's map: a grid of squares `cell` metres across whose first square has its corner at (u0, v0). */
export const WATER_MAP = { u0: -68, v0: 46, cell: 0.25, nu: 496, nv: 340 } as const;
/** The sheltering and the banks change slowly: they are worked out on squares this many times larger. */
const COARSE = 8;
/** How far upwind open water is looked for (m), and the fetch at which the wind has raised all the ripple it will (m). */
const FETCH_REACH_M = 48;
const FETCH_FULL_M = 24;

export interface WaterMap {
  nu: number;
  nv: number;
  /**
   * Four numbers a square, at its middle:
   *   [0] metres inside the water's edge as insideWater() gives them (negative on land): the bed's depth follows from this;
   *   [1] how open to the wind, 0 in the lee of the upwind bank to 1 after 24 m of open water;
   *   [2] how much the bank beside it is rock, 0 (lawn running into the water) to 1 (a rock wall);
   *   [3] metres from the water's edge, true to a few per cent (negative on land).
   */
  data: Float32Array;
  wind: readonly [number, number];
}

let cached: WaterMap | null = null;

/** The pond's map for a wind blowing along (u, v). Made once and kept: the plan does not change. */
export function waterMap(wind: readonly [number, number] = [1.6, 0.7]): WaterMap {
  if (cached && cached.wind[0] === wind[0] && cached.wind[1] === wind[1]) return cached;
  const { u0, v0, cell, nu, nv } = WATER_MAP;
  const data = new Float32Array(nu * nv * 4);
  const wet = new Float32Array(nu * nv);
  for (let j = 0; j < nv; j++) {
    const v = v0 + (j + 0.5) * cell;
    for (let i = 0; i < nu; i++) wet[j * nu + i] = insideWater(u0 + (i + 0.5) * cell, v);
  }

  // The slow fields, at the corners of the coarse squares.
  const cu = Math.ceil(nu / COARSE) + 1;
  const cv = Math.ceil(nv / COARSE) + 1;
  const open = new Float32Array(cu * cv);
  const rock = new Float32Array(cu * cv);
  const speed = Math.hypot(wind[0], wind[1]) || 1;
  const bearing = Math.atan2(wind[1], wind[0]);
  const STEP = 1.5;
  for (let j = 0; j < cv; j++) {
    for (let i = 0; i < cu; i++) {
      const u = u0 + i * COARSE * cell;
      const v = v0 + j * COARSE * cell;
      const here = insideWater(u, v);
      if (here < -12) continue;
      // Open water upwind, over a fan of three bearings: the wind is never quite steady.
      let fetch = 0;
      for (const off of [-0.3, 0, 0.3]) {
        const du = Math.cos(bearing + off);
        const dv = Math.sin(bearing + off);
        for (let s = STEP / 2; s < FETCH_REACH_M; s += STEP) if (insideWater(u - du * s, v - dv * s) > 0) fetch += STEP / 3;
      }
      open[j * cu + i] = smoothstep(1.5, FETCH_FULL_M, fetch) * Math.min(1, speed / 1.2);
      if (Math.abs(here) > 6) continue;
      // The bank: how high the land stands 1.2 m back from the water's edge.
      const E = 0.3;
      const gu = insideWater(u + E, v) - insideWater(u - E, v);
      const gv = insideWater(u, v + E) - insideWater(u, v - E);
      const g = Math.hypot(gu, gv) || 1;
      const back = here + 1.2;
      const rise = terrainAt(u - (gu / g) * back, v - (gv / g) * back) - PARK.waterH;
      rock[j * cu + i] = smoothstep(0.35, 1.6, rise);
    }
  }

  const at = (i: number, j: number) => wet[Math.max(0, Math.min(nv - 1, j)) * nu + Math.max(0, Math.min(nu - 1, i))];
  for (let j = 0; j < nv; j++) {
    const fj = (j + 0.5) / COARSE;
    const j0 = Math.min(cv - 2, Math.floor(fj));
    const tj = fj - j0;
    for (let i = 0; i < nu; i++) {
      const fi = (i + 0.5) / COARSE;
      const i0 = Math.min(cu - 2, Math.floor(fi));
      const ti = fi - i0;
      const c = j0 * cu + i0;
      const mix = (f: Float32Array) => (f[c] * (1 - ti) + f[c + 1] * ti) * (1 - tj) + (f[c + cu] * (1 - ti) + f[c + cu + 1] * ti) * tj;
      const k = (j * nu + i) * 4;
      const w = wet[j * nu + i];
      // insideWater() is measured along a line from the pond's middle: divided by its slope it is metres from the edge.
      const slope = Math.hypot(at(i + 1, j) - at(i - 1, j), at(i, j + 1) - at(i, j - 1)) / (2 * cell);
      data[k] = Math.max(-6, w);
      data[k + 1] = mix(open);
      data[k + 2] = mix(rock);
      data[k + 3] = Math.max(-6, w / Math.max(slope, 0.4));
    }
  }
  cached = { nu, nv, data, wind: [wind[0], wind[1]] };
  return cached;
}
