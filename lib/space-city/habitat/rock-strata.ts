import { seeded, smoothstep } from './noise';

// What the park's rock is made of: a pile of sandstone beds, cut by two sets
// of upright joints into blocks. The plan (./park) raises the massif in
// benches 2.6 m high; here each bench is one cycle of deposition: a soft bed
// half a metre thick that weathers back into the ledge, then one to three
// hard beds that stand as the riser. The mesh (./rock-field) sets the soft
// beds back and opens the joints; the shader (./rock-material) draws the
// partings and the cracks in the same places, so everything here is worked
// out the same way in TypeScript and in GLSL: whole-number hashes only.
//
// Heights are "rock heights": metres above the lawn the rock stands on.

/** The height of one bench of the massif (m): the step the plan cuts the rock in (massifAt in ./park). */
export const BENCH_M = 2.6;
/** The part of a bench that is ledge: it rises this far (m) before the riser starts. */
export const LEDGE_RISE_M = 0.57;
/** The rock heights the beds cover (m): from under the lawn to above the summit. */
export const STRATA_MIN_M = -4;
export const STRATA_MAX_M = 32;

export interface Bed {
  /** Bottom and top (m of rock height). */
  z0: number;
  z1: number;
  /** 0 (crumbling shale, weathers back) to 1 (massive sandstone, stands proud). */
  hard: number;
  /** 0 to 1: where on the rock's range of colours this bed sits. */
  tint: number;
  /** Beds of one group break along the same joints: the hard beds of one riser share theirs. */
  group: number;
  index: number;
}

function layBeds(): Bed[] {
  const rnd = seeded(7719);
  const beds: Bed[] = [];
  const add = (z1: number, hard: number, group: number) => {
    const z0 = beds.length ? beds[beds.length - 1].z1 : STRATA_MIN_M;
    beds.push({ z0, z1, hard, tint: rnd(), group, index: beds.length });
  };
  const first = Math.ceil(STRATA_MIN_M / BENCH_M);
  const last = Math.floor(STRATA_MAX_M / BENCH_M) - 1;
  for (let k = first; k <= last; k++) {
    const z = k * BENCH_M;
    const group = (k - first) * 2;
    // The ledge-former: from just under the bench's level to the riser's foot.
    const foot = z + LEDGE_RISE_M - 0.1 + 0.08 * (rnd() - 0.5);
    add(foot, 0.12 + 0.2 * rnd(), group);
    // The riser: its cap ends a hand's width under the next bench.
    const cap = z + BENCH_M - 0.14;
    const kind = rnd();
    if (kind < 0.26) {
      add(cap, 0.8 + 0.2 * rnd(), group + 1);
    } else if (kind < 0.62) {
      add(foot + (cap - foot) * (0.34 + 0.32 * rnd()), 0.72 + 0.28 * rnd(), group + 1);
      add(cap, 0.76 + 0.24 * rnd(), group + 1);
    } else {
      // Two hard beds with a parting of shale between them, a foot or so thick.
      const mid = foot + (cap - foot) * (0.36 + 0.26 * rnd());
      const parting = 0.24 + 0.14 * rnd();
      add(mid - parting / 2, 0.74 + 0.26 * rnd(), group + 1);
      add(mid + parting / 2, 0.08 + 0.2 * rnd(), group + 1);
      add(cap, 0.78 + 0.22 * rnd(), group + 1);
    }
  }
  add(STRATA_MAX_M, 0.9, (last - first + 1) * 2);
  return beds;
}

/** The beds, bottom to top. */
export const BEDS: readonly Bed[] = layBeds();

/** The bed at each 2 cm of rock height, for looking one up without a search. */
const LOOKUP_STEP_M = 0.02;
const LOOKUP = (() => {
  const n = Math.ceil((STRATA_MAX_M - STRATA_MIN_M) / LOOKUP_STEP_M);
  const at = new Uint8Array(n);
  let k = 0;
  for (let i = 0; i < n; i++) {
    const z = STRATA_MIN_M + (i + 0.5) * LOOKUP_STEP_M;
    while (k < BEDS.length - 1 && z >= BEDS[k].z1) k++;
    at[i] = k;
  }
  return at;
})();

/** The bed at rock height `z` (m). */
export function bedAt(z: number): Bed {
  const i = Math.floor((z - STRATA_MIN_M) / LOOKUP_STEP_M);
  let k = LOOKUP[Math.max(0, Math.min(LOOKUP.length - 1, i))];
  // The table is 2 cm coarse: settle the last step exactly.
  while (k > 0 && z < BEDS[k].z0) k--;
  while (k < BEDS.length - 1 && z >= BEDS[k].z1) k++;
  return BEDS[k];
}

/** A repeatable number from 0 up to 1 for three whole numbers. ROCK_HASH_GLSL gives the very same one. */
export function rockHash(x: number, y: number, z: number) {
  let h = (Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(z, 0x9e3779b1)) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 8) / 16777216;
}

/**
 * The two sets of joints: upright cracks that run through the rock in two
 * directions, a couple of metres apart. `cos` and `sin` give the direction
 * each set is counted along, in the plan (u, v).
 */
export const JOINTS = [
  { cos: Math.cos(0.31), sin: Math.sin(0.31), spacing: 2.3, salt: 11 },
  { cos: Math.cos(1.83), sin: Math.sin(1.83), spacing: 1.9, salt: 23 }
] as const;

export interface JointCell {
  /** Which gap between two joints of the set this is. */
  cell: number;
  /** Metres to the nearer of the two joints. */
  dist: number;
}

/** Where a distance `x` (m) along a joint set falls: joints stand one per `spacing`, each pushed off its mark by up to 0.3 of that. */
export function jointCell(x: number, spacing: number, group: number, salt: number, out: JointCell = { cell: 0, dist: 0 }): JointCell {
  const s = x / spacing;
  const n = Math.floor(s);
  const here = n + 0.2 + 0.6 * rockHash(n, group, salt);
  if (s < here) {
    const below = n - 1 + 0.2 + 0.6 * rockHash(n - 1, group, salt);
    out.cell = n - 1;
    out.dist = Math.min(s - below, here - s) * spacing;
  } else {
    const above = n + 1 + 0.2 + 0.6 * rockHash(n + 1, group, salt);
    out.cell = n;
    out.dist = Math.min(s - here, above - s) * spacing;
  }
  return out;
}

export interface Block {
  /** Metres to the nearest joint. */
  joint: number;
  /** The block's own number, 0 to 1: how far it stands back, and its shade. */
  rand: number;
}

const cellA: JointCell = { cell: 0, dist: 0 };
const cellB: JointCell = { cell: 0, dist: 0 };

/** The block of `bed` that the plan point (u, v) is in. */
export function blockAt(u: number, v: number, bed: Bed, out: Block = { joint: 0, rand: 0 }): Block {
  const [a, b] = JOINTS;
  jointCell(u * a.cos + v * a.sin, a.spacing, bed.group, a.salt, cellA);
  jointCell(u * b.cos + v * b.sin, b.spacing, bed.group, b.salt, cellB);
  out.joint = Math.min(cellA.dist, cellB.dist);
  out.rand = rockHash(cellA.cell, cellB.cell, bed.index * 131 + 7);
  return out;
}

/** GLSL: rockHash, and rockBlock(plan, group, bed) → (metres to the nearest joint, the block's number). Needs GLSL ES 3. */
export const ROCK_HASH_GLSL = /* glsl */ `
  float rockHash(int x, int y, int z) {
    uint h = uint(x) * 0x27d4eb2du ^ uint(y) * 0x165667b1u ^ uint(z) * 0x9e3779b1u;
    h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
    h = (h ^ (h >> 12u)) * 0x297a2d39u;
    h ^= h >> 15u;
    return float(h >> 8u) / 16777216.0;
  }
  // x: metres to the nearer joint of one set; y: which gap between joints.
  vec2 rockJoint(float along, float spacing, int group, int salt) {
    float s = along / spacing;
    float f = floor(s);
    int n = int(f);
    float here = f + 0.2 + 0.6 * rockHash(n, group, salt);
    if (s < here) {
      float below = f - 0.8 + 0.6 * rockHash(n - 1, group, salt);
      return vec2(min(s - below, here - s) * spacing, f - 1.0);
    }
    float above = f + 1.2 + 0.6 * rockHash(n + 1, group, salt);
    return vec2(min(s - here, above - s) * spacing, f);
  }
  vec2 rockBlock(vec2 plan, int group, int bed) {
    vec2 a = rockJoint(dot(plan, vec2(${JOINTS[0].cos.toFixed(6)}, ${JOINTS[0].sin.toFixed(6)})), ${JOINTS[0].spacing.toFixed(2)}, group, ${JOINTS[0].salt});
    vec2 b = rockJoint(dot(plan, vec2(${JOINTS[1].cos.toFixed(6)}, ${JOINTS[1].sin.toFixed(6)})), ${JOINTS[1].spacing.toFixed(2)}, group, ${JOINTS[1].salt});
    return vec2(min(a.x, b.x), rockHash(int(a.y), int(b.y), bed * 131 + 7));
  }
`;

/** Texels in the strata textures: one every 9 mm of rock height. */
export const STRATA_TEXELS = 4096;

/**
 * The beds as two strips of texels, one per 9 mm of rock height from
 * STRATA_MIN_M up. `look` is read smoothly: the bed's tint, how deep in a
 * parting the height is (1 at the middle of a crack between beds, with the
 * fine laminations of the soft beds drawn fainter), the bed's hardness, and a
 * slow drift for staining. `ids` is read exactly: the bed's index and its
 * joint group.
 */
export function strataTexels() {
  const look = new Uint8Array(STRATA_TEXELS * 4);
  const ids = new Uint8Array(STRATA_TEXELS * 4);
  const rnd = seeded(3301);
  const span = STRATA_MAX_M - STRATA_MIN_M;
  // Laminations: thin partings inside a bed, close together in shale, far apart in sandstone.
  const laminae: { z: number; depth: number; width: number }[] = [];
  for (const bed of BEDS) {
    let z = bed.z0;
    for (;;) {
      z += bed.hard < 0.5 ? 0.035 + 0.07 * rnd() : 0.16 + 0.5 * rnd() * rnd();
      if (z > bed.z1 - 0.04) break;
      // Faint in sandstone: on a rounded face strong laminae would ring it like a fingerprint.
      laminae.push({ z, depth: bed.hard < 0.5 ? 0.25 + 0.3 * rnd() : 0.02 + 0.06 * rnd(), width: 0.008 + 0.012 * rnd() });
    }
  }
  let next = 0;
  let drift = 0.5;
  for (let i = 0; i < STRATA_TEXELS; i++) {
    const z = STRATA_MIN_M + ((i + 0.5) / STRATA_TEXELS) * span;
    const bed = bedAt(z);
    // The parting between two beds: a crack 3 cm either way, deeper where shale meets sandstone.
    const toEdge = Math.min(z - bed.z0, bed.z1 - z);
    const below = BEDS[Math.max(0, bed.index - (z - bed.z0 < bed.z1 - z ? 1 : -1))] ?? bed;
    const unlike = Math.abs(below.hard - bed.hard);
    let groove = (0.65 + 0.35 * unlike) * (1 - smoothstep(0.006, 0.034, toEdge));
    while (next < laminae.length - 1 && laminae[next].z < z - 0.05) next++;
    for (let k = next; k < laminae.length && laminae[k].z < z + 0.05; k++) {
      const l = laminae[k];
      groove = Math.max(groove, l.depth * (1 - smoothstep(0.2 * l.width, l.width, Math.abs(z - l.z))));
    }
    drift += (rnd() - 0.5) * 0.06 + (0.5 - drift) * 0.004;
    drift = Math.max(0, Math.min(1, drift));
    look[i * 4] = Math.round(255 * bed.tint);
    look[i * 4 + 1] = Math.round(255 * Math.min(1, groove));
    look[i * 4 + 2] = Math.round(255 * bed.hard);
    look[i * 4 + 3] = Math.round(255 * drift);
    ids[i * 4] = bed.index;
    ids[i * 4 + 1] = bed.group;
    ids[i * 4 + 3] = 255;
  }
  return { look, ids };
}
