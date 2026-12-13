import { ROCK_BOX, ROCK_FOOT_M } from './ground-mesh';
import { PARK, PATHS, insideWater, rockAt } from './park';

// The park's plan as a picture for the ground's shader to read: for every
// half metre of the hilltop, how far it is to the edge of the nearest paved
// walk, of the gravel path, of the water and of the rock. Distances, not
// colours: read between its texels a distance is still a distance, so an edge
// drawn from it is as sharp as the screen, whatever the picture's own size.
//
// No three.js here: numbers in, numbers out, so it is tested as numbers.

/** The picture's place on the ground (unrolled metres) and its size. Texel (i, j) is centred half a texel in from (u0, v0). */
export const PLAN = { u0: -140, v0: -14, texelM: 0.5, width: 560, height: 480 } as const;

/** What the four numbers of a texel are (all metres), and the range each is kept to. */
export const PLAN_RANGE = {
  /** [0] Outside the edge of the nearest paved walk; negative on it. */
  paved: [-4, 12],
  /** [1] Outside the edge of the gravel path; negative on it. */
  gravel: [-4, 12],
  /** [2] Inside the water's edge; negative on land. */
  wet: [-16, 16],
  /** [3] Outside the rock's foot; negative where rock stands on the ground. */
  rock: [-4, 12]
} as const;

export interface GroundPlan {
  width: number;
  height: number;
  /** Four numbers a texel, row by row from the corner at (u0, v0). */
  data: Float32Array;
}

export interface WalkStretch {
  /** Where it starts (unrolled m), and the unit vector along it. */
  u: number;
  v: number;
  du: number;
  dv: number;
  /** Its length, and how far along its walk it starts (m). */
  length: number;
  start: number;
  /** Half the walk's width (m). */
  half: number;
}

/**
 * The straight stretches of the paved walks, end to end: the shader lays
 * the slabs in courses across each, and mitres them where two meet.
 */
export const WALK_STRETCHES: readonly WalkStretch[] = PATHS.filter((p) => p.kind === 'paved').flatMap((path) => {
  let start = 0;
  return path.points.slice(1).map((b, i) => {
    const a = path.points[i];
    const length = Math.hypot(b.u - a.u, b.v - a.v);
    const stretch = { u: a.u, v: a.v, du: (b.u - a.u) / length, dv: (b.v - a.v) / length, length, start, half: path.width / 2 };
    start += length;
    return stretch;
  });
});

const clamp = (x: number, [lo, hi]: readonly [number, number]) => Math.max(lo, Math.min(hi, x));
const uAt = (i: number) => PLAN.u0 + (i + 0.5) * PLAN.texelM;
const vAt = (j: number) => PLAN.v0 + (j + 0.5) * PLAN.texelM;
const column = (u: number) => Math.floor((u - PLAN.u0) / PLAN.texelM);
const row = (v: number) => Math.floor((v - PLAN.v0) / PLAN.texelM);

/** Metres outside the edge of the nearest path of one kind, for every texel within reach of one. */
function pathField(kind: 'paved' | 'gravel', reach: number) {
  const { width, height } = PLAN;
  const field = new Float32Array(width * height).fill(reach);
  for (const path of PATHS) {
    if (path.kind !== kind) continue;
    const half = path.width / 2;
    for (let s = 0; s + 1 < path.points.length; s++) {
      const a = path.points[s];
      const b = path.points[s + 1];
      const su = b.u - a.u;
      const sv = b.v - a.v;
      const len2 = su * su + sv * sv;
      const far = reach + half;
      const i0 = Math.max(0, column(Math.min(a.u, b.u) - far));
      const i1 = Math.min(width - 1, column(Math.max(a.u, b.u) + far));
      const j0 = Math.max(0, row(Math.min(a.v, b.v) - far));
      const j1 = Math.min(height - 1, row(Math.max(a.v, b.v) + far));
      for (let j = j0; j <= j1; j++) {
        const v = vAt(j);
        for (let i = i0; i <= i1; i++) {
          const u = uAt(i);
          const t = Math.max(0, Math.min(1, ((u - a.u) * su + (v - a.v) * sv) / len2));
          const off = Math.hypot(u - (a.u + su * t), v - (a.v + sv * t)) - half;
          const k = j * width + i;
          if (off < field[k]) field[k] = off;
        }
      }
    }
  }
  return field;
}

/**
 * Metres outside the rock's foot (the line where the rock has risen
 * ROCK_FOOT_M out of the lawn), negative under the rock, for the texels
 * within `reach` of it; `reach` elsewhere.
 */
function rockField(reach: number) {
  const { width, height, texelM } = PLAN;
  const field = new Float32Array(width * height).fill(reach);
  const i0 = Math.max(0, column(ROCK_BOX.u0 - reach));
  const i1 = Math.min(width - 1, column(ROCK_BOX.u1 + reach));
  const j0 = Math.max(0, row(ROCK_BOX.v0 - reach));
  const j1 = Math.min(height - 1, row(ROCK_BOX.v1 + reach));
  const w = i1 - i0 + 1;
  const h = j1 - j0 + 1;

  // How much rock stands at each texel. Looked up on a coarse grid first: where a 2 m square's corners agree
  // that there is none, or a great deal, its texels are not looked at one by one.
  const COARSE = 4;
  const DEEP_M = 1.5;
  const rock = new Float32Array(w * h);
  const coarse = (ci: number, cj: number) => rockAt(uAt(i0 + ci * COARSE), vAt(j0 + cj * COARSE));
  const cw = Math.ceil(w / COARSE) + 1;
  const ch = Math.ceil(h / COARSE) + 1;
  const corners = new Float32Array(cw * ch);
  for (let cj = 0; cj < ch; cj++) for (let ci = 0; ci < cw; ci++) corners[cj * cw + ci] = coarse(ci, cj);
  for (let cj = 0; cj + 1 < ch; cj++) {
    for (let ci = 0; ci + 1 < cw; ci++) {
      const c = [corners[cj * cw + ci], corners[cj * cw + ci + 1], corners[(cj + 1) * cw + ci], corners[(cj + 1) * cw + ci + 1]];
      const none = c.every((r) => r === 0);
      const deep = c.every((r) => r > DEEP_M);
      for (let b = 0; b < COARSE; b++) {
        for (let a = 0; a < COARSE; a++) {
          const i = ci * COARSE + a;
          const j = cj * COARSE + b;
          if (i >= w || j >= h) continue;
          rock[j * w + i] = none ? 0 : deep ? DEEP_M : a === 0 && b === 0 ? c[0] : rockAt(uAt(i0 + i), vAt(j0 + j));
        }
      }
    }
  }

  // Where the foot crosses the line between two neighbouring texels, to within a centimetre: these points are
  // what distances are measured to. Each texel keeps the nearest point it has heard of.
  const nearU = new Float32Array(w * h).fill(NaN);
  const nearV = new Float32Array(w * h).fill(NaN);
  const offer = (k: number, i: number, j: number, pu: number, pv: number) => {
    if (pu !== pu) return;
    const u = uAt(i0 + i);
    const v = vAt(j0 + j);
    if (nearU[k] !== nearU[k] || (pu - u) ** 2 + (pv - v) ** 2 < (nearU[k] - u) ** 2 + (nearV[k] - v) ** 2) {
      nearU[k] = pu;
      nearV[k] = pv;
    }
  };
  const risen = (k: number) => rock[k] > ROCK_FOOT_M;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const k = j * w + i;
      for (const [di, dj] of [[1, 0], [0, 1]]) {
        if (i + di >= w || j + dj >= h) continue;
        const k2 = k + dj * w + di;
        if (risen(k) === risen(k2)) continue;
        let lo = 0;
        let hi = 1;
        for (let step = 0; step < 6; step++) {
          const mid = (lo + hi) / 2;
          if (rockAt(uAt(i0 + i) + di * texelM * mid, vAt(j0 + j) + dj * texelM * mid) > ROCK_FOOT_M === risen(k)) lo = mid;
          else hi = mid;
        }
        const t = (lo + hi) / 2;
        const pu = uAt(i0 + i) + di * texelM * t;
        const pv = vAt(j0 + j) + dj * texelM * t;
        offer(k, i, j, pu, pv);
        offer(k2, i + di, j + dj, pu, pv);
      }
    }
  }
  // Pass the news along: down and across, then back up (a two-sweep distance transform).
  const hear = (i: number, j: number, di: number, dj: number) => {
    const ni = i + di;
    const nj = j + dj;
    if (ni < 0 || nj < 0 || ni >= w || nj >= h) return;
    offer(j * w + i, i, j, nearU[nj * w + ni], nearV[nj * w + ni]);
  };
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      hear(i, j, -1, 0);
      hear(i, j, 0, -1);
      hear(i, j, -1, -1);
      hear(i, j, 1, -1);
    }
    for (let i = w - 1; i >= 0; i--) hear(i, j, 1, 0);
  }
  for (let j = h - 1; j >= 0; j--) {
    for (let i = w - 1; i >= 0; i--) {
      hear(i, j, 1, 0);
      hear(i, j, 0, 1);
      hear(i, j, 1, 1);
      hear(i, j, -1, 1);
    }
    for (let i = 0; i < w; i++) hear(i, j, -1, 0);
  }
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const k = j * w + i;
      const far = nearU[k] === nearU[k] ? Math.hypot(nearU[k] - uAt(i0 + i), nearV[k] - vAt(j0 + j)) : reach;
      field[(j0 + j) * width + i0 + i] = risen(k) ? -far : far;
    }
  }
  return field;
}

function drawPlan(): GroundPlan {
  const { width, height } = PLAN;
  const data = new Float32Array(width * height * 4);
  const paved = pathField('paved', PLAN_RANGE.paved[1]);
  const gravel = pathField('gravel', PLAN_RANGE.gravel[1]);
  const rock = rockField(PLAN_RANGE.rock[1]);
  // The water is looked at only near the pond: elsewhere it is simply far away.
  const { pond, plunge } = PARK;
  const far = -PLAN_RANGE.wet[0];
  const wu0 = Math.min(pond.u - pond.a * 1.3, plunge.u - plunge.r) - far;
  const wu1 = Math.max(pond.u + pond.a * 1.3, plunge.u + plunge.r) + far;
  const wv0 = pond.v - pond.b * 1.3 - far;
  const wv1 = plunge.v + plunge.r + far;
  for (let j = 0; j < height; j++) {
    const v = vAt(j);
    for (let i = 0; i < width; i++) {
      const u = uAt(i);
      const k = j * width + i;
      const wet = u > wu0 && u < wu1 && v > wv0 && v < wv1 ? insideWater(u, v) : -far;
      data[k * 4] = clamp(paved[k], PLAN_RANGE.paved);
      data[k * 4 + 1] = clamp(gravel[k], PLAN_RANGE.gravel);
      data[k * 4 + 2] = clamp(wet, PLAN_RANGE.wet);
      data[k * 4 + 3] = clamp(rock[k], PLAN_RANGE.rock);
    }
  }
  return { width, height, data };
}

// A quarter of a million texels: drawn once per page, kept for a remount.
let drawn: GroundPlan | null = null;

export function groundPlan(): GroundPlan {
  drawn ??= drawPlan();
  return drawn;
}

/** Read the plan between its texels, as the shader does: the four numbers at (u, v). */
export function readPlan(plan: GroundPlan, u: number, v: number): [number, number, number, number] {
  const x = Math.max(0, Math.min(plan.width - 1, (u - PLAN.u0) / PLAN.texelM - 0.5));
  const y = Math.max(0, Math.min(plan.height - 1, (v - PLAN.v0) / PLAN.texelM - 0.5));
  const i = Math.min(plan.width - 2, Math.floor(x));
  const j = Math.min(plan.height - 2, Math.floor(y));
  const fx = x - i;
  const fy = y - j;
  const out: [number, number, number, number] = [0, 0, 0, 0];
  for (let c = 0; c < 4; c++) {
    const at = (di: number, dj: number) => plan.data[((j + dj) * plan.width + i + di) * 4 + c];
    out[c] = (at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy;
  }
  return out;
}
