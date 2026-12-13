import { noise3, smoothstep } from './noise';
import type { Quality } from './light';
import { PARK, inStream, insideWater, pathAt, rockAt, terrainAt } from './park';
import { bedAt, blockAt, type Block } from './rock-strata';

// The rock as a solid. The plan (./park) gives the massif as a height above
// each point of the ground, which is all a visitor's feet need; a crag also
// has faces that lean out, beds that stand proud of the soft ones under them,
// joints, blocks. So here the land is turned into a solid sampled on a grid
// of small boxes ("is this point rock, and how far inside?"), and on its steep
// faces that solid is cut back and built out. ./rock-mesh skins it.
//
// Two rules keep it honest:
//   - Wherever a visitor can stand (ground no steeper than the walker's
//     limit) the solid's top is the plan's ground, to the centimetre.
//   - Rock is only added where nobody's head can be: 2.1 m or more above any
//     standing place within arm's reach, or a metre or more below its edge.
//
// Everything is in unrolled metres: u, v on the ground, h above the hull floor.

export interface RockSpec {
  /** A box's size on the ground and in height (m). Beds are thinner than joints are close, so boxes are flat. */
  cell: number;
  dz: number;
}

export const ROCK_SPEC: Record<Quality, RockSpec> = {
  low: { cell: 0.7, dz: 0.35 },
  medium: { cell: 0.56, dz: 0.28 },
  high: { cell: 0.44, dz: 0.22 }
};

/** The furthest a face is cut back, and built out (m). */
export const MAX_CARVE_M = 0.6;
export const MAX_BULGE_M = 0.7;
/** How far sideways a face is looked for (m): beyond this a point is simply inside or outside. */
const REACH_M = 1.2;
/** A standing visitor's space: nothing is built out from this far below their feet to this far above (m). */
const CLEAR_BELOW_M = 1.0;
const CLEAR_ABOVE_M = 2.1;
/**
 * The rock path's treads are stone slabs of their own (./furniture-plan), level along the path, whose tops may lie
 * 4.3 cm under the ramp the walker's feet follow at a tread's back edge. The solid is kept this far under the land
 * there (m): 2.5 cm under it on deep rock, well within the 6 cm a visitor's feet allow, and under every tread but
 * for a sliver of a steep one's back edge (under 2 cm), which the face of the next tread up covers.
 */
export const TREAD_DROP_M = 0.035;
/** Ground steeper than this through a point (rise over run) cannot be stood on: the walker's limit, with its margin. */
const STAND_SLOPE = 1.1;
const SLIDE_SLOPE = 1.5;
/**
 * A face is worked from this slope, fully by the second: below the first a visitor may be standing on it, and a face
 * that leans back further than about 60° would step through the beds in a sawtooth of small notches, so it is
 * worked only lightly.
 */
const WORK_FROM = 1.5;
const WORK_FULL = 3.2;

export interface RockColumns {
  spec: RockSpec;
  /** Column (i, j) stands at (u0 + i·cell, v0 + j·cell). */
  u0: number;
  v0: number;
  nu: number;
  nv: number;
  /** The plan's ground at each column (m above the hull floor). */
  land: Float32Array;
  /** The solid's top before its faces are worked: the land, a little proud of it on rock and sunk under the lawn round it. */
  top: Float32Array;
  /** The lawn, or the pond's bed, that the rock stands on, and how much rock stands on it (m). */
  base: Float32Array;
  rock: Float32Array;
  /** How steep the land is right through the column (rise over run): what the walker's slide test measures. */
  steep: Float32Array;
  /** 1 where a visitor can stand, 0 where they slide. */
  stand: Float32Array;
  /** The way the land falls, smoothed over a couple of metres: the way a face looks (unit length, in the plan). */
  outU: Float32Array;
  outV: Float32Array;
  /** Metres to the stream's channel, and to open water (0 in it). */
  toStream: Float32Array;
  toWater: Float32Array;
  /** Metres outside the rock (0 on it). */
  outside: Float32Array;
  /** 1 on the rock path's own treads, where slabs are laid. */
  tread: Uint8Array;
  /** 1 where the solid is skinned. */
  active: Uint8Array;
}

/** Metres from each column to the nearest marked one (0 on a marked column): two sweeps, good to a few per cent. */
function distanceFrom(mark: Uint8Array, nu: number, nv: number, cell: number) {
  const FAR = 1e6;
  const d = new Float32Array(nu * nv);
  for (let c = 0; c < d.length; c++) d[c] = mark[c] ? 0 : FAR;
  const A = cell;
  const B = cell * Math.SQRT2;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const c = j * nu + i;
      let best = d[c];
      if (i > 0) best = Math.min(best, d[c - 1] + A);
      if (j > 0) {
        best = Math.min(best, d[c - nu] + A);
        if (i > 0) best = Math.min(best, d[c - nu - 1] + B);
        if (i < nu - 1) best = Math.min(best, d[c - nu + 1] + B);
      }
      d[c] = best;
    }
  }
  for (let j = nv - 1; j >= 0; j--) {
    for (let i = nu - 1; i >= 0; i--) {
      const c = j * nu + i;
      let best = d[c];
      if (i < nu - 1) best = Math.min(best, d[c + 1] + A);
      if (j < nv - 1) {
        best = Math.min(best, d[c + nu] + A);
        if (i < nu - 1) best = Math.min(best, d[c + nu + 1] + B);
        if (i > 0) best = Math.min(best, d[c + nu - 1] + B);
      }
      d[c] = best;
    }
  }
  return d;
}

/** The mean over a square of 2r + 1 columns, done twice: close to a round blur. */
function blurred(src: Float32Array, nu: number, nv: number, r: number) {
  let from = src;
  for (let pass = 0; pass < 2; pass++) {
    const across = new Float32Array(nu * nv);
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        let sum = 0;
        for (let k = -r; k <= r; k++) sum += from[j * nu + Math.max(0, Math.min(nu - 1, i + k))];
        across[j * nu + i] = sum / (2 * r + 1);
      }
    }
    const down = new Float32Array(nu * nv);
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        let sum = 0;
        for (let k = -r; k <= r; k++) sum += across[Math.max(0, Math.min(nv - 1, j + k)) * nu + i];
        down[j * nu + i] = sum / (2 * r + 1);
      }
    }
    from = down;
  }
  return from;
}

/** The least and greatest of `src` over a square of 2r + 1 columns. */
function spread(src: Float32Array, nu: number, nv: number, r: number) {
  const lo1 = new Float32Array(nu * nv);
  const hi1 = new Float32Array(nu * nv);
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let k = Math.max(0, i - r); k <= Math.min(nu - 1, i + r); k++) {
        const x = src[j * nu + k];
        if (x < lo) lo = x;
        if (x > hi) hi = x;
      }
      lo1[j * nu + i] = lo;
      hi1[j * nu + i] = hi;
    }
  }
  const lo2 = new Float32Array(nu * nv);
  const hi2 = new Float32Array(nu * nv);
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let k = Math.max(0, j - r); k <= Math.min(nv - 1, j + r); k++) {
        if (lo1[k * nu + i] < lo) lo = lo1[k * nu + i];
        if (hi1[k * nu + i] > hi) hi = hi1[k * nu + i];
      }
      lo2[j * nu + i] = lo;
      hi2[j * nu + i] = hi;
    }
  }
  return { lo: lo2, hi: hi2 };
}

/** How far the solid's top stands above the plan's ground (m), for `rock` metres of rock there and `out` metres outside it. */
export function liftFor(rock: number, out: number) {
  // Outside: just under the lawn, so a gap in the ground mesh at the rock's foot shows stone and not sky; then well under.
  if (rock <= 0.02) return -0.06 - 0.5 * smoothstep(0.5, 1.6, out);
  // The first 20 cm of rock comes up through the lawn; from there to 60 cm the ground mesh is still drawn, 5 cm below.
  if (rock < 0.2) return -0.06 + 0.11 * smoothstep(0.02, 0.2, rock);
  return 0.05 - 0.04 * smoothstep(0.62, 0.95, rock);
}

/** Where the rock is: the box of the plan that holds every point with rock on it, with `margin` metres to spare. */
function rockBounds(margin: number) {
  const o = PARK.outline;
  const STEP = 4;
  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  for (let v = PARK.stripV; v <= o.v + o.halfV; v += STEP) {
    for (let u = o.u - o.halfU; u <= o.u + o.halfU; u += STEP) {
      if (rockAt(u, v) <= 0) continue;
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    }
  }
  return { u0: u0 - STEP - margin, u1: u1 + STEP + margin, v0: v0 - STEP - margin, v1: v1 + STEP + margin };
}

/** Sample the plan on the rock's grid of columns. About 0.2 s at the finest grid. */
export function sampleColumns(spec: RockSpec): RockColumns {
  const { cell } = spec;
  const box = rockBounds(3);
  const u0 = Math.floor(box.u0 / cell) * cell;
  const v0 = Math.floor(box.v0 / cell) * cell;
  const nu = Math.ceil((box.u1 - u0) / cell) + 1;
  const nv = Math.ceil((box.v1 - v0) / cell) + 1;
  const n = nu * nv;

  // The lawn under the rock is smooth: taken every 2 m and filled in between.
  const COARSE = 2;
  const cu = Math.ceil((nu * cell) / COARSE) + 2;
  const cv = Math.ceil((nv * cell) / COARSE) + 2;
  const baseC = new Float32Array(cu * cv);
  const rockC = new Uint8Array(cu * cv);
  for (let j = 0; j < cv; j++) {
    for (let i = 0; i < cu; i++) {
      const u = u0 + i * COARSE;
      const v = v0 + j * COARSE;
      const rock = rockAt(u, v);
      baseC[j * cu + i] = terrainAt(u, v) - rock;
      rockC[j * cu + i] = rock > 0 ? 1 : 0;
    }
  }
  // Rock within `reach` coarse squares of a coarse square.
  const nearRock = (ci: number, cj: number, reach: number) => {
    for (let j = Math.max(0, cj - reach); j <= Math.min(cv - 1, cj + reach + 1); j++) {
      for (let i = Math.max(0, ci - reach); i <= Math.min(cu - 1, ci + reach + 1); i++) if (rockC[j * cu + i]) return true;
    }
    return false;
  };
  // Within 4 m of rock the plan is asked for the land; within 2 m, for the rock's thickness too.
  const close = new Uint8Array(cu * cv);
  const closer = new Uint8Array(cu * cv);
  for (let j = 0; j < cv; j++) {
    for (let i = 0; i < cu; i++) {
      close[j * cu + i] = nearRock(i, j, 2) ? 1 : 0;
      closer[j * cu + i] = nearRock(i, j, 1) ? 1 : 0;
    }
  }

  const land = new Float32Array(n);
  const base = new Float32Array(n);
  const rock = new Float32Array(n);
  const onRock = new Uint8Array(n);
  const inChannel = new Uint8Array(n);
  const inWater = new Uint8Array(n);
  const tread = new Uint8Array(n);
  for (let j = 0; j < nv; j++) {
    const v = v0 + j * cell;
    const y = (j * cell) / COARSE;
    const cj = Math.floor(y);
    const fy = y - cj;
    for (let i = 0; i < nu; i++) {
      const u = u0 + i * cell;
      const x = (i * cell) / COARSE;
      const ci = Math.floor(x);
      const fx = x - ci;
      const c = j * nu + i;
      const k = cj * cu + ci;
      const lawn = (baseC[k] * (1 - fx) + baseC[k + 1] * fx) * (1 - fy) + (baseC[k + cu] * (1 - fx) + baseC[k + cu + 1] * fx) * fy;
      if (!close[k]) {
        // No rock anywhere near: the land is the lawn.
        land[c] = lawn;
        base[c] = lawn;
        continue;
      }
      const h = terrainAt(u, v);
      let r = h - lawn;
      // Near the rock's edge the thickness matters to the centimetre: ask the plan.
      if (r < 1) r = closer[k] ? rockAt(u, v) : 0;
      land[c] = h;
      rock[c] = r;
      base[c] = h - r;
      onRock[c] = r > 0.02 ? 1 : 0;
      inWater[c] = insideWater(u, v) > 0 ? 1 : 0;
      if (r > 0.02) inChannel[c] = inStream(u, v) >= 0 ? 1 : 0;
      if (r > 0.02) {
        const on = pathAt(u, v, 0.25);
        if (on && on.path.kind === 'steps' && on.off <= 0.12) tread[c] = 1;
      }
    }
  }

  const outside = distanceFrom(onRock, nu, nv, cell);
  const toStream = distanceFrom(inChannel, nu, nv, cell);
  const toWater = distanceFrom(inWater, nu, nv, cell);
  const toTread = distanceFrom(tread, nu, nv, cell);

  const top = new Float32Array(n);
  const active = new Uint8Array(n);
  for (let c = 0; c < n; c++) {
    let lift = liftFor(rock[c], outside[c]);
    // Under the path's slabs, and easing back to the ground within half a metre of them.
    if (rock[c] > 0.02) lift -= TREAD_DROP_M * smoothstep(0.02, 0.2, rock[c]) * (1 - smoothstep(0, 0.4, toTread[c]));
    top[c] = land[c] + lift;
    active[c] = outside[c] < 1.9 ? 1 : 0;
  }

  // The walker's own test of whether a place can be stood on: is it steep both above and below, along the fall line.
  const steep = new Float32Array(n);
  const stand = new Float32Array(n);
  const at = (i: number, j: number) => land[Math.max(0, Math.min(nv - 1, j)) * nu + Math.max(0, Math.min(nu - 1, i))];
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const c = j * nu + i;
      const here = land[c];
      const gu = at(i + 1, j) - at(i - 1, j);
      const gv = at(i, j + 1) - at(i, j - 1);
      const len = Math.hypot(gu, gv);
      if (len < 1e-6) {
        stand[c] = 1;
        continue;
      }
      // One column up the fall line and one down, between the grid's points.
      const du = gu / len;
      const dv = gv / len;
      const probe = (s: number) => {
        const x = i + du * s;
        const y = j + dv * s;
        const xi = Math.floor(x);
        const yi = Math.floor(y);
        const fx = x - xi;
        const fy = y - yi;
        return (at(xi, yi) * (1 - fx) + at(xi + 1, yi) * fx) * (1 - fy) + (at(xi, yi + 1) * (1 - fx) + at(xi + 1, yi + 1) * fx) * fy;
      };
      const above = (probe(1) - here) / cell;
      const below = (here - probe(-1)) / cell;
      steep[c] = Math.max(0, Math.min(above, below));
      stand[c] = 1 - smoothstep(STAND_SLOPE, SLIDE_SLOPE, steep[c]);
    }
  }

  // Which way each face looks: down the land's slope, taken from the land smoothed over a couple of metres.
  const smooth = blurred(top, nu, nv, Math.max(1, Math.round(0.8 / cell)));
  const outU = new Float32Array(n);
  const outV = new Float32Array(n);
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const c = j * nu + i;
      const gu = smooth[j * nu + Math.min(nu - 1, i + 1)] - smooth[j * nu + Math.max(0, i - 1)];
      const gv = smooth[Math.min(nv - 1, j + 1) * nu + i] - smooth[Math.max(0, j - 1) * nu + i];
      const len = Math.hypot(gu, gv);
      outU[c] = len > 1e-5 ? -gu / len : 1;
      outV[c] = len > 1e-5 ? -gv / len : 0;
    }
  }

  return { spec, u0, v0, nu, nv, land, top, base, rock, steep, stand, outU, outV, toStream, toWater, outside, tread, active };
}

export interface RockField {
  columns: RockColumns;
  /** For each column, the first level stored, how many, and where they start in `value`. Level k is at height k·dz. */
  k0: Int32Array;
  count: Int32Array;
  offset: Int32Array;
  /**
   * Metres inside the rock (positive) or outside it (negative) at each stored point, measured sideways to the
   * nearest face at that height (straight down to the top, where nothing steep is near). Below a column's levels
   * all is rock, above all is air.
   */
  value: Float32Array;
  /** 1 for a column with nothing steep within reach: its values are plain depths under the top. */
  plain: Uint8Array;
}

/** The value given to points beyond a column's stored levels: as far inside or outside as a face is looked for. */
export const FIELD_FAR = REACH_M;

const block: Block = { joint: 0, rand: 0 };

/**
 * How a steep face is worked at a point on it: `carve` metres cut back (soft
 * beds, set-back blocks, open joints), and `bulge` metres built out where
 * there is room for it. `z` is the point's rock height.
 */
export function reliefAt(u: number, v: number, h: number, z: number, out: { carve: number; bulge: number }) {
  const bed = bedAt(z);
  blockAt(u, v, bed, block);
  // Slow swells along the face, a few metres across.
  const swell = noise3(u / 4.3, h / 3.1, v / 4.3, 41);
  const soft = 1 - bed.hard;
  // Shale weathers back under the sandstone; whole blocks of sandstone have come away; joints gape.
  let carve = 0.42 * soft * (0.7 + 0.3 * block.rand);
  // A joint only gapes a hand's width: any wider and the grid cuts it as a square notch.
  if (bed.hard > 0.5) carve += 0.3 * block.rand * block.rand + 0.1 * (1 - smoothstep(0.03, 0.2, block.joint));
  carve += 0.1 * (0.5 - 0.5 * swell);
  out.carve = Math.min(MAX_CARVE_M, carve);
  out.bulge = Math.min(MAX_BULGE_M, Math.max(0, 0.12 + 0.5 * swell + 0.28 * (block.rand - 0.35)) * (0.35 + 0.65 * bed.hard));
  return out;
}

/** Sample the solid: for every column, the points from below the lowest face near it to above the highest. */
export function sampleField(columns: RockColumns): RockField {
  const { spec, u0, v0, nu, nv, land, top, base, stand, outU, outV, toStream, active } = columns;
  const { cell, dz } = spec;
  const n = nu * nv;
  const reach = Math.ceil((MAX_BULGE_M + 0.05 + cell) / cell);
  const { lo, hi } = spread(top, nu, nv, reach);

  // Columns with a steep place within reach: only there can a face have been worked. A face thinner than the grid
  // stands between two columns that are each level ground, so the mark is a step to the next column, not `steep`.
  const steepMark = new Uint8Array(n);
  for (let j = 0; j < nv - 1; j++) {
    for (let i = 0; i < nu - 1; i++) {
      const c = j * nu + i;
      if (Math.abs(land[c + 1] - land[c]) > STAND_SLOPE * cell) steepMark[c] = steepMark[c + 1] = 1;
      if (Math.abs(land[c + nu] - land[c]) > STAND_SLOPE * cell) steepMark[c] = steepMark[c + nu] = 1;
    }
  }
  const toSteep = distanceFrom(steepMark, nu, nv, cell);

  // Where nothing may be built out: the space a visitor standing within 1.3 m would be in. Up to three spans of height per column.
  const SPANS = 3;
  const keepOut = new Float32Array(n * SPANS * 2).fill(NaN);
  const ARM = Math.ceil(1.3 / cell);
  const heights: number[] = [];
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const c = j * nu + i;
      if (!active[c] || toSteep[c] > 1.5) continue;
      heights.length = 0;
      for (let y = Math.max(0, j - ARM); y <= Math.min(nv - 1, j + ARM); y++) {
        for (let x = Math.max(0, i - ARM); x <= Math.min(nu - 1, i + ARM); x++) {
          if ((x - i) * (x - i) + (y - j) * (y - j) > ARM * ARM) continue;
          if (stand[y * nu + x] > 0.5) heights.push(land[y * nu + x]);
        }
      }
      if (!heights.length) continue;
      heights.sort((a, b) => a - b);
      let spans = 0;
      let from = heights[0] - CLEAR_BELOW_M;
      let to = heights[0] + CLEAR_ABOVE_M;
      for (let k = 1; k <= heights.length; k++) {
        if (k < heights.length && heights[k] - CLEAR_BELOW_M <= to + 1) {
          to = heights[k] + CLEAR_ABOVE_M;
          continue;
        }
        if (spans < SPANS) {
          keepOut[(c * SPANS + spans) * 2] = from;
          keepOut[(c * SPANS + spans) * 2 + 1] = to;
          spans++;
        } else {
          // More levels than there is room to note: the last span takes the rest.
          keepOut[(c * SPANS + SPANS - 1) * 2 + 1] = to;
        }
        if (k < heights.length) {
          from = heights[k] - CLEAR_BELOW_M;
          to = heights[k] + CLEAR_ABOVE_M;
        }
      }
    }
  }

  const k0 = new Int32Array(n);
  const count = new Int32Array(n);
  const offset = new Int32Array(n);
  let total = 0;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const c = j * nu + i;
      // A column of points is kept wherever one of the four boxes round it is skinned.
      let wanted = false;
      for (let y = Math.max(0, j - 1); y <= Math.min(nv - 1, j + 1) && !wanted; y++) {
        for (let x = Math.max(0, i - 1); x <= Math.min(nu - 1, i + 1); x++) if (active[y * nu + x]) wanted = true;
      }
      if (!wanted) continue;
      k0[c] = Math.floor(lo[c] / dz) - 1;
      count[c] = Math.ceil(hi[c] / dz) + 1 - k0[c] + 1;
      offset[c] = total;
      total += count[c];
    }
  }
  const value = new Float32Array(total);

  const maxI = nu - 1.001;
  const maxJ = nv - 1.001;
  const topAt = (u: number, v: number) => {
    let x = (u - u0) / cell;
    let y = (v - v0) / cell;
    x = x < 0 ? 0 : x > maxI ? maxI : x;
    y = y < 0 ? 0 : y > maxJ ? maxJ : y;
    const i = x | 0;
    const j = y | 0;
    const fx = x - i;
    const fy = y - j;
    const c = j * nu + i;
    return (top[c] * (1 - fx) + top[c + 1] * fx) * (1 - fy) + (top[c + nu] * (1 - fx) + top[c + nu + 1] * fx) * fy;
  };
  const columnAt = (u: number, v: number) => {
    const i = Math.max(0, Math.min(nu - 1, Math.round((u - u0) / cell)));
    const j = Math.max(0, Math.min(nv - 1, Math.round((v - v0) / cell)));
    return j * nu + i;
  };

  const landAt = (u: number, v: number) => {
    let x = (u - u0) / cell;
    let y = (v - v0) / cell;
    x = x < 0 ? 0 : x > maxI ? maxI : x;
    y = y < 0 ? 0 : y > maxJ ? maxJ : y;
    const i = x | 0;
    const j = y | 0;
    const fx = x - i;
    const fy = y - j;
    const c = j * nu + i;
    return (land[c] * (1 - fx) + land[c + 1] * fx) * (1 - fy) + (land[c + nu] * (1 - fx) + land[c + nu + 1] * fx) * fy;
  };

  const STEP = 0.2;
  const STEPS = Math.round(REACH_M / STEP);
  /** A face's steepness is taken over this far either side of it (m). */
  const ACROSS = 0.3;
  const { lip } = PARK.stream;
  const worked = { carve: 0, bulge: 0 };

  const plain = new Uint8Array(n);
  for (let j = 0; j < nv; j++) {
    const v = v0 + j * cell;
    for (let i = 0; i < nu; i++) {
      const c = j * nu + i;
      if (!count[c]) continue;
      const u = u0 + i * cell;
      const here = top[c];
      const ou = outU[c];
      const ov = outV[c];
      const standing = stand[c];
      plain[c] = toSteep[c] > 1.5 ? 1 : 0;
      for (let k = 0; k < count[c]; k++) {
        const h = (k0[c] + k) * dz;
        const depth = here - h;
        if (plain[c]) {
          value[offset[c] + k] = Math.max(-FIELD_FAR, Math.min(FIELD_FAR, depth));
          continue;
        }
        // Sideways to the face at this height: out along the fall line from inside the rock, back along it from outside.
        const inside = depth > 0;
        const dir = inside ? 1 : -1;
        let side = dir * REACH_M;
        let prev = depth;
        for (let s = 1; s <= STEPS; s++) {
          const f = topAt(u + ou * dir * s * STEP, v + ov * dir * s * STEP) - h;
          if (f > 0 !== inside) {
            side = dir * (s - 1 + (prev !== f ? prev / (prev - f) : 0)) * STEP;
            break;
          }
          prev = f;
        }
        // The plan's ground is left alone on a place to stand: within 35 cm of its surface nothing is worked.
        const free = 1 - standing * (1 - smoothstep(0.35, 0.75, Math.abs(depth)));
        if (free > 0 && Math.abs(side) < MAX_BULGE_M + 0.25) {
          const fu = u + ou * side;
          const fv = v + ov * side;
          // Only a face too steep to stand on is worked (the walker slides above 1.31), and not its foot, nor the
          // fall's own chute, nor the stream's banks.
          let work = smoothstep(WORK_FROM, WORK_FULL, (landAt(fu - ou * ACROSS, fv - ov * ACROSS) - landAt(fu + ou * ACROSS, fv + ov * ACROSS)) / (2 * ACROSS));
          if (work > 0) {
            const z = h - base[c];
            const fc = columnAt(fu, fv);
            work *= smoothstep(0.3, 0.85, z) * smoothstep(1.2, 2.8, Math.hypot(fu - lip.u, fv - lip.v)) * smoothstep(0.2, 1.1, toStream[fc]);
            if (work > 0) {
              reliefAt(fu, fv, h, z, worked);
              // Is there room to build out here: clear of every span of height a visitor nearby could be in.
              let room = 1;
              for (let s = 0; s < SPANS; s++) {
                const from = keepOut[(c * SPANS + s) * 2];
                if (from !== from) break;
                const to = keepOut[(c * SPANS + s) * 2 + 1];
                room *= 1 - smoothstep(from - 0.6, from, h) + smoothstep(to, to + 0.8, h);
              }
              side += (worked.bulge * room - worked.carve) * work * free;
            }
          }
        }
        // Exactly on the face counts as air, as it does for the plain top.
        value[offset[c] + k] = side === 0 && !inside ? -1e-4 : side;
      }
    }
  }

  return { columns, k0, count, offset, value, plain };
}
