import { noise2, seeded, smoothstep } from './noise';
import { PARK, insideWater, terrainAt } from './park';

// What swims in the pond and on it. Koi cruise slowly a hand or two under the
// surface in loose groups, turning away from the shallows before they reach
// them; a few hang in the water by the slab bridge and in the plunge pool,
// heads into the current that runs from the fall out to the pond. A pair of
// mallards and a lone drake paddle about on top.
//
// Like the swallows (./life-flight) they are a small simulation stepped at a
// fixed rate from a seeded start: the same on every machine.

/** Koi: lengths (m), cruising speeds (m/s), how far under the surface they swim (m), and the shallowest water they enter (m). */
export const KOI = { shortest: 0.3, longest: 0.7, slow: 0.1, fast: 0.3, top: 0.1, bottom: 0.5, shallowest: 0.5 } as const;

/** Mallards: length (m), paddling speeds (m/s), and the shallowest water they paddle into (m): a metre or two off the bank. */
export const DUCK = { length: 0.58, slow: 0.16, fast: 0.4, shallowest: 0.22 } as const;

/** Steps a second of the pond's simulation. */
export const SCHOOL_RATE = 20;

/**
 * Places a few koi keep to, facing the way they hold (rad from +u towards +v):
 * just off the bridge on the pond side and in the plunge pool by its outflow,
 * where the water is deeper than half a metre (the neck under the bridge
 * itself is a hand deep). The current runs out of the pool towards −v, so
 * they face +v, into it.
 */
export const KOI_HAUNTS = [
  { u: 1.5, v: 105.4, face: Math.PI / 2 + 0.2 },
  { u: 5, v: 104.2, face: Math.PI / 2 - 0.15 },
  { u: -3, v: 104.6, face: Math.PI / 2 + 0.4 },
  { u: 4.2, v: 115.8, face: Math.PI / 2 },
  { u: 2.6, v: 117.6, face: Math.PI / 2 + 0.3 }
] as const;

/** The pond's depth on a grid of `step` metre squares: the water's depth over the bed (m), and below zero on land (minus a fifth of the distance to the water). */
export interface PondField {
  u0: number;
  v0: number;
  step: number;
  nu: number;
  nv: number;
  depth: Float32Array;
}

const POND_GRID = { u0: -60, u1: 48, v0: 50, v1: 132, step: 0.5 };

let pondCache: PondField | null = null;

export function pondField(): PondField {
  if (pondCache) return pondCache;
  const { u0, v0, step } = POND_GRID;
  const nu = Math.round((POND_GRID.u1 - u0) / step) + 1;
  const nv = Math.round((POND_GRID.v1 - v0) / step) + 1;
  const depth = new Float32Array(nu * nv);
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const u = u0 + i * step;
      const v = v0 + j * step;
      const wet = insideWater(u, v);
      depth[j * nu + i] = wet > 0 ? Math.max(0, PARK.waterH - terrainAt(u, v)) : wet * 0.2;
    }
  }
  pondCache = { u0, v0, step, nu, nv, depth };
  return pondCache;
}

/** The water's depth at (u, v) (m; below zero on land). */
export function depthAt(f: PondField, u: number, v: number) {
  const x = (u - f.u0) / f.step;
  const y = (v - f.v0) / f.step;
  if (x < 0 || y < 0 || x > f.nu - 1.001 || y > f.nv - 1.001) return -5;
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = x - i;
  const fy = y - j;
  const k = j * f.nu + i;
  const d = f.depth;
  const a = d[k] + (d[k + 1] - d[k]) * fx;
  const b = d[k + f.nu] + (d[k + f.nu + 1] - d[k + f.nu]) * fx;
  return a + (b - a) * fy;
}

export type SwimmerKind = 'koi' | 'duck';

export interface Swimmer {
  kind: SwimmerKind;
  u: number;
  v: number;
  /** How far under the surface (m); 0 for a duck. */
  depth: number;
  /** Radians from +u towards +v; never wrapped. */
  heading: number;
  speed: number;
  /** How fast the heading turns (rad/s). */
  turn: number;
  /** The tail's (or the feet's) beat: phase (rad) and how hard (0 to 1). */
  beat: number;
  sweep: number;
  /** Length (m). */
  size: number;
  seed: number;
  /** The loose group it keeps with, or −1. */
  group: number;
  /** A place it keeps to, or null to roam. */
  haunt: { u: number; v: number; face: number } | null;
  /** The depth of water under it (m). */
  bed: number;
  was: { u: number; v: number; depth: number; heading: number };
}

export interface School {
  fish: Swimmer[];
  time: number;
  field: PondField;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const turnTo = (from: number, to: number) => {
  const d = (to - from) % (2 * Math.PI);
  return d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d;
};

/** A place in water at least `deeper` metres deep, near (u, v) if possible. */
function findWater(f: PondField, rand: () => number, deeper: number, u: number, v: number, spread: number) {
  for (let tries = 0; tries < 400; tries++) {
    const pu = u + (rand() - 0.5) * 2 * spread;
    const pv = v + (rand() - 0.5) * 2 * spread;
    if (depthAt(f, pu, pv) > deeper) return [pu, pv];
  }
  return [PARK.pond.u, PARK.pond.v];
}

/**
 * The pond's life: `koi` koi (a few of them keeping to the haunts by the
 * bridge and in the plunge pool, the rest in loose groups of three to seven)
 * and `ducks` mallards (the first two a pair).
 */
export function makeSchool(koi: number, ducks: number, seed = 3, field = pondField()): School {
  const rand = seeded(seed);
  const fish: Swimmer[] = [];
  const haunts = Math.min(KOI_HAUNTS.length, Math.round(koi * 0.16));
  let group = 0;
  let inGroup = 0;
  let groupSize = 0;
  let centre: [number, number] = [PARK.pond.u, PARK.pond.v];
  for (let n = 0; n < koi + ducks; n++) {
    const isDuck = n >= koi;
    let haunt: Swimmer['haunt'] = null;
    let at: number[];
    let g = -1;
    if (isDuck) {
      at = findWater(field, rand, 0.6, n === koi + 1 ? fish[fish.length - 1].u : PARK.pond.u - 10 + 30 * rand(), n === koi + 1 ? fish[fish.length - 1].v : PARK.pond.v, n === koi + 1 ? 2 : 14);
    } else if (n < haunts) {
      const spot = KOI_HAUNTS[n];
      haunt = { u: spot.u, v: spot.v, face: spot.face };
      at = findWater(field, rand, KOI.shallowest + 0.2, spot.u, spot.v, 1.2);
    } else {
      if (inGroup >= groupSize) {
        group++;
        inGroup = 0;
        groupSize = 3 + Math.floor(rand() * 5);
        centre = findWater(field, rand, 1.1, PARK.pond.u, PARK.pond.v, 34) as [number, number];
      }
      inGroup++;
      g = group;
      at = findWater(field, rand, KOI.shallowest + 0.3, centre[0], centre[1], 4);
    }
    // Most koi are 40 to 60 cm; a few are small and a few are big old fish.
    const r = rand();
    const size = isDuck ? DUCK.length * (n === koi ? 0.94 : 1) : KOI.shortest + (KOI.longest - KOI.shortest) * (0.15 + 0.7 * r * r * (3 - 2 * r)) + (rand() - 0.5) * 0.1;
    const bed = depthAt(field, at[0], at[1]);
    const heading = haunt ? haunt.face : rand() * 2 * Math.PI;
    const depth = isDuck ? 0 : Math.min(KOI.top + rand() * 0.25, bed - 0.2);
    fish.push({
      kind: isDuck ? 'duck' : 'koi',
      u: at[0],
      v: at[1],
      depth,
      heading,
      speed: isDuck ? DUCK.slow : KOI.slow,
      turn: 0,
      beat: rand() * 6.283,
      sweep: 0.5,
      size: clamp(size, isDuck ? 0.5 : KOI.shortest, isDuck ? 0.62 : KOI.longest),
      seed: 50 + n * 23.1 + rand() * 9,
      group: isDuck ? (n < koi + 2 ? 1000 : -1) : g,
      haunt,
      bed,
      was: { u: at[0], v: at[1], depth, heading }
    });
  }
  return { fish, time: 0, field };
}

// Per-group sums for one step, reused.
const sums = new Map<number, { u: number; v: number; cx: number; cy: number; n: number }>();

/** One step of the pond, `dt` seconds. */
export function stepSchool(school: School, dt = 1 / SCHOOL_RATE) {
  const { fish, field } = school;
  const t = school.time;
  for (const s of sums.values()) s.n = s.u = s.v = s.cx = s.cy = 0;
  for (const f of fish) {
    if (f.group < 0) continue;
    let s = sums.get(f.group);
    if (!s) sums.set(f.group, (s = { u: 0, v: 0, cx: 0, cy: 0, n: 0 }));
    s.u += f.u;
    s.v += f.v;
    s.cx += Math.cos(f.heading);
    s.cy += Math.sin(f.heading);
    s.n++;
  }

  for (let i = 0; i < fish.length; i++) {
    const f = fish[i];
    const duck = f.kind === 'duck';
    const w = f.was;
    w.u = f.u;
    w.v = f.v;
    w.depth = f.depth;
    w.heading = f.heading;
    const s = f.seed;
    const shallowest = duck ? DUCK.shallowest : KOI.shallowest;
    const ch = Math.cos(f.heading);
    const sh = Math.sin(f.heading);

    // Its own idle wandering.
    let want = 0.32 * noise2(t * 0.11, s) + 0.22 * noise2(t * 0.43, s + 5.3);
    let cruise = duck ? DUCK.slow + (DUCK.fast - DUCK.slow) * (0.5 + 0.6 * noise2(t * 0.05, s + 2)) : KOI.slow + (KOI.fast - KOI.slow) * (0.5 + 0.7 * noise2(t * 0.07, s + 2));
    // Now and then a koi puts on a short spurt.
    if (!duck) cruise += 0.35 * smoothstep(0.42, 0.6, noise2(t * 0.31, s + 13));

    // Keeping with its group: the same way as the others, and not too far from them.
    if (f.group >= 0) {
      const g = sums.get(f.group);
      if (g && g.n > 1) {
        const n = g.n - 1;
        const gu = (g.u - f.u) / n;
        const gv = (g.v - f.v) / n;
        const align = Math.atan2(g.cy - sh, g.cx - ch);
        want += 0.35 * turnTo(f.heading, align);
        const far = Math.hypot(gu - f.u, gv - f.v);
        want += 0.6 * smoothstep(duck ? 1.5 : 2.5, duck ? 4 : 7, far) * turnTo(f.heading, Math.atan2(gv - f.v, gu - f.u));
      }
    }
    // Room: not into another's side.
    for (let k = 0; k < fish.length; k++) {
      if (k === i) continue;
      const o = fish[k];
      if (o.kind !== f.kind) continue;
      const du = o.u - f.u;
      const dv = o.v - f.v;
      const room = (f.size + o.size) * (duck ? 1.4 : 0.9);
      const d2 = du * du + dv * dv;
      if (d2 > room * room || du * ch + dv * sh < 0) continue;
      want -= ((-sh * du + ch * dv) >= 0 ? 1 : -1) * 0.9 * (1 - Math.sqrt(d2) / room);
    }
    // A haunt: back to it when it has drifted off, and there hang in the current facing upstream.
    let hanging = 0;
    if (f.haunt) {
      const du = f.haunt.u - f.u;
      const dv = f.haunt.v - f.v;
      const off = Math.hypot(du, dv);
      hanging = 1 - smoothstep(0.6, 1.8, off);
      const back = turnTo(f.heading, Math.atan2(dv, du));
      const face = turnTo(f.heading, f.haunt.face + 0.25 * noise2(t * 0.09, s + 1));
      want = want * 0.3 + (1.4 * back) * (1 - hanging) + 0.9 * face * hanging;
      cruise = cruise * (1 - hanging) * 0.7 + (0.04 + 0.03 * noise2(t * 0.2, s + 4)) * hanging;
    }

    // The shallows: feel ahead and to either side, turn towards the deeper side before the water gets too thin.
    const look = 0.6 + 5 * f.speed + f.size;
    const ahead = depthAt(field, f.u + ch * look, f.v + sh * look);
    const left = depthAt(field, f.u + Math.cos(f.heading + 0.7) * look, f.v + Math.sin(f.heading + 0.7) * look);
    const right = depthAt(field, f.u + Math.cos(f.heading - 0.7) * look, f.v + Math.sin(f.heading - 0.7) * look);
    const need = shallowest + 0.25;
    // A fish holding its haunt knows the water there: it lets the current, not the shallows, turn it.
    const thin = smoothstep(need + 0.3, need - 0.1, Math.min(ahead, (left + right) * 0.5 + 0.1)) * (1 - 0.85 * hanging);
    if (thin > 0) {
      const away = left >= right ? 1.3 : -1.3;
      want = want * (1 - thin) + away * thin;
      cruise *= 1 - 0.5 * thin;
    }

    want = clamp(want, -1.3, 1.3);
    f.turn += (want - f.turn) * Math.min(1, dt * 2.5);
    f.speed += (clamp(cruise, 0.03, 0.7) * (1 - 0.25 * Math.abs(f.turn)) - f.speed) * Math.min(1, dt * 1.2);

    // Move, but never into water shallower than it may go: turn on the spot instead. Hanging in the current,
    // a fish swims as fast as the water runs past it and stays where it is.
    const go = f.speed * (1 - 0.9 * hanging) * dt;
    const nu = f.u + Math.cos(f.heading) * go;
    const nv = f.v + Math.sin(f.heading) * go;
    const bed = depthAt(field, nu, nv);
    if (bed > shallowest + 0.02) {
      f.u = nu;
      f.v = nv;
      f.bed = bed;
    } else {
      f.speed *= 0.5;
      f.turn = (left >= right ? 1 : -1) * 1.2;
    }
    f.heading += f.turn * dt;

    // Up and down: anywhere from a hand to half a metre under, never close to the bed.
    if (!duck) {
      const aim = KOI.top + (KOI.bottom - KOI.top) * clamp(0.5 + 0.75 * noise2(t * 0.045, s + 9), 0, 1);
      const lowest = Math.max(KOI.top, Math.min(KOI.bottom, f.bed - 0.06 - f.size * 0.12));
      f.depth = clamp(f.depth + (Math.min(aim, lowest) - f.depth) * Math.min(1, dt * 0.35), KOI.top, lowest);
    }

    // A koi's tail beats faster the faster it swims and the shorter it is; it never quite stops.
    const hz = duck ? 1.6 + 3 * f.speed : 0.7 + (3.2 * f.speed) / f.size;
    f.beat += 2 * Math.PI * hz * dt;
    f.sweep = duck ? smoothstep(0.02, 0.3, f.speed) : 0.35 + 0.65 * smoothstep(0.02, 0.4, f.speed) + 0.25 * Math.min(1, Math.abs(f.turn));
  }
  school.time += dt;
}

/** Run the pond on until `time` (s). */
export function swimUntil(school: School, time: number, maxSteps = Infinity) {
  const dt = 1 / SCHOOL_RATE;
  let n = 0;
  while (school.time + dt <= time && n++ < maxSteps) stepSchool(school, dt);
}
